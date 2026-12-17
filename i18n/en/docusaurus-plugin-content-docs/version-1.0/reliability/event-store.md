---
title: "Reliable persistent events"
description: "The v1.6 persistent event store: writes in the same transaction as state, queries and cursors, consumer offsets, retries and dead letters, retention policies, and the read-only view."
slug: /event-store
sidebar_label: "Reliable persistent events"
sidebar_position: 2
---

1.6 adds an optional persistent event store (Outbox): task lifecycle events are written in the **same local storage transaction** as the task state. Events carry a stable ID and a global sequence and can be queried, replayed and compensated; consumers resume from their offset, and failures enter exponential backoff and then the dead letter store. It is off by default, and while off the behavior is identical to 1.5.x.

## Use cases

- Reliably consume lifecycle events for billing, notification or auditing: events are written in the same transaction as state, can be queried and replayed, and consumers resume from their offset.
- Diagnose crash windows and compensate: if a process dies after committing a terminal state but before publishing to EventBus, the events can still be replayed from the store after restart.
- Troubleshoot and audit with `neotask events` or the read-only web event view without starting a task pool.
- Incrementally pull events for one task or globally by cursor using `after_sequence` and a persistent consumer.

## Two event channels

| Channel | Purpose | Delivery semantics | Lifecycle |
| --- | --- | --- | --- |
| `EventBus` | In-process realtime notification | Best effort; dropped when the queue is full | Current process only |
| Persistent event store | Replay, recovery, compensation | Written in the same transaction as state; at-least-once per consumer | SQLite / Redis survive restarts; Memory is in-process only |

Neither replaces the other: enabling persistent events does not change the EventBus drop policy, and persistent events are not forwarded to the EventBus automatically. Business code that needs reliable consumption should register a persistent consumer instead of relying on realtime subscriptions.

## Enable and configure

```python
from neotask import EventStoreConfig, TaskPool, TaskPoolConfig

config = TaskPoolConfig.sqlite("/var/lib/neotask.db")
config.event_store = EventStoreConfig(enabled=True)

with TaskPool(executor=handle, config=config) as pool:
    pool.register_event_consumer("billing", billing_handler, start_from="earliest")
    task_id = pool.submit({"order": "A-1"})
    pool.wait_for_result(task_id)
```

`EventStoreConfig` is attached to `TaskPoolConfig`, `SchedulerConfig` and `EngineConfig`. All fields are listed below:

| Field | Default | Notes |
| --- | --- | --- |
| `enabled` | `False` | Master switch; when off no tables or keys are created and nothing extra is written |
| `persist_progress` | `False` | Whether to persist `task.progress`, with its own retention policy |
| `terminal_retention_seconds` | `86400` | Retention period for lifecycle events in seconds; 0 disables time-based pruning |
| `progress_retention_seconds` | `3600` | Retention period for progress events in seconds; effective only with `persist_progress` |
| `max_total_events` | `1000000` | Upper bound on total events per node |
| `max_events_per_task` | `1000` | Upper bound on events per task |
| `overflow_policy` | `"reject"` | Behavior when the total limit is exceeded: `reject` fails the write; `prune_terminal` first prunes the oldest lifecycle events and retries |
| `prune_interval` | `60.0` | Periodic prune interval in seconds; ≤ 0 disables periodic pruning |
| `prune_batch_size` | `1000` | Events pruned per batch |
| `delivery_poll_interval` | `0.5` | Consumer poll interval in seconds |
| `delivery_batch_size` | `100` | Events fetched per poll |
| `delivery_max_attempts` | `5` | Maximum delivery attempts per event |
| `delivery_retry_base_seconds` | `1.0` | Exponential backoff base in seconds |
| `delivery_retry_max_seconds` | `300.0` | Backoff ceiling in seconds |
| `max_dead_letters` | `10000` | Event dead letter capacity |
| `dead_letter_retention_seconds` | `604800` | Dead letter retention period in seconds; 0 disables time-based pruning |

Constraints when enabling:

- `running_persist_delay` must be `0`, otherwise constructing the config raises `ValueError` immediately. A delayed write skips the `started` state write, so it cannot share the transaction with `task.started`.
- SQLite / Redis keep events and offsets across process restarts; Memory can replay only in-process and loses everything on restart, so it cannot back a crash-recovery promise.
- Events from before enabling cannot be backfilled; recording starts at the moment of enabling.
- After disabling the switch the tables and keys stay idle and are no longer written; clean them up with `purge_task_events()` or a storage migration script.

## Atomic writes

```mermaid
flowchart TB
    A["Lifecycle method call"] --> B["Validate state and event capacity"]
    B --> C["Write task state"]
    C --> D["Append event and assign sequence"]
    D --> E["Commit transaction"]
    B -. "Capacity or validation failure" .-> F["EventStoreFullError<br/>neither state nor event is written"]
    D -. "Write failure" .-> G["Full rollback"]
```

All three backends guarantee the same semantics:

| Backend | Atomic scope |
| --- | --- |
| Memory | Task repository and event repository share one lock |
| SQLite | State write and event insert run inside the same `run_transaction` |
| Redis | Event write is embedded in the task script and completed by the same Lua script |

- When the event write fails (including a capacity rejection), the state transition fails with it; "state changed but event missing" cannot happen.
- If the process crashes after the state commit but before the EventBus publish, the persistent event already exists and replay can recover it; the lost realtime notification matches the EventBus best-effort semantics.
- When a duplicate create is rejected by the storage unique key, no `task.created` is written; combined with periodic slot deduplication there is still exactly one creation event.

## Persistence scope

| Event | Persisted | Notes |
| --- | --- | --- |
| `task.created` | Yes | Same transaction as creation (including atomic create-and-enqueue) |
| `task.started` | Yes | Same transaction as `PENDING → RUNNING` |
| `task.completed` / `task.failed` / `task.cancelled` | Yes | Same transaction as the terminal write |
| `task.retry` | Yes | Covers both manual and automatic retries |
| `task.status_changed` | Yes | Generic status update interface |
| `task.waiting` / `task.signal_received` / `task.signal_reverted` | Yes | 1.3 human-in-the-loop |
| `task.deleted` | Yes | Same transaction as deletion; events outlive the task |
| `task.progress` | Optional | Appended separately when `persist_progress=True`; not part of the state transaction |
| `task.reclaimed` | No | Reclaim and re-enqueue span multiple transactions; EventBus only |
| `task.cost_reported` / `task.checkpointed` | No | Not state transitions; EventBus only |

## Identity and cursors

- `sequence`: monotonically increasing within a single node's event store, with one counter shared across tasks; it also acts as the cursor for replay and consumer offsets.
- `event_id`: format `evt_{sequence}`, unique and stable within one store; redelivery, replay and dead letter recovery reuse the same ID, and consumers deduplicate by it.
- `after_sequence`: returns only events with `sequence > after_sequence`; `0` starts from the earliest currently visible event.
- When the requested range has already been pruned, `EventCursorExpiredError` is raised, carrying `last_pruned_sequence` and the current oldest sequence; it **does not silently fall back to the earliest event**.
- `after_sequence < 0` raises `ValueError`; `limit ≤ 0` returns an empty list and the upper bound is 1000; a cursor beyond the latest sequence returns an empty list rather than an error.
- After the store is wiped (database dropped / flushed), sequences restart at 1; offsets and events must be cleaned up together, and an old offset must never read a new store.

## Query API

The following methods also come with `_async` variants under the same names:

| Method | Returns | Notes |
| --- | --- | --- |
| `list_task_events(task_id, after_sequence=0, limit=100, event_types=None)` | `list[EventRecord]` | Per-task query, ascending `sequence` |
| `list_events(after_sequence=0, limit=100, event_types=None)` | `list[EventRecord]` | Cross-task query, used for replay |
| `get_event(event_id)` | `EventRecord \| None` | Read a single event by ID |
| `latest_event_sequence()` | `int` | Highest sequence allocated |
| `purge_task_events(task_id)` | `int` | Delete all events of a task; returns the count |

```python
for record in pool.list_task_events(task_id, event_types=["task.completed"]):
    print(record.sequence, record.event_id, record.event_type, record.data)
```

`EventRecord` fields: `event_id`, `sequence`, `event_type`, `task_id`, `timestamp`, `node_id`, `schema_version`, `data`; `event_class` is derived from the type (`progress` for `task.progress`, `lifecycle` for the rest) and drives the two retention policies.

When the event store is not enabled, these interfaces raise `UnsupportedFeatureError`.

## Consumers and delivery semantics

| Method | Notes |
| --- | --- |
| `register_event_consumer(name, handler, start_from="latest")` | Register a consumer; `start_from` accepts `latest` / `earliest`, and an existing persistent offset takes precedence |
| `unregister_event_consumer(name)` | Unregister and keep the offset; registering again resumes from it |
| `reset_event_consumer(name, sequence)` | Move the offset backward or forward explicitly; raises `ValueError` beyond the latest sequence |

- Return from `handler(record)` counts as success and commits the offset; raising an exception counts as failure. Handlers run on the event dispatch loop, so blocking calls are forbidden; slow work should be offloaded to a thread or process.
- **At-least-once**: if the process crashes before the offset commit, the same event is delivered again after restart, so consumers must be idempotent by `event_id`.
- **Ordered per consumer**: a single consumer processes events serially by `sequence` and does not skip a retrying event to handle later ones. Head-of-line blocking is explicit semantics; once the retry limit is exceeded the event moves to the dead letter store and the offset advances.
- Consumer names are unique within one store. Multi-process deployments sharing SQLite / Redis must use distinct consumer names — 1.6 does not support spreading one consumer name across processes, and there are no consumer groups or leases.

## Retries and dead letters

```mermaid
stateDiagram-v2
    [*] --> Delivering
    Delivering --> Committed: handler returns normally
    Delivering --> Retrying: exception raised, limit not reached
    Retrying --> Delivering: backoff expires
    Retrying --> DeadLetter: maximum attempts reached
    DeadLetter --> Retrying: replay dead letter
    Committed --> [*]
    DeadLetter --> [*]: purge dead letters
```

- After the `n`th failure the retry interval is `min(base × 2^(n-1), max)`, corresponding to `delivery_retry_base_seconds` and `delivery_retry_max_seconds`.
- After `delivery_max_attempts` the event moves to the dead letter store and the offset is committed past it so later events continue; the dead letter keeps a full event snapshot, so it can be replayed even after the original event has been pruned.
- When dead letters reach `max_dead_letters`, that consumer stops advancing its offset and raises an alert (backpressure) instead of dropping events; it resumes automatically after cleanup or replay.
- Event dead letters and task execution dead letters are two separate structures with different semantics and lifecycles.

| Method | Notes |
| --- | --- |
| `list_dead_letters(consumer=None, limit=100, offset=0)` | Query dead letters, ascending by creation time |
| `replay_dead_letter(event_id, consumer=None)` | Put a dead letter back on the delivery queue; returns whether it was found |
| `purge_dead_letters(consumer=None)` | Delete dead letters; returns the count |

Replay does not change the committed offset and may cause duplicate delivery; consumers must still be idempotent by `event_id`.

## Retention and capacity

- Lifecycle events are pruned by `terminal_retention_seconds` and progress events by `progress_retention_seconds`, independently; a retention of 0 disables time-based pruning but capacity limits still apply.
- Before writing, `max_total_events` and `max_events_per_task` are checked; exceeding them raises `EventStoreFullError` and the state transition fails with it.
- With `overflow_policy="prune_terminal"`, the oldest lifecycle events are pruned in batches and the write is retried once; if capacity is still insufficient an error is raised. A lagging consumer may then receive `EventCursorExpiredError`, which is an explicit outcome.
- The prune loop runs every `prune_interval` and removes up to `prune_batch_size` events per batch until nothing is left to prune.
- Task deletion and terminal cleanup **do not delete events**: events live on under their own retention policy, and "silently drop the oldest events when full" never happens.

## Progress event persistence

With `persist_progress=True`, the `task.progress` produced by `update_progress()` is appended to the event store separately:

- throttled to a minimum interval of 1 second, and force-written when progress reaches 100%;
- outside the state transaction, so insufficient capacity or a failed write only logs a warning and does not affect progress reporting itself;
- uses its own retention period and capacity and does not compete with lifecycle events for quota.

## Observability

The `get_metrics()` snapshot gains an `event_store` section:

```json
{
  "event_store": {
    "enabled": true,
    "latest_sequence": 42,
    "oldest_sequence": 1,
    "pruned_total": 0,
    "dead_letter_count": 0,
    "consumers": {"billing": 42},
    "consumer_lag": {"billing": 0},
    "delivery": {"delivered": 42, "retried": 1, "dead_lettered": 0}
  }
}
```

When not enabled the section is `{"enabled": false}`. If a field cannot be read it stays `None` and the overall snapshot is unaffected.

The optional `WebUIServer` exposes a read-only event view that reuses the same semantics as the query API:

| Endpoint | Notes |
| --- | --- |
| `GET /api/events` | Global events; supports `after_sequence`, `limit`, `event_types` |
| `GET /api/events/{event_id}` | Single event |
| `GET /api/tasks/{id}/events` | Events of one task |
| `GET /api/events/stream` | Incremental SSE push with cursor-based resume |

The API returns `501` when the event store is not enabled and `409` when the cursor has expired (the body contains `oldest_sequence` / `last_pruned_sequence`); nothing is skipped silently. The CLI can inspect SQLite / Redis directly:

```bash
neotask events --storage sqlite --sqlite-path /var/lib/neotask.db --limit 20
neotask events --storage redis --redis-url redis://127.0.0.1:6379/0 \
  --task-id ORDER-1001 --event-type task.completed --json
```

## Crash and failure matrix

| Scenario | Outcome |
| --- | --- |
| The process is killed after the terminal commit but before the EventBus publish | Events are queryable and replayable after restart; the realtime notification is lost |
| The process is killed before the state write | Neither state nor event exists |
| Event insert fails (disk / capacity) | The state write rolls back and the call returns an error |
| The consumer handles the event but crashes before committing the offset | The same `event_id` is delivered again after restart |
| Crash after the offset commit | The event is not delivered again |
| Restart while retrying | The retry record and the next attempt time are kept and backoff continues |
| Dead letter capacity is full | The offset stops advancing and an alert is raised; no event is lost |
| Pruning races with reads | The read returns the snapshot at that moment; if the cursor falls into a pruned range an explicit error is raised |

## Boundaries

- Only single-node semantics are guaranteed; there is no cross-node event forwarding, consumer group, distributed lease or remote Webhook.
- Exactly-once delivery is not implemented; idempotency keys are maintained by consumers.
- `reclaimed` is not persisted; atomic reclaim and re-enqueue is left to a later version.
- Disabled by default; when enabled only `running_persist_delay=0` is supported.

A complete runnable example lives in the repository at `examples/26_reliable_events.py`; it demonstrates atomic writes, progress throttling, retry-to-dead-letter, replay and resuming after a restart.

## Notes and best practices

- Off by default; when enabled only `running_persist_delay=0` is supported, otherwise constructing the configuration raises `ValueError`.
- Only single-node semantics are guaranteed with no cross-node event forwarding; multiple processes sharing SQLite / Redis must each use a unique consumer name, since 1.6 has no consumer groups or leases.
- Delivery is at-least-once: a crash before committing the offset or a dead letter replay delivers the same `event_id` again, so consumers must be idempotent by `event_id`.
- Events are bounded by `max_total_events` and `max_events_per_task`; exceeding them raises `EventStoreFullError` and fails the state transition together. With `prune_terminal`, a lagging consumer may receive `EventCursorExpiredError`.
- Handlers run on the event dispatch loop, so blocking calls are forbidden; offload slow work to threads or processes, and note that one consumer processes events serially by `sequence`, which causes head-of-line blocking.
- The Memory backend replays events only within the process and loses them on restart, so it cannot back a crash-recovery promise; deleting a task or terminal cleanup never deletes events — call `purge_task_events(task_id)` to remove them immediately.
