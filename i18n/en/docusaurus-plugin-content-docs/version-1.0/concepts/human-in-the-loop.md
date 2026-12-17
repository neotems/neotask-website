---
title: "Human-in-the-loop: waiting and signals"
description: "The waiting state added in v1.3: suspend a task to release concurrency, wake it with an external signal, wait timeouts, and event semantics."
slug: /human-in-the-loop
sidebar_label: "Human-in-the-loop: waiting and signals"
sidebar_position: 3
---

1.3 adds human-in-the-loop capability: a running task can suspend itself, enter the `waiting` state and release its Worker concurrency slot while it waits for an external approval, callback or manual data. When an external caller wakes it with `signal()`, the task is re-enqueued as `pending` and the executor runs again.

```mermaid
stateDiagram-v2
    [*] --> running: Worker dequeues task
    running --> waiting: wait_for_signal()
    waiting --> pending: signal(payload)
    pending --> running: dequeued again
    waiting --> failed: wait timeout
```

## Use cases

- Approval flows: suspend before a critical action such as publishing and release or reject it with an external `signal()`.
- Waiting for manual data or callbacks: free the Worker concurrency slot and continue once the outside fills in the data.
- Long waits that must not hold a concurrency slot: `wait_for_signal()` releases the slot on suspend and re-enqueues after waking.

## Waiting inside the executor

Async tasks use `await wait_for_signal()`; thread executors use `wait_for_signal_sync()`:

```python
from neotask import wait_for_signal

async def publish(data):
    draft = build_draft(data)
    approval = await wait_for_signal("approval", timeout=3600)
    if not approval.get("approved"):
        return {"published": False}
    return await publish_now(draft)
```

| Parameter | Notes |
| --- | --- |
| `signal` | Business wait key such as `"approval"`; it distinguishes multiple waits within one task |
| `timeout` | Wait duration in seconds; when `None` the `waiting_timeout` config applies, and when both are unset there is no timeout |
| Return value | The `payload` passed to `pool.signal(task_id, payload)`, identical for the async and sync variants |

- The first call persists the task as `waiting`, records the wait key and expiry time, then aborts the current execution and releases the concurrency slot; it does not consume the `task_timeout` budget.
- After waking, the task runs again and `wait_for_signal()` returns the payload directly; **the executor reruns from the start**. Earlier steps must be idempotent, or use [checkpoint resume](../reliability/checkpoint.md) to restore intermediate state.
- Process executors have no execution context, so the call raises `RuntimeError`; use an async or thread executor instead.

## External wake-up

```python
pool.signal(task_id, {"approved": True, "reviewer": "alice"})
```

- Only the `waiting` state is accepted; a duplicate wake-up, an already finished task or a changed state returns `False` without a second side effect.
- First come, first served: on success the payload is written, the task is moved to `pending`, re-enqueued and a `task.signal_received` event is published.
- If enqueueing fails (queue full or paused), the change rolls back to `waiting`, the task keeps waiting and the caller can retry later.
- The wake-up may come from another process or another node; the implementation re-reads storage first and does not rely on local state.

## Wait timeout

| Config | Default | Notes |
| --- | --- | --- |
| `waiting_timeout` | `None` | Default wait limit in seconds; `None` means no timeout |
| `waiting_scan_interval` | `30.0` | Interval in seconds for the background scan of expired waiting tasks; ≤ 0 disables it |

The timeout is applied by a background scan that sets the task to `failed` with `failure_reason` set to `waiting_timeout`; the task is not retried automatically. You can also trigger a scan manually:

```python
failed_count = pool.cleanup_expired_waiting()
```

## Concurrency, rate limiting and recovery

- Suspending immediately releases the Worker concurrency slot and the group concurrency quota; after waking, the task goes through group admission again and does not bypass [group limits](./group-limits.md).
- Waiting and waking consume no retry budget; `retry_count` stays unchanged.
- After a process restart, `waiting` tasks stay waiting: they neither run automatically nor get reclaimed, and the timeout scan keeps working.
- `list_tasks(status="waiting")` lists waiting tasks, and the Web console supports the same filter and wake-up.

## Events

| Event | Trigger | Payload |
| --- | --- | --- |
| `task.waiting` | The task successfully suspends | Wait key and expiry time |
| `task.signal_received` | The signal succeeds and the task is re-enqueued | Wake-up payload |
| `task.signal_reverted` | Enqueueing fails after waking and the change rolls back | Rollback reason |

With [persistent events](../reliability/event-store.md) enabled, these three events are written in the same transaction as the state transition and remain queryable after a process restart; otherwise they only travel over the EventBus.

## Usage notes

- Wait keys should be stable and enumerable so operations can locate tasks and wake them in bulk.
- Set a sensible `waiting_timeout` for approval flows so tasks do not hang forever.
- Rerunning the executor means side effects must be idempotent; do not commit irreversible external actions before suspending.
- Many waiting tasks occupy storage records rather than execution slots, but `ttl` and terminal cleanup are still recommended to bound the volume.

## Notes and best practices

- After waking, the executor reruns from the start and `wait_for_signal()` returns the payload directly; side effects before suspending must be idempotent, or use [checkpoint resume](../reliability/checkpoint.md) for intermediate state — never commit irreversible external actions before suspending.
- `signal()` accepts only the `waiting` state; duplicate wake-ups or changed states return `False`, and a failed enqueue rolls back to `waiting` so the caller can retry later.
- The timeout scan sets the task to `failed` with `failure_reason` set to `waiting_timeout` and no automatic retry; set a sensible `waiting_timeout` for approval flows and use `cleanup_expired_waiting()` as a manual fallback.
- Process executors have no execution context and `wait_for_signal()` raises `RuntimeError`; switch to the async executor or to `wait_for_signal_sync()` in the thread executor.
- Suspending releases both the Worker concurrency slot and the group concurrency quota, and waking requires group admission again; waiting and waking consume no retry budget and keep `retry_count` unchanged.
- After a process restart `waiting` tasks stay waiting: they neither run nor get reclaimed; many waiting tasks occupy storage records rather than slots, so pair them with `ttl` and terminal cleanup to bound the volume.
