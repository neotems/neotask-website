---
title: "Troubleshooting"
description: "Common issues, log analysis, diagnosis, deployment problems, and performance questions."
slug: /troubleshooting
sidebar_label: "Troubleshooting"
sidebar_position: 8
---

NeoTask troubleshooting follows a fixed order: confirm the task's state, identify which layer owns that state, then check that layer's inputs (submit parameters, config, storage and upstream dependencies). This page is organized by symptom for direct lookup.

## Use cases

- Match symptoms to common causes and fixes when tasks stick in `pending` / `running`, submissions fail, results are empty or tasks run twice.
- Consult this page when analyzing log keywords, error diagnosis and the global snapshot.
- Troubleshoot deployment and performance issues (throughput, latency, memory growth) and confirm common behavior questions such as `waiting` timeouts and duplicate event delivery.

## Common issues {#common-issues}

| Symptom | Likely cause | Action |
| --- | --- | --- |
| Task stays `pending` | Pool not started, concurrency is 0, queue occupied by other tasks, delayed task not yet due | Call `pool.start()` explicitly; check `worker_concurrency`; observe `get_queue_size()` and `get_metrics()` |
| Task stays `running` | Executor blocked, waiting on external IO, no timeout set | Set `task_timeout`; look for blocking calls in the executor |
| `QueueFullError` on submit | Queue reached `queue_max_size` | Raise consumption, lower submit rate or increase capacity |
| `database is locked` | Multiple processes writing the same SQLite file | Keep a single writer, or switch to Redis |
| Redis connection failure | `neotask[redis]` not installed, wrong address, password / TLS mismatch | Install the extra; verify the URL; check security groups and certificates |
| Empty result / serialization failure | Return value is not JSON-serializable, or the task is still running | Return JSON-native types only; check `get_status()` first |
| Same task runs twice | Business logic not idempotent; lock expired or cross-node Redis lock not used | Deduplicate in business logic; use `TaskPoolConfig.redis()` in Redis mode |
| Periodic job never fires | Memory backend does not persist, invalid Cron, scheduler instance stopped | Use SQLite / Redis; validate expressions at startup; confirm the scheduler process is alive |
| Historical tasks missing | Terminal cleanup removed them, or `ttl` is too short | Increase retention; export in completion events when audit is needed |
| `EventStoreFullError` on submit | Total event count, per-task or dead letter capacity exceeded (with `event_store` enabled) | Raise `max_total_events` / `max_events_per_task`, or set `overflow_policy="prune_terminal"` |
| `EventCursorExpiredError` while consuming events | The cursor is earlier than the prune watermark | Restart from `oldest_sequence`, or increase retention |
| Event dead letters keep growing | Consumer callbacks fail persistently | Inspect `reason` in `list_dead_letters()`; call `replay_dead_letter()` after fixing |
| Event endpoints return `501` | `event_store.enabled=False` | Enable `EventStoreConfig(enabled=True)` and recreate the pool |

## Log analysis {#log-analysis}

NeoTask uses the standard `logging` module with the logger name `NeoTask`. Your application can take over its handlers and level:

```python
import logging

logging.getLogger("NeoTask").setLevel(logging.DEBUG)
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
```

Focus on these keywords while diagnosing:

| Keyword | Meaning | Next step |
| --- | --- | --- |
| `Task execution timeout` | A single run exceeded `task_timeout` | Check executor duration and external dependencies |
| `Queue is full` | Queue capacity exhausted | Scale out or throttle |
| `Failed to initialize distributed components` | Redis component initialization failed | Check Redis connectivity and installed extras |
| `slow handler` / event drop counters | Event callback exceeded the threshold or a bounded queue overflowed | Make callbacks asynchronous and set a sane bound |
| `reclaim` | The reclaimer took over an unreachable or timed-out task | Check node liveness and `ttl` |
| `database is locked` | SQLite write lock contention | Move to a single writer or migrate to Redis |

When logs include task IDs, correlate submit, execute, retry and completion by `task_id`. For structured logs, add a JSON formatter on the application side instead of changing the library's log format.

## Diagnosis {#diagnosis}

### State first, then fields

```python
result = pool.get_result(task_id)
print(pool.get_status(task_id))
print(result)
print(pool.get_task(task_id))
```

| Field | Diagnostic value |
| --- | --- |
| `status` | Which phase the task is in |
| `error` | System exception summary; empty does not mean success, read it with status |
| `failure_reason` | Business failure reason, distinct from system exceptions |
| `retry_count` | Whether it keeps failing; hitting the cap means fixing business logic or upstream |
| `queue_wait_ms` | Queue time; far above execution time means insufficient capacity |
| `duration_ms` | Execution time; near the timeout threshold means tuning or optimization |
| `node_id` | Which node executed or lost the task |

### Then the global snapshot

```python
import json

print(json.dumps(pool.get_metrics(), ensure_ascii=False, indent=2))
print(json.dumps(pool.get_health_status(), ensure_ascii=False, indent=2))
```

A rising `queue_depth_by_priority` means under-consumption; a rising `oldest_pending_age_seconds` means worsening queues; a rising `retry_queue_size` points at an unstable upstream; `storage_healthy=False` points straight at the storage layer.

### Exception reference

| Exception | Meaning | Action |
| --- | --- | --- |
| `TaskNotFoundError` | ID does not exist or was cleaned up | Verify the ID; increase retention |
| `TaskAlreadyExistsError` | Explicit `task_id` duplicated | Use automatic IDs or query first |
| `BatchSubmitError` | Some batch entries failed and the batch was rolled back | Read `index` / `cause` and fix that entry |
| `TimeoutError` | Waiting for a result timed out; the task did not fail | Query status; the task may still be running |
| `UnsupportedFeatureError` | The current configuration does not support the feature (for example, the event store not being enabled, or an injected custom component lacking support) | Enable the corresponding configuration or switch to a supported component/backend |
| `EventStoreFullError` | The event store reached its total / per-task / dead letter limit | Raise the capacity, enable `prune_terminal`, or purge dead letters first |
| `EventCursorExpiredError` | The requested `after_sequence` has already been pruned | Re-read from the exception's `oldest_sequence`; do not reuse the old cursor |

## Deployment issues {#deployment-issues}

| Scenario | Cause | Fix |
| --- | --- | --- |
| All tasks lost after a container restart | Memory backend, or SQLite without a persistent volume | Switch to SQLite and mount `/data`, or use Redis |
| Duplicate execution after a rolling update | Old container exited without graceful shutdown; tasks were reclaimed | Extend `stop_grace_period`; make business logic idempotent |
| Periodic jobs fire on every replica | Every replica registered the same periodic job | Keep one scheduler instance, or use Redis persistence and mutual exclusion |
| SQLite writes slow down or lock | Multiple processes writing one file, or the file sits on a network share | Single writer, local disk; migrate to Redis when needed; with heavy concurrent submits evaluate `sqlite_group_commit` (see [SQLite group commit](./sqlite-group-commit.md)) |
| Redis memory keeps growing | Terminal records or dead letters are not cleaned up | Check `ttl`, cleanup flags and dead-letter capacity |
| High CPU from K8s probes | High-frequency probing with `get_stats()` | Use `get_health_status()` and lower the frequency |
| Process exit hangs | In-flight tasks did not finish within the shutdown timeout | Shorten tasks or raise `shutdown(timeout)`, and extend the orchestrator grace period |
| Duplicate event consumption across replicas | The same consumer name is used while SQLite / Redis is shared | Give each process a unique consumer name; 1.6 does not support sharing a name |

## Performance issues {#performance-issues}

### Throughput will not rise

1. Check `worker_concurrency` and node count; total concurrency is the sum across nodes.
2. Check whether the executor blocks the event loop; move CPU-heavy work to a process executor.
3. Check event callback duration; slow callbacks stall event consumption and may trigger drops.
4. Check storage: SQLite serial writes cap throughput, and Redis is bound by network round trips.
5. For batches, use `submit_batch()` instead of per-item round trips across the event loop.
6. With `event_store` enabled, every lifecycle event adds one more write in the same transaction, and SQLite throughput drops noticeably (measured at about 1.8× the elapsed time); keep it disabled when you do not need replay, or enable it only for critical tasks; since 1.14 SQLite deployments with many concurrent submits can evaluate `sqlite_group_commit` (see [SQLite group commit](./sqlite-group-commit.md)).

### Latency increased

- High `queue_wait_ms`: a queueing problem; scale out or raise priority.
- High `duration_ms`: an execution problem; inspect external calls and lock waits.
- Latency-sensitive sparse tasks: disable prefetch or reduce `prefetch_size`; prefetch raises throughput but increases single-task latency.
- Scheduling latency: check `scan_interval` and system load; enable the time wheel for many delayed tasks.

### Memory keeps growing

- The event bus is unbounded by default: set `event_queue_max_size` and confirm callbacks do not back up.
- Terminal records are not cleaned up: confirm `enable_terminal_cleanup=True` and the retention period.
- Progress or results are too large: shrink `result` and store large objects externally.
- Prefetch is too large: lower `prefetch_size`.
- Persistent events: check `max_total_events`, `prune_interval` and the dead letter capacity; events and task records are retained independently.

## FAQ {#faq}

### Why is there no `neotask start` command?

NeoTask is an embedded library, not a standalone daemon. Create a `TaskPool` or `TaskScheduler` at application startup and tasks run with the process. The CLI only offers version output, a light benchmark and `neotask events` event inspection.

### How do persistent events differ from the EventBus?

`EventBus` is in-process real-time notification: best effort, droppable and not durable across restarts. Persistent events are written in the same transaction as the task state, can be queried, replayed and resumed across restarts, but only guarantee at-least-once delivery. Use persistent events when you need auditing or compensation, and the EventBus when you need low-latency notification. See [Reliable persistent events](./event-store.md).

### Can an event be delivered twice?

Yes. A crash before the consumer commits its offset, a dead letter replay or a rollback via `reset_event_consumer()` can all cause duplicate delivery. Make processing idempotent by `event_id` or a business key; do not assume exactly-once.

### Will a `waiting` task wait forever?

It does not time out automatically unless `waiting_timeout` is set. After the timeout it is treated as failed; you can also end it with `cleanup_expired_waiting()` or `cancel()`. Waiting tasks do not occupy worker slots.

### `wait_for_result` timed out — is the task still running?

It may be. The wait timeout affects only the caller and does not cancel the task. Confirm with `get_status()` and call `cancel()` if needed.

### Do synchronous functions block the event loop?

A plain synchronous function passed directly is wrapped into an async call by the default executor, so it does not block. But calling synchronous blocking code inside a coroutine still blocks the whole loop; move that logic into `ThreadExecutor` or `ProcessExecutor`.

### Why does automatic reclamation only exist in Redis mode?

Heartbeat and reclamation depend on a cross-node view and shared storage. Memory / SQLite are single-process semantics with no reliable node registry or task ownership, so the reclaimer is not enabled. Use Redis when production needs automatic takeover.

### Should I set both `ttl` and `task_timeout`?

Yes. The former controls record retention and reclamation criteria; the latter forcibly interrupts overly long execution. Setting only one leaves a blind spot.

### How do I confirm a task did not run twice?

Locks reduce probability but do not replace business idempotency. Deduplicate with a stable business key or upsert, carry an idempotency key in task data, and ensure Redis locks are used in a multi-node deployment.

### Can I delete task records directly?

You can call `delete(task_id)`, but it does not undo side effects already applied. Cancel queued tasks with `cancel()` first; deleting a running task does not interrupt execution.

### Do I need to migrate data after upgrading?

SQLite adds missing columns automatically at startup; for cross-backend or major-version migrations, back up first and validate the scripts in staging.

:::note

**Still stuck:** open an issue on [GitHub Issues](https://github.com/neopen/neotask/issues) with `neotask.__version__`, backend type, task state, the `get_metrics()` snapshot and relevant logs. Never paste logs containing secrets or business data publicly.

:::

## Notes and best practices

- Follow the fixed diagnosis order: check task state and `get_task()` / `get_result()` fields first, then the `get_metrics()` global snapshot, and finally submit parameters, config, storage and upstream dependencies.
- A `wait_for_result()` timeout affects only the caller and never cancels the task; `waiting` tasks do not time out automatically unless `waiting_timeout` is set, and can also be ended with `cleanup_expired_waiting()` or `cancel()`.
- Passing a plain sync function wraps it as an async call, but blocking code called inside a coroutine still blocks the whole event loop; move such logic to `ThreadExecutor` or `ProcessExecutor`.
- Locks only reduce the chance of duplicate execution and never replace business idempotency; multi-node deployments need Redis locks plus deduplication or upsert on a stable business key.
- `delete(task_id)` neither reverts side effects that already happened nor stops in-flight execution; call `cancel()` first for queued tasks.
- Before asking for help, prepare `neotask.__version__`, backend type, task state, the `get_metrics()` snapshot and relevant logs, and never paste logs containing secrets or business data publicly.
