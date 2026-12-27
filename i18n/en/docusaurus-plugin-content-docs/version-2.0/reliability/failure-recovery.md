---
title: "Failure recovery"
description: "Timeouts, orphaned tasks, stale locks, dead letters, business failure and 1.13 failure-class semantics."
slug: /failure-recovery
sidebar_label: "Failure recovery"
sidebar_position: 1
---

Failure recovery relies on node heartbeats, the task reclaimer and the dead letter queue in Redis mode. Memory and SQLite modes have no automatic reclamation: after a process exits, running tasks remain in `running`. Terminal cleanup only deletes finished records and is not part of failure recovery.

## Use cases

- Reclaim `running` tasks automatically on other nodes after a node crash, killed process or execution timeout, and re-enqueue them.
- Determine why a task finally failed: execution timeout, exhausted retries, stale lock or business failure.
- Let an executor report a business failure with `report_failure()` so the task is finalized as `failed` without automatic retries.
- Investigate event-side delivery failures and dead letters, and replay them with `list_dead_letters()` / `replay_dead_letter()` when needed.

## Recovery sources

| Scenario | Detection | Handling |
| --- | --- | --- |
| Execution timeout | The reclaimer scans `running` tasks and compares `started_at` with the task `ttl` | Re-enqueued if retries remain, otherwise marked failed |
| Node down | Heartbeat not refreshed beyond `heartbeat_timeout` | Surviving nodes reclaim that node's tasks |
| Orphaned task | The task's node is not in the active node set | Reclaimed and re-enqueued |
| Zombie lock | Lock TTL below the threshold or already expired | Cleaned up by the lock scanner |
| Retries exhausted | `retry_count ≥ max_retries` | Marked failed and written to the dead letter queue |

## Timing parameters

| Parameter | Default | Role |
| --- | --- | --- |
| `task_timeout` | `None` | Timeout for a single execution; timed by the worker and enters retry when triggered |
| Task `ttl` | `3600` | Threshold the reclaimer uses to detect a running timeout; long tasks need a larger value set explicitly |
| `reclaimer_interval` | `30` | Reclaimer scan interval in seconds |
| `heartbeat_interval` | `5` | Node heartbeat interval in seconds |
| `heartbeat_timeout` | `20` | Node failure detection in seconds |

:::warning

**The two timeouts are not the same:** `task_timeout` bounds a single execution; the task `ttl` is what the reclaimer uses to decide whether a `running` task has lost contact. Setting only `task_timeout` does not change the reclaim threshold, and vice versa.

:::

## Reclaim flow

1. The reclaimer detects a timed-out or orphaned task.
2. If `retry_count < max_retries`, the count is incremented, the status reset to `pending`, and the task re-enqueued with a delay of `retry_delay × retry_count`.
3. Otherwise the status is set to `failed`, the task is written to the dead letter queue, and the task lock is released.
4. Every handling publishes a `task.reclaimed` event whose payload contains the reason and the action (`requeued` / `failed`).

```python
async def on_reclaimed(event):
    print(event.task_id, event.data)

pool.on_reclaimed(on_reclaimed)
```

## Dead letter queue

In Redis mode, the dead letter queue receives tasks in the following cases:

- automatic retries are exhausted;
- the re-enqueue after reclamation is rejected (queue full or disabled);
- retries were already exhausted at reclaim time.

Dead letters are stored in the `neotask:dead_letter` list and the `neotask:dead_letter:index` hash, kept for 7 days and up to 10,000 entries by default. The current version exposes no query or replay API, so you must read the `DeadLetterQueue` data structures manually through a Redis client or wrap them yourself.

## Event-side recoverability (1.6)

The reclamation, retries and dead letters above cover failure recovery of the task itself. With persistent events in 1.6 there is a second, independent recovery path: task state changes are written atomically to the event store first, and a background deliverer then dispatches them asynchronously to subscribers and consumers.

| Failure | Task-side outcome | Event-side outcome |
| --- | --- | --- |
| Process crashes before delivery | Task state already persisted as configured | The event is still in the store; delivery resumes from the cursor after a restart |
| Subscriber callback raises | The task is unaffected | Retried per `delivery_max_attempts`; moved to the event dead letter once exceeded |
| Process restart | Running tasks handled by the task-side rules | Consumers resume from the committed offset and receive at-least-once delivery |
| Storage full / over capacity | The task write is rolled back | Submission rejected or finished events pruned per `overflow_policy` |

The task dead letter queue and the event dead letter are two independent mechanisms: the former stores records of failed tasks in Redis, the latter stores events whose delivery failed. Event dead letters are queried with `list_dead_letters()` and replayed with `replay_dead_letter()`; task dead letters still need manual handling.

```python
# Inspect and replay events whose delivery failed
for letter in pool.list_dead_letters(limit=20):
    print(letter.event_id, letter.consumer, letter.reason, letter.attempts)

pool.replay_dead_letter(letter.event_id)
```

:::warning

**Back up before enabling the event store:** turning off `persist_progress` significantly reduces write volume, but progress events can then no longer be replayed after a crash. In production, measure the impact of event writes on throughput first, then decide on `max_total_events` and the retention periods.

:::

Delivery semantics are at-least-once rather than exactly-once: consumers must be idempotent by `event_id` or a business key. For the full configuration, cursors and crash matrix see [Persistent events](./event-store.md).

## Business failures versus system errors

Since 1.1 an executor can explicitly register a "business check failed" outcome. It is handled differently from an exception: a business failure is finalized as `failed` immediately, does not enter automatic retry, and is not written to the dead letter queue.

|  | System error | Business failure |
| --- | --- | --- |
| Trigger | The executor raises an exception, times out or is reclaimed | A reason is registered through `report_failure()` |
| Automatic retry | Retried per `max_retries` | Not retried; `retry_count` stays unchanged |
| `failure_reason` | `None` | The registered reason identifier, such as `qa_failed` |
| Dead letter queue | Written after retries are exhausted (Redis) | Not written |
| Event | `task.failed` | `task.failed` |

```python
from neotask import report_failure

async def review(data):
    score = await grade(data["answer"])
    if score < 60:
        report_failure("qa_failed", f"score={score}")
    return {"score": score}
```

Inside an executor, `report_failure()` is synchronous: it only registers the outcome and does not interrupt the business code. When the task function returns normally, the worker marks the task `failed` with the registered reason. The first registration wins, and later calls do not override the reason. Thread executors work the same way; process executors have no access to this context and return `False`.

The parent process of a process executor, or an external orchestrator, uses the task-level API:

```python
# applies to running tasks only
pool.report_failure(task_id, "qa_failed", "score=42")
```

- The task-level `report_failure()` finalizes the task immediately; for tasks still in `pending`, call `cancel()` first.
- The task's `error` field reads `reason: detail`; when no `detail` is provided, only the reason is written.
- Read the verdict through `failure_reason` in `get_result()` / `get_task()`, which distinguishes it from exhausted retries.
- A business failure is not resumed automatically; call `retry(task_id)` explicitly to continue from a checkpoint.

## Failure classes (1.13)

1.13 adds three tiers between "retry everything" and "never retry business failures":

| Failure class | Trigger | Automatic retry | Dead letter (Redis) | `failure_reason` | `error_info` |
| --- | --- | --- | --- | --- | --- |
| Ordinary exception | Raises an `Exception` other than `NonRetryableError` | Per `max_retries` / backoff | Written after retries are exhausted | `None` | `HANDLER_ERROR`, `retryable=true` |
| Non-retryable exception | `raise NonRetryableError(...)` | No retry, `retry_count` unchanged | Not written | `None` | `NON_RETRYABLE_ERROR`, `retryable=false` |
| Retryable business failure | `report_failure(reason, detail, retryable=True)` | Follows existing retry / backoff | Written after retries are exhausted | `reason` (cleared on retry success) | `BUSINESS_FAILURE`, `retryable=true` |
| Default business rejection | `report_failure(reason, detail)` (default `retryable=False`) | No retry, `retry_count` unchanged | Not written | `reason` | `BUSINESS_FAILURE`, `retryable=false` |

```python
from neotask import NonRetryableError, report_failure

async def call_model(data):
    if not data.get("prompt"):
        raise NonRetryableError("invalid prompt")               # zero retries, zero dead letters
    if data.get("upstream_busy"):
        report_failure("upstream_busy", "429", retryable=True)  # enters retry / dead-letter path
        return {"retried": True}
    return {"ok": True}
```

- `NonRetryableError` is exported from the top-level `neotask` package and fits deterministic failures such as input validation or content policy rejection; the task ends as `FAILED` without retries, dead letters or consuming `retry_count`.
- `report_failure(..., retryable=True)` keeps `error_info.code="BUSINESS_FAILURE"`, `retryable=true` and `failure_reason`, fitting transient business failures such as upstream 429 / 5xx; on retry success `failure_reason` is cleared, and when exhausted the existing dead-letter flow runs.
- The default `report_failure(reason, detail)` / `retryable=False` behavior matches 1.12.
- Both depend on execution context: async / thread executors can use them in handlers; the process executor does not propagate ContextVar, so the parent still uses `pool.report_failure(task_id, reason)` to fail directly. `TaskPool.report_failure[_async]` / `TaskScheduler.report_failure[_async]` expose no `retryable` parameter.
- `explain_task()` gives a deterministic suggestion for `NON_RETRYABLE_ERROR` (fix the input or cause and resubmit); retryable business failures exhausted keep the existing suggestion.

## Boundaries and preconditions

- Automatic reclamation is created only when `storage_type="redis"` and `redis_url` are configured. Since 1.0.8, `enable_reclaimer` and `enable_heartbeat` genuinely control component creation; disabling heartbeats removes the node liveness view and orphan reclamation is skipped.
- Orphan reclamation requires the node manager; without active node information it is skipped to avoid false positives.
- Reclamation does not terminate the business code in the original process. If the old node recovers and is still executing, the task may run twice.
- Locks reduce the probability of duplicate execution but do not replace business-level idempotency.
- The reclaimer handles at most 100 tasks per cycle; with a large backlog, several nodes must reclaim together.

:::note

**Recommended practice:** set an explicit `ttl` for every long task, keep `heartbeat_timeout` below the node restart time, and make tasks idempotent. See [Configuration](../start/configuration.md) for the related settings.

:::

## Notes and best practices

- Automatic reclamation is created only when `storage_type="redis"` with `redis_url`; memory and SQLite have no automatic reclamation, so running tasks stay `running` after a process exits.
- `task_timeout` limits a single execution, while the task `ttl` is the reclaimer's threshold for an overrunning `running` task; they are different — set both explicitly and raise `ttl` for long tasks.
- Reclamation does not terminate business code in the original process, so a recovered old node may run the task again; locks reduce the probability but never replace business-level idempotency.
- A business failure is finalized as `failed` directly, triggers no automatic retry, writes no dead letter and keeps `retry_count` unchanged; call `retry(task_id)` explicitly to continue from a checkpoint.
- 1.13 failure classes: deterministic failures raise `NonRetryableError` (zero retries, zero dead letters, `NON_RETRYABLE_ERROR`); transient business failures use `report_failure(..., retryable=True)` to enter the existing retry / dead-letter path; default `retryable=False` matches the old behavior.
- `NonRetryableError` and `report_failure(retryable=True)` only work inside execution; the process executor relies on the parent calling `pool.report_failure(task_id, reason)` to fail directly, and public methods expose no `retryable` parameter.
- Disabling heartbeats removes the node liveness view and skips orphan reclamation; the reclaimer handles at most 100 tasks per cycle, so a large backlog needs several nodes reclaiming together.
- Task dead letters and event dead letters are two separate mechanisms: task dead letters have no public query or replay API yet, while event dead letters support `list_dead_letters()` / `replay_dead_letter()` and consumers must still be idempotent by `event_id`.
