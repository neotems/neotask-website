---
title: "SQLite group commit"
description: "1.14 opt-in SQLite group commit: batch concurrent transaction commits, roll back a failing batch and replay in order; off by default."
slug: /sqlite-group-commit
sidebar_label: "SQLite group commit"
sidebar_position: 10
---

1.14 adds opt-in group commit for the SQLite backend (C4b): concurrent transactions on the same SQLite connection are merged into fewer `BEGIN/COMMIT` cycles to reduce fixed write-path overhead. It is **off by default** and, once enabled, keeps task semantics, wire protocol and failure isolation unchanged.

## Use cases

- Single-host SQLite deployments with multiple concurrent submitters or high `worker_concurrency`, where transactions dominate writes.
- Also enabling durable events (`durable_events=True`) increases transaction count and benefits from batching commits.
- You want to keep SQLite's single-writer boundary while reducing per-transaction `BEGIN/COMMIT` overhead.

Not suitable for a single serial submit coroutine with very low concurrency, or transaction bodies with non-replayable Python side effects.

## Enabling it

```python
from neotask import SchedulerConfig, TaskPool, TaskPoolConfig

config = TaskPoolConfig.sqlite("tasks.db")
config.sqlite_group_commit = True
config.sqlite_group_commit_max_batch = 16
config.sqlite_group_commit_window_ms = 1.0
pool = TaskPool(handler, config)
pool.start()

scheduler_config = SchedulerConfig.sqlite("tasks.db")
scheduler_config.sqlite_group_commit = True
```

Or pass directly to `StorageConfig.sqlite(...)`:

```python
from neotask import StorageConfig

config = StorageConfig.sqlite(
    "tasks.db",
    group_commit=True,
    group_commit_max_batch=16,
    group_commit_window_ms=1.0,
)
```

| Location | Field | Default | Description |
| --- | --- | --- | --- |
| `StorageConfig.sqlite(...)` | `group_commit` → `sqlite_group_commit` | `False` | Enable group commit |
| `StorageConfig` / `TaskPoolConfig` / `SchedulerConfig` / `EngineConfig` | `sqlite_group_commit` | `False` | Master switch |
| Same | `sqlite_group_commit_max_batch` | `16` | Max transactions per batch; positive integer |
| Same | `sqlite_group_commit_window_ms` | `1.0` | Merge window in milliseconds; non-negative finite number, `0` means no waiting |

Invalid values raise `ValueError` at config or connection configuration time. `StorageConfig.sqlite` uses `group_commit` / `group_commit_max_batch` / `group_commit_window_ms`, while config objects use the `sqlite_` prefix.

## Execution semantics

1. Each `run_transaction` call joins the group-commit queue on the shared connection's dedicated loop and waits for its batch result.
2. A batch is cut when the queue reaches `max_batch` or the merge window expires; the coordinator holds the write-serialization lock, runs one `BEGIN IMMEDIATE`, executes the transaction bodies in order and issues one `COMMIT`.
3. The success path runs no per-item `SAVEPOINT`, avoiding extra SQLite command round trips that would cancel the batching gain.
4. If any transaction body raises, the whole batch rolls back and is replayed one by one in original order (each with its own `BEGIN IMMEDIATE / COMMIT`): successful items commit individually, failing items roll back with their own exception.
5. Items execute in order within a batch; later items see earlier writes, and a failed item's rollback is not visible to later items or batches.
6. Each call returns only after the batch `COMMIT` succeeds; if `BEGIN/COMMIT` fails, all calls in the batch receive an exception and the outer transaction rolls back.
7. Group batches share the write-serialization lock with direct writes and other transaction primitives, so plain writes cannot interleave inside a batch.

## Scope

- **Covered**: `LoopBoundSQLiteConnection.run_transaction`, including task creation/enqueue, state CAS, terminal writes, event appends, checkpoints and Blackboard; SQLite repositories for the same database path in one process share a connection and thus the same coordinator.
- **Not covered**: single-statement `execute` (autocommit) and `executemany_transaction` / `statements_transaction` keep their old behavior; Memory / Redis backends are unaffected.
- Group settings apply per connection / database path; other SQLite repositories for the same path in the same process inherit the configuration.

## Replayability and failure isolation

- A transaction body may run **more than once** when a batch fails and replays, so bodies must contain only replayable database operations and no external side effects (files, network calls, counters) or non-rollbackable Python state.
- On the success path a body executes once; on a batch failure the batch rolls back and replays item by item, so each successful item commits once and failing items roll back.
- Failure isolation matches per-transaction commits: a failed item does not affect other commits in the batch and is invisible to later transactions.

## Performance reference

Repository benchmark (Windows 10 / Python 3.13.15 / SQLite 3.50.4, WAL + `synchronous=NORMAL`; 300 tasks, 16 workers, 8 concurrent submit coroutines, median of 3 interleaved A/B rounds, noop handler):

| Metric | Default (off) | Group commit (on) | Change |
| --- | ---: | ---: | ---: |
| Throughput (tasks/s) | 215.70 | 304.16 | **+41.01%** |
| p95 completion latency (ms) | 232.47 | 151.68 | **−80.79 ms** |
| Avg transactions per batch | — | 13.37 | — |
| Success rate | 100% | 100% | — |

With durable events enabled (150 tasks / 16 workers / 8 submitters, single round): throughput 119.5 → 151.3 tasks/s (+26.6%). Numbers come from a single developer machine and are trend-only; re-measure in your environment.

Reproduce:

```bash
PYTHONPATH=src python scripts/benchmark_sqlite_group_commit.py \
  --tasks 300 --concurrency 16 --submit-concurrency 8 --rounds 3
```

Full report: `docs/neotask-v1.14-sqlite-group-commit.md` and `benchmarks/sqlite_group_commit_ab.json` in the repository.

## Boundaries and notes

- Group commit only reduces commit count; it does not change SQLite's single-writer boundary or cross-process lock contention. Keep a reasonable `sqlite_busy_timeout` for multi-process deployments.
- `window_ms=1.0` waits up to about 1 ms to fill a batch; low-concurrency serial submitters may lose the gain to the window — lower `sqlite_group_commit_window_ms` or set it to `0`.
- A large `max_batch` increases replay scope on batch failure and write-lock hold time; 16 is a good default start.
- Group commit does not change the task state machine, event order or visibility contract; turning it off restores per-transaction commits.
- Closing the connection cancels the coordinator and fails waiting transactions to avoid hangs.

:::note

**Related pages:** [Persistence](../concepts/persistence.md) · [Reliable durable events](./event-store.md) · [Configuration](../start/configuration.md) · [Benchmarks](../reference/benchmarks.md)

:::

## Notes and best practices

- Enable only on SQLite with clear concurrent write pressure; default off preserves existing behavior.
- Start from `max_batch=16`, `window_ms=1.0` and tune after benchmarking real workloads; omit or set the window to `0` for serial single-submitter workloads.
- Custom `run_transaction` bodies must be replayable; do not rely on irreversible external side effects inside a transaction.
- Be careful with the 1 ms merge window when real-time latency matters and traffic is sparse.
