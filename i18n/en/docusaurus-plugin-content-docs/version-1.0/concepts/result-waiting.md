---
title: "Multi-task waiting and streaming"
description: "1.12–1.13 multi-task waiting: wait_all completion-notification fast path, wait_any, iter_results_async and as_completed streaming result views."
slug: /result-waiting
sidebar_label: "Multi-task waiting and streaming"
sidebar_position: 12
---

After 1.7 introduced `wait_all()` result view lists, 1.12 added `wait_any()` and the local completion-notification fast path, and 1.13 completed streaming result collection with `iter_results_async()` and `as_completed()`. They share one waiting core and return result views with the same structure.

## Use cases

- Submit a batch and need all results aligned with input order: use `wait_all()`.
- Only need the first terminal task (fail fast or process the first arrival): use `wait_any()`.
- Process each task as it finishes instead of waiting for the whole batch: use `iter_results_async()` (async) or `as_completed()` (sync).
- Inside an agent or HTTP host, wait on multiple subtasks and advance the flow one result at a time.

## How to choose

| Need | API | Returns |
| --- | --- | --- |
| Single task result | `wait_for_result()` | Executor return value; raises on failure / cancellation / timeout |
| All tasks, aligned with input order | `wait_all()` | List of result views; missing positions are `None` |
| First task to reach a terminal state | `wait_any()` | One result view, or `None` |
| Process in completion order (async) | `iter_results_async()` | Async generator yielding result views one by one |
| Process in completion order (sync) | `as_completed()` | Sync iterator yielding result views one by one |

Result view fields match `wait_all()` (status, result, error, duration and so on); failures and cancellations are also terminal and return a view without raising.

## wait_all (1.7, wake path optimized in 1.12)

```python
views = pool.wait_all(task_ids, timeout=30)
for task_id, view in zip(task_ids, views):
    print(task_id, view["status"])
```

- Returns a list in input order; non-existent tasks are `None`, duplicate IDs are repeated at their positions.
- A single failure does not cancel other tasks; exceeding the shared deadline raises `WaitAllTimeoutError` carrying partial `results` and `timed_out`.
- Since 1.12 the local path is driven by completion notifications: memory / sqlite no longer batch-poll storage and wake immediately when tasks become terminal; Redis keeps a 0.05s cross-process poll fallback. Return structure and timeout semantics are unchanged.
- `TaskScheduler` also forwards `wait_all()` / `wait_all_async()`.

## wait_any (1.12)

```python
first = pool.wait_any(task_ids, timeout=30)
if first is not None:
    print(first["task_id"], first["status"])
```

- Returns the result view of the first task to reach a terminal state; if several are already terminal at call time, the first in input order is returned; concurrent finishes return whichever is observed first.
- Failures / cancellations also return a view without raising; non-existent IDs are ignored; empty input or all missing returns `None` immediately; duplicate IDs are deduplicated before waiting.
- If no task is terminal by the shared deadline, raises `WaitAnyTimeoutError` (`WAIT_ANY_TIMEOUT`) carrying `timed_out` (unique task IDs still unfinished and existing, in input order) and `timeout`, **without cancelling any task**.
- Async counterpart is `wait_any_async()`; `TaskScheduler` forwards the sync version.

## Streaming result views (1.13)

```python
# Async host: inside a FastAPI endpoint or handler
async for view in pool.iter_results_async(task_ids, timeout=60):
    handle(view)

# Sync host: from an external thread
with pool.as_completed(task_ids, timeout=60) as stream:
    for view in stream:
        if view["status"] != "success":
            handle_failure(view)
        else:
            handle_success(view)
```

- Inputs are deduplicated preserving order; missing IDs are ignored; empty input or all missing ends immediately.
- Tasks already terminal at call time are yielded first in input order, the rest in completion order; each unique `task_id` is yielded exactly once.
- Failures / cancellations are yielded too; `timeout` is a shared deadline for the whole iteration, and exceeding it raises `WaitStreamTimeoutError` (`WAIT_STREAM_TIMEOUT`) carrying `completed` (number already yielded), `timed_out` and `timeout`; yielded views are not rolled back and tasks are not cancelled.
- When a consumer `break`s early it must close the stream to release completion listeners: sync uses `with` or `stream.close()`, async uses `await stream.aclose()` in `finally`.
- Available entry points: `TaskPool` provides both; `TaskScheduler` forwards both; `TaskEngine` provides only `iter_results_async()`.
- Sync `as_completed()` raises `RuntimeError` when called on the `TaskPool` event loop thread (inside a task handler); use `iter_results_async()` there instead.

## Timeouts and errors

| Exception | Code | Fields | Trigger |
| --- | --- | --- | --- |
| `WaitAllTimeoutError` | `WAIT_ALL_TIMEOUT` | `results`, `timed_out`, `timeout` | `wait_all` exceeds the shared deadline |
| `WaitAnyTimeoutError` | `WAIT_ANY_TIMEOUT` | `timed_out`, `timeout` | `wait_any` exceeds the shared deadline |
| `WaitStreamTimeoutError` | `WAIT_STREAM_TIMEOUT` | `completed`, `timed_out`, `timeout` | Streaming iteration exceeds the shared deadline |

Timeouts never cancel tasks; call `cancel()` explicitly if you need to stop them.

## Cross-process and performance

- Local completion (memory / sqlite) uses the completion-notification fast path without polling storage; the Redis shared queue keeps a 0.05s cross-process poll fallback, so tasks completed by other instances are observed within about one poll window.
- Since 1.13 wait polling uses the repository batch read `get_many` internally (memory direct lookup, SQLite chunked `IN`, Redis chunked `MGET`, 500 per batch; not public API), reducing round trips; custom repositories that do not implement it fall back to per-ID reads.
- `wait_all` over 2,000 already-terminal tasks is about 25% faster with batch reads (see [Benchmarks](../reference/benchmarks.md)).
- With thousands of tasks, group waits by run / batch to avoid oversized wait sets; on Redis each group still polls unfinished tasks every 0.05s.

## Boundaries

- Waiting only observes terminal states; it does not change task state, retry or deadlock detection.
- Result views do not include task `data`; use `get_task()` for raw data.
- Streaming waits do not push across processes (no Redis pub/sub); Redis cross-process still polls every 0.05s.
- Terminal records are cleaned up by `ttl`; long-running batches should consume results and clean up promptly.

## Notes and best practices

- Use `wait_all()` when you need the full result set in input order; use streaming APIs only when you need to process each completion immediately, not as a loop replacement for `wait_all()`.
- `wait_any()` returns the first terminal task (including failures / cancellations); check `view["status"]` for business success. Empty input or all missing returns `None`.
- Sync `as_completed()` must not be called on the `TaskPool` event loop thread (inside a handler) or it raises `RuntimeError`; use `iter_results_async()` inside the loop.
- Always close the stream when exiting iteration early (sync `with` / `close()`, async `await stream.aclose()`), otherwise completion listeners linger until the tasks finish.
- None of the three wait APIs cancels tasks on timeout; call `cancel()` after catching the timeout if you need to stop them.
- Redis cross-process waits have about a 0.05s poll window, so do not use them as the primary path for 20ms-level feedback; group thousands of tasks into smaller waits.
