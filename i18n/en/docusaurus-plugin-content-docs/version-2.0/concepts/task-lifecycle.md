---
title: "Task lifecycle"
description: "State transitions from submission to terminal states, event callbacks, and result access."
slug: /task-lifecycle
sidebar_label: "Task lifecycle"
sidebar_position: 2
---

A task passes through only a small set of states between submission and completion. States live in the storage layer and events are published through the event bus; the sync and async APIs read the same record.

## Use cases

- Understand the transitions from `pending` to terminal states (`success` / `failed` / `cancelled`) and what triggers them.
- Understand 2.0 task-level pause/resume (`paused`) and the `task.paused` / `task.resumed` events.
- Wait for results with `wait_for_result` / `wait_all` and subscribe to state events with `on_*`.
- Bound history with `terminal_retention_seconds` and terminal cleanup.

## States

| State | Meaning | Terminal |
| --- | --- | --- |
| `pending` | Created and waiting for a worker to dequeue it | No |
| `running` | Claimed by a node and executing | No |
| `waiting` | Added in 1.3: suspended during execution while waiting for an external `signal()`; does not occupy a worker slot | No |
| `paused` | 2.0 task-level pause: saves/reuses a checkpoint and interrupts current execution; occupies no queue or worker slot and remains in execution plane inventory and lease renewal | No |
| `success` | Execution finished and the return value is saved | Yes |
| `failed` | Execution failed and retries are exhausted, the reclaimer judged it failed, the wait timed out, or the executor reported a business failure | Yes |
| `cancelled` | Explicitly cancelled | Yes |
| `scheduled` | Reserved in the enum; delayed tasks in 1.x stay `pending` while they wait | No |

## Normal transitions

```mermaid
stateDiagram-v2
    [*] --> pending: submit()
    pending --> running
    running --> waiting: wait_for_signal()
    waiting --> pending: signal(payload)
    waiting --> failed: wait timed out
    running --> success
    running --> failed: failure / timeout / reclaimed
    failed --> pending: automatic retry
    failed --> [*]: retries exhausted
    pending --> cancelled: cancelled before start
    running --> cancelled: cancelled while running
    waiting --> cancelled: cancelled while waiting
    pending --> paused: pause_task() (2.0)
    running --> paused: pause_task() (2.0)
    waiting --> paused: pause_task() (2.0)
    paused --> pending: resume_task() injects checkpoint and requeues (2.0)
    paused --> cancelled: cancel paused task (2.0)
    success --> [*]
    cancelled --> [*]
```

## Querying and waiting

| Method | Returns |
| --- | --- |
| `get_status(task_id)` | The state string; `None` if the task does not exist |
| `get_task(task_id)` | The full record, including data, priority, progress, node, retry count and timestamps |
| `get_result(task_id)` | `task_id`, `status`, `result`, `error`, `error_info`, `failure_reason`, `task_type`, `batch_id`, `tags`, `metadata`, `parent_task_id`, `estimated_cost`, `cost_tracking`, `queue_wait_ms`, `duration_ms`, plus creation and completion times |
| `wait_for_result(task_id, timeout=300)` | Returns the result on success; raises on failure, cancellation or timeout |
| `wait_all(task_ids, timeout=None)` | Since 1.7 returns a list of result views in input order; positions that are missing or not yet finished are `None`, a single failure does not raise, and exceeding the shared deadline raises `WaitAllTimeoutError`; since 1.12 woken locally by completion notifications |
| `wait_any(task_ids, timeout=None)` | 1.12 returns the result view of the first terminal task; empty or all-missing input returns `None`, and exceeding the shared deadline raises `WaitAnyTimeoutError` without cancelling tasks |
| `iter_results_async` / `as_completed` | 1.13 yields result views one by one in completion order; exceeding the shared deadline raises `WaitStreamTimeoutError` without cancelling tasks |

:::note

**Cross-node waiting:** besides listening to local events, `wait_for_result()` re-checks storage every 0.2 seconds, so it still returns promptly when the task runs on another node.

:::

## Events

Callbacks must be async functions with the signature `async def handler(event: TaskEvent)`. Events enter a background queue first; the EventBus consumer task then dispatches them to subscribers in order. Exceptions raised by a callback are logged and swallowed, and never affect task execution.

| Registration method | Event | `event.data` |
| --- | --- | --- |
| `on_created` | `task.created` | The full task dict |
| `on_started` | `task.started` | `{"node_id": "..."}` |
| `on_completed` | `task.completed` | The executor's raw return value |
| `on_failed` | `task.failed` | `{"error": "..."}` |
| `on_cancelled` | `task.cancelled` | `None` |
| `on_progress` | `task.progress` | `{"progress": 0.5, "message": "...", "timestamp": ...}` |
| `on_reclaimed` | `task.reclaimed` | Reclaim reason and related details |
| `event_bus.subscribe("task.waiting", handler)` | `task.waiting` (1.3) | Wait key and expiry time |
| `event_bus.subscribe("task.signal_received", handler)` | `task.signal_received` (1.3) | Wake-up payload |
| `event_bus.subscribe("task.signal_reverted", handler)` | `task.signal_reverted` (1.3) | Rollback reason when the re-enqueue after wake-up fails |
| `event_bus.subscribe("task.paused", handler)` | `task.paused` (2.0) | `{"old_status": "running"}` |
| `event_bus.subscribe("task.resumed", handler)` | `task.resumed` (2.0) | `{"old_status": "paused"}` |
| `event_bus.subscribe("task.checkpointed", handler)` | `task.checkpointed` | `{"version": 3}` |
| `event_bus.subscribe("task.cost_reported", handler)` | `task.cost_reported` | Cost details of this report |

:::note

**The 1.1 / 1.3 / 2.0 events have no convenience methods:** `task.checkpointed`, `task.cost_reported`, `task.waiting`, `task.signal_received`, `task.signal_reverted`, `task.paused` and `task.resumed` can only be subscribed through `pool.event_bus.subscribe("event_name", handler)`.

:::

With [durable events](../reliability/event-store.md) enabled, the state-transition events in the table above are written to the event store in the same transaction as the task state: `created`, `started`, `waiting`, `signal_received`, `signal_reverted`, `completed`, `failed`, `cancelled`, `retry`, `deleted` and the 2.0 additions `paused` / `resumed` / `reclaimed` can be queried and replayed, while `progress` (by default), `checkpointed` and `cost_reported` are outside the durable scope.

```python
import asyncio
from neotask import TaskPool, TaskPoolConfig

async def on_completed(event):
    print("done", event.task_id, event.data)

pool = TaskPool(executor=handle)
pool.on_completed(on_completed)
```

## Event bus backpressure

By default the event queue is unbounded, so production speed is limited only by memory. With `event_queue_max_size` set, new events are dropped and counted once the queue is full; when a single callback exceeds `event_slow_handler_threshold` seconds, the slow-callback counter is incremented. Dropped events do not change task state, but any monitoring or downstream step that depends on them misses a notification.

```python
config = TaskPoolConfig(
    event_queue_max_size=1000,        # None means unbounded
    event_overflow_policy="drop",    # only drop is supported
    event_slow_handler_threshold=0.5,
)
pool = TaskPool(executor=handle, config=config)

print(pool.event_bus.get_stats())
# queue_size / max_queue_size / processed_events / dropped_events
# slow_handler_calls / slow_handler_threshold / is_running
```

:::warning

**Slow subscribers delay event timestamps:** events are handled by a separate consumer task, so `task.completed` may be observed later than the task actually finished. When you need exact durations, instrument inside the task body or use the timestamps from `get_task()`; do not treat event lag as execution latency.

:::

## Terminal state cleanup

Since 1.0.8, `success` / `failed` / `cancelled` tasks past their retention period are cleaned up every 60 seconds by default, so memory and storage do not grow without bound as task volume increases. The retention window comes from `terminal_retention_seconds`; when it is 0, each task's own `ttl` is used.

```python
config = TaskPoolConfig(
    enable_terminal_cleanup=True,
    terminal_cleanup_interval=60.0,
    terminal_retention_seconds=0,     # 0 = clean up by each task's ttl
)

# Clean up expired terminal tasks now and return the number removed
removed = pool.cleanup_terminal_tasks()
```

:::note

Cleanup removes only terminal records past their retention period. It does not touch `pending` / `running` tasks and is not the same as failure reclamation. The checkpoints of removed tasks are deleted as well. If you need long-term audit records, disable automatic cleanup or set `terminal_retention_seconds` high enough, and archive the records yourself.

:::

## Progress reporting

Async tasks call `report_progress()`; sync tasks running under the thread executor call `report_progress_sync()`. Progress values are clamped to 0–1, and a successful task is set to 1.0 automatically.

```python
from neotask import report_progress, report_progress_sync

async def async_task(data):
    await report_progress(0.3, "parsing input")
    await asyncio.sleep(1)
    await report_progress(0.8, "writing results")
    return {"ok": True}

def thread_task(data):
    report_progress_sync(0.5, "processing")
    return {"ok": True}
```

:::warning

The process executor runs in a separate process and cannot share the progress context, so `report_progress()` returns `False`.

:::

## Cancel, retry and delete

| Operation | Behavior | Restriction |
| --- | --- | --- |
| `cancel(task_id)` | Removes the task from the queue and sets it to `cancelled` | Only `pending` / `running` / `waiting` / `paused` tasks can be cancelled; running business code is not forcibly terminated |
| `retry(task_id, delay=0)` | Resets a terminal task to `pending`, re-enqueues it and injects the latest checkpoint | Only `failed` / `cancelled` tasks can be retried; `retry_count` is preserved |
| `pause_task(task_id)` (2.0) | Persists a `pending` / `running` / `waiting` task as `paused`, saves/reuses a checkpoint and interrupts current execution; emits `task.paused` | Only the non-terminal states above apply; thread / process executors only support cooperative interruption |
| `resume_task(task_id)` (2.0) | Restores a `paused` task to `pending`, injects the latest checkpoint and requeues it with an internal high priority; emits `task.resumed` | The task must be `paused`; it may re-run from the checkpoint, so side effects must be idempotent |
| `delete(task_id)` | Deletes the task record and clears waiters | Does not stop code that has already started |

:::note

**Automatic retry:** after an execution failure, if `retry_count < max_retries`, the task returns to `pending` and is re-enqueued. Since 1.11 the delay is computed by `RetryPolicy` (linear `retry_delay × n` by default) with fixed / exponential modes and a delay cap available; since 1.13 retries depend on the failure class: ordinary exceptions and `report_failure(..., retryable=True)` retry, while `NonRetryableError` and default `report_failure()` get zero retries. See [RetryPolicy](./retry-policy.md). Both automatic and manual retries inject the latest checkpoint into `data["__checkpoint__"]`; once retries are exhausted the task is written as `failed`, and in Redis mode an entry is also published to the dead-letter queue.

**Budget guard:** since 1.13 tasks with `max_cost` / `max_tokens` are evaluated after cost is persisted; strictly exceeding a cap ends as `failed` + `BUDGET_EXCEEDED`, keeps accumulated cost, and does not retry or enter dead letters. See [Budget guard](./budget-guard.md).

:::

:::note

**Business failures:** after the executor calls `report_failure(reason, detail)`, the task is set to `failed` as soon as the current execution ends and `failure_reason` is recorded; no retry budget is consumed and nothing is written to the dead-letter queue. For how failures are judged and ended externally, see [Failure recovery](../reliability/failure-recovery.md).

:::

## Notes and best practices

- Cancel, retry and delete never force-stop business code that has already started: `cancel()` only applies to `pending` / `running` / `waiting` / `paused`, and `delete()` does not stop in-flight code either.
- `TaskPool.pause()` / `resume()` are instance-level queue pause/resume; use `pause_task(task_id)` / `resume_task(task_id)` (sync and `_async` variants) for per-task pause/resume. With 2.0 execution plane integration attached, `paused` tasks continue lease renewal and inventory reporting.
- Both automatic and manual retries inject the latest checkpoint; `retry()` only applies to `failed` / `cancelled` tasks and keeps the existing `retry_count`.
- The process executor shares no progress context and `report_progress()` returns `False`; switch to the async or thread executor when you need progress reporting.
- With a bounded event queue, dropped events do not change task state but can make monitoring or follow-up flows miss a notification; inspect `event_bus.get_stats()` for dropped events and slow handler counts.
- Events are dispatched by a separate consumer task, so `task.completed` may be observed later than the actual completion; use `get_task()` timestamps or in-task timing for accurate durations.
- Terminal cleanup only deletes expired terminal records and their checkpoints and is not failure recovery; to keep audit records long term, disable automatic cleanup or raise `terminal_retention_seconds` and archive yourself.
