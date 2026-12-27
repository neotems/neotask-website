---
title: "Persistence"
description: "Memory, SQLite, and Redis backends: use cases, data semantics, and switching."
slug: /persistence
sidebar_label: "Persistence"
sidebar_position: 7
---

The storage backend determines whether task records, queues, periodic definitions and shared context survive a process exit. NeoTask 1.x provides three implementations — memory, SQLite and Redis — selected with `storage_type`. Durable events (1.6) reuse the same backend, and since 1.14 the Blackboard also has a matching shared store per backend.

## Use cases

- Choose between development/testing, single-host persistence and multi-node peer deployments by comparing memory / SQLite / Redis capabilities and limits.
- Confirm which data actually survives a restart when you need tasks, queues, periodic definitions or checkpoints to be retained.
- Understand how durable events and consumer offsets follow the same backend retention rules when enabling `event_store`.
- Plan upgrades of older SQLite databases or terminal cleanup and archival with the automatic upgrade and cleanup rules.

## Comparison

|  | memory | SQLite | Redis |
| --- | --- | --- | --- |
| Dependencies | None | `aiosqlite` (core dependency) | `neotask[redis]` |
| Task records | In-process | Single file | Redis keys |
| Queue | Heap | Table | ZSET |
| Cross-process sharing | No | Limited (same file) | Yes |
| Failure reclamation | None | None | Yes |
| Durable events (1.6) | In-process | Across restarts | Across restarts |
| Suitable scale | Development and testing | Single host, low volume | Multiple nodes, high concurrency |

## memory

```python
from neotask import TaskPool, TaskPoolConfig

pool = TaskPool(executor=handle, config=TaskPoolConfig.memory())
```

Tasks, the queue and periodic definitions exist only in the current process. Everything is lost when the process exits, and no heartbeat, reclaimer or dead letter queue is created. On the memory backend the Blackboard uses `MemoryBlackboardStore`, which is also in-process and not persisted; use SQLite / Redis when context must survive restarts or be shared (see [Shared context (Blackboard)](./blackboard.md)).

## SQLite

```python
config = TaskPoolConfig.sqlite("/var/lib/neotask/neotask.db")
pool = TaskPool(executor=handle, config=config)
```

The database contains four groups of tables:

| Table | Contents |
| --- | --- |
| `tasks` | Task data, status, priority, node, retry count, result, progress, failure reason, parent-child links, cost and duration, `session_id` and `evaluation` (1.14) |
| `queue` | ID, priority and enqueue time of tasks waiting to execute |
| `task_checkpoints` | Checkpoint state for resuming, stored by `(task_id, version)` |
| `periodic_tasks` / `periodic_executions` | Periodic task definitions and execution records (when persistence is enabled) |
| `blackboard` | 1.14 Blackboard shared context (`scope` / `key` / JSON `value` / `expires_at` / `accessed_at`), created on demand |

With `event_store` enabled, additional event tables are created; when it is disabled they are not created:

| Table | Contents |
| --- | --- |
| `task_events` | Durable event bodies; `sequence` is globally monotonic and `event_id` is `evt_{sequence}` |
| `event_store_meta` | Sequence watermark, pruned watermark and event counts |
| `task_event_meta` | Per-task event count, used by `max_events_per_task` |
| `event_consumer_offsets` | Committed offset of each consumer |
| `event_delivery_retries` | Deliveries awaiting retry with their next attempt time |
| `event_dead_letters` | Snapshots of events whose delivery retries are exhausted |

:::warning

**Concurrent write limits:** SQLite writes on a single connection are already serialized, so concurrent submissions from multiple workers in the same process do not raise `database is locked`. Writes still execute one after another, and additional workers do not produce linear scaling. In the 1.2.1 end-to-end comparison, 1,000 tasks with 4 workers reached 519 tasks/s at P50 1.0 s; the Memory backend measured 4,761 tasks/s on the same path. A single writer is still recommended in production; switch to Redis when you need high-concurrency writes.

:::

Since 1.14 you can opt into [SQLite group commit](../reliability/sqlite-group-commit.md) (`sqlite_group_commit`, off by default) to merge concurrent `run_transaction` calls into fewer `BEGIN/COMMIT` cycles, rolling back a failing batch and replaying it item by item; it reduces commit count without changing the single-writer boundary.

The path must be writable and its directory must already exist. In containers, mount a persistent volume rather than placing the file on the container's ephemeral layer.

## Redis

```python
config = TaskPoolConfig.redis(
    "redis://127.0.0.1:6379/0",
    node_id="worker-1",
)
pool = TaskPool(executor=handle, config=config)
```

Main key spaces:

| Key | Type | Purpose |
| --- | --- | --- |
| `task:{task_id}` | String / JSON | Task record |
| `neotask:ckpt:{task_id}` | Hash | Checkpoint versions; the field is the version number |
| `queue:priority` | ZSET | Priority queue; the score is the priority |
| `queue:delayed` | ZSET | Delay index in the repository layer |
| `lock:task:{task_id}` | String | Per-task mutex lock |
| `neotask:nodes` | Set | Set of nodes |
| `neotask:node:{node_id}` | Hash | Node information and heartbeat |
| `neotask:dead_letter` | List | Dead letter queue |
| `neotask:events:*` | String / Hash / ZSET | 1.6 durable events: sequences, event bodies, indexes, time indexes, consumers and dead letters |
| `neotask:blackboard*` | Hash / ZSET | 1.14 Blackboard context, LRU order and expiry index (maintained atomically by Lua) |
| `periodic_task:{id}` | String | Periodic task definition |
| `periodic_tasks` | Set | Set of periodic task IDs |

All nodes must connect to the same Redis database and use a unique `node_id`. Redis mode enables node heartbeats, task reclamation, the dead letter queue and distributed locks. `TaskPoolConfig.redis()` sets `lock_type` to `"redis"` automatically; if you construct `TaskPoolConfig(storage_type="redis", ...)` by hand, `lock_type` still defaults to `"memory"`, so multi-node deployments must set it to `"redis"` explicitly.

## Actual persistence scope

| Data | Persisted | Notes |
| --- | --- | --- |
| Task records and results | Yes (SQLite / Redis) | Preserved across restarts once written; terminal records are cleaned up per the retention period |
| Priority queue | Yes (SQLite / Redis) | Tasks not yet dequeued can be recovered |
| Periodic task definitions | Yes (persistence required) | Except in memory mode |
| Checkpoints | Yes (SQLite / Redis) | Memory keeps them in-process only; deleted together with the task or when terminal records are cleaned up |
| Blackboard context | Yes (SQLite / Redis) | Three backends since 1.14; memory is in-process only while SQLite / Redis survive restarts |
| Delayed heap / time wheel | No | In-process only; waiting tasks are not enqueued automatically after a restart |
| EventBus real-time events | No | Best effort inside the process; does not survive restarts |
| Durable events and consumer offsets | Yes (SQLite / Redis, requires `event_store`) | Memory keeps them in-process only; events have their own retention period and are not deleted with the task |
| Metrics, progress callbacks | No | Runtime data; progress events are persisted only when `persist_progress=True` |

## Automatic upgrade of existing databases (1.1)

1.1.0 adds seven columns to task records — `failure_reason`, `checkpoint_version`, `parent_task_id`, `estimated_cost`, `cost_tracking`, `queue_wait_ms` and `duration_ms` — and adds the `task_checkpoints` table. Upgrading from 1.0.x requires no manual migration:

- When an existing SQLite file is opened, the startup path issues `ALTER TABLE ADD COLUMN` for each missing column, and a missing `task_checkpoints` table is created automatically;
- 1.1.1 adds `TaskRepository.ensure_ready()`; `TaskPool.start()` returns only after the schema is ready, so queries at startup cannot hit missing columns;
- When several repositories or processes open the same old database at the same time, repeated column additions are treated as idempotent and no longer crash with `duplicate column name`; other errors are still raised.

The automatic upgrade only adds columns and default values; it does not move data and does not replace migration scripts between backends. Back up the SQLite file before upgrading. New columns read as their default values on old records, so no backfill is needed.

## Cleanup

1.0.8 enables terminal cleanup by default: every `terminal_cleanup_interval` (60 seconds by default) a scan deletes `success` / `failed` / `cancelled` records older than the retention period. The retention period comes from `terminal_retention_seconds`; 0 means reusing each task's own `ttl` (3600 seconds by default).

```python
config = TaskPoolConfig(
    enable_terminal_cleanup=True,
    terminal_cleanup_interval=60.0,
    terminal_retention_seconds=7 * 24 * 3600,  # keep terminal records for 7 days
)

# trigger one cleanup manually; returns the number of deleted records
pool.cleanup_terminal_tasks()

# clean by time/status (1.10)
from datetime import datetime, timezone
pool.purge_completed(
    before=datetime.now(timezone.utc),
    statuses=("success",),
)
```

A task-level `ttl` is the **result retention period** (completion time + `ttl`), not an execution timeout; execution timeouts use `task_timeout`. To keep audit records long term, disable automatic cleanup or set a larger `terminal_retention_seconds` and archive records yourself. Checkpoints of cleaned-up tasks are deleted as well; the dead letter queue still expires per `dead_letter_ttl` (7 days by default) and is unaffected by terminal cleanup. See [storage maintenance](../reference/storage-maintenance.md) for SQLite compaction.

Durable events have their own pruning loop: lifecycle events follow `terminal_retention_seconds` and progress events follow `progress_retention_seconds`, pruned in batches every `prune_interval`. **Deleting a task or cleaning up terminal records never deletes events**; events are retained under their own policy, and `purge_task_events(task_id)` removes them immediately when needed. The upper bounds are controlled by `max_total_events` and `max_events_per_task`; see [Reliable durable events](../reliability/event-store.md) for the behavior when they are exceeded.

## Notes and best practices

- The memory backend loses all tasks, queues and periodic definitions on process exit and creates no heartbeat, reclaimer or dead letter queue; use it only for development and tests.
- SQLite writes are serialized, so more workers do not scale linearly; keep a single writer in production and switch to Redis for high write concurrency.
- With Redis, all nodes must connect to the same database and use a unique `node_id`; when constructing config manually, set `lock_type` to `"redis"` explicitly.
- A task-level `ttl` is the result retention period, not an execution timeout — use `task_timeout` for the latter; for long-term audit records disable automatic cleanup or raise `terminal_retention_seconds` and archive yourself.
- The delayed heap, real-time EventBus events and metrics are not persisted; delayed tasks waiting at restart are not re-enqueued automatically. Blackboard persistence depends on the backend (memory is not persisted; SQLite / Redis are).
- For heavy SQLite concurrent writes you may enable `sqlite_group_commit` to cut commit count, but transaction bodies must be replayable and deployments should keep a single-writer boundary.
- Deleting a task or cleaning terminal records never deletes durable events; call `purge_task_events(task_id)` when you need them removed immediately.
