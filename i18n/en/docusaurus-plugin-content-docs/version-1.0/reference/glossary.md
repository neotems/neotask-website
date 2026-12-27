---
title: "Glossary"
description: "Unified definitions of core terms such as task, queue, worker, scheduling, retry, reclaim, dead letter, waiting, streaming results, budget guard, structured tasks, durable events and the 1.14 Blackboard / Session / Evals / Analytics / group commit."
slug: /glossary
sidebar_label: "Glossary"
sidebar_position: 4
---

This page unifies the task, queue, scheduling and reliability terms that recur throughout the docs. When a concept is unfamiliar, look it up here first and then move on to the corresponding chapter.

| Term | English / identifier | Definition |
| --- | --- | --- |
| Task | Task | One unit of computation to be executed, with data, status, priority, result and timestamps |
| Task pool | TaskPool | Public entry point for immediate tasks; manages submission, the queue, workers and results |
| Scheduler | TaskScheduler | Adds delayed, submit-at, fixed-interval and Cron scheduling on top of the task pool |
| Executor | TaskExecutor / Executor | The component that actually runs tasks: async, thread or process |
| Worker | Worker | Concurrent unit that pulls tasks and invokes the executor |
| Queue | Queue | Priority-ordered set of pending tasks with a capacity limit |
| Prefetch | Prefetch | Workers fetch tasks in batches ahead of time to cut dequeue overhead |
| Priority | Priority | Four levels 0–3, lower is more urgent, FIFO within a level |
| Lifecycle | Lifecycle | State transitions and the event sequence from creation to a terminal state |
| Terminal state | Terminal state | `success` / `failed` / `cancelled`; no further transitions |
| Retry | Retry | Re-enqueue with a linear delay after an execution error |
| Timeout | Timeout | `task_timeout` bounds one execution; `ttl` bounds the task lifetime |
| Waiting | Waiting | Suspended state introduced in 1.3: the task releases its concurrency slot and waits for an external `signal()` |
| Wait key | Signal | The business key in `wait_for_signal("approval")`, used to tell apart multiple waits of the same task |
| Wake-up | Signal | An external `pool.signal(task_id, payload)` call that moves a `waiting` task back to `pending` |
| Group limit | Group limits | 1.5 limits concurrency and rate per `group`, with a configurable default and a strict mode |
| Periodic slot deduplication | Periodic slot | 1.5 deduplicates periodic tasks by time slot; task IDs look like `PRD_{periodic_task_id}_{slot}` |
| Heartbeat | Heartbeat | Redis-mode node liveness report used for failure detection |
| Reclaimer | Reclaimer | Redis-mode component that adopts tasks from lost nodes or expired runs |
| Dead letter | Dead letter | Records of tasks that exhausted retries or failed reclaim; Redis mode only |
| Checkpoint | Checkpoint | Persisted snapshot of in-task progress used to resume |
| Parent / child task | Parent / child task | Linked through `parent_task_id`; not aggregated automatically |
| Task dependency | Task dependency | 1.11 single-parent, linear, same-store; child is released only after parent success |
| Task chain | `submit_chain` | 1.11 submit an ordered dependency chain with optional parent result injection and first-step idempotency |
| Retry policy | `RetryPolicy` | 1.11 fixed / linear / exponential backoff with `max_delay` cap, no jitter |
| Task explanation | `explain_task` | 1.11 read-only schema v1: queue, dependency blocking, retry and suggestions |
| Priority update | `update_priority` | 1.11 `pending` tasks only, user priorities 0–3; update the field first, then best-effort reorder the queue |
| Production preset | `production` | 1.12 `TaskPoolConfig.production()` / `SchedulerConfig.production()`: sqlite / redis only, Redis sets `lock_type="redis"` automatically, optional `durable_events` |
| Wait-any | `wait_any` | 1.12 returns the result view of the first terminal task; timeout raises `WaitAnyTimeoutError` without cancelling tasks |
| Streaming results | `iter_results_async` / `as_completed` | 1.13 yields result views one by one in completion order; timeout raises `WaitStreamTimeoutError` without cancelling tasks |
| Result view | Result view | Read-only result dictionary shared by 1.7 `wait_all()`, 1.12 `wait_any()` and 1.13 streaming waits, carrying status, result, error and durations |
| Budget guard | Budget guard | 1.13 per-task `max_cost` / `max_tokens`; strictly exceeding a cap ends with non-retryable `BUDGET_EXCEEDED` |
| Budget snapshot | `remaining_budget` | 1.13 read-only budget snapshot inside execution; returns `None` without a cap, outside context or in the process executor |
| Non-retryable exception | `NonRetryableError` | 1.13 raised in handlers to fail directly (`NON_RETRYABLE_ERROR`) with zero retries and zero dead letters |
| Retryable business failure | `report_failure(..., retryable=True)` | 1.13 keeps `BUSINESS_FAILURE` and enters the existing retry / dead-letter path; default `retryable=False` fails directly |
| Idempotency key | `idempotency_key` | 1.7 business deduplication key decoupled from `task_id`; the same key with the same parameters returns the original task, a different payload raises `IdempotencyConflictError` |
| Structured task fields | `task_type` / `batch_id` / `session_id` / `tags` / `metadata` | 1.7 optional business dimensions; `session_id` is new in 1.14 for per-session queries, counts and bulk purges |
| Structured query | `TaskQuery` | 1.7 limited AND query model; `metadata` only accepts whitelisted keys; 1.14 adds `session_id` |
| Structured error | `error_info` | 1.7 error code, exception type, retryable flag and truncated traceback of a failed task |
| Lock fence | `lock_fence` | 1.7.1 monotonic token of the Redis lock, used to reject terminal writes from an old executor |
| Session dimension | `session_id` | 1.14 optional task session field (≤ 128 chars) for `list_tasks(session_id=...)`, `TaskQuery`, `get_cost_summary` / `get_evaluation_summary` |
| Blackboard | `BlackboardStore` | Shared context introduced in 1.1 and ported in 1.14; Memory / SQLite / Redis backends with `scope` / `ttl` / `blackboard_max_entries` LRU |
| Shared context scope | `scope` | 1.14 Blackboard namespace (such as `task:<id>` / `group:<g>` / `session:<s>`), `None` for the default global space |
| Evaluation reporting | Evals / `report_evaluation` | 1.14 stores the latest `{score, labels, evaluator}` and emits `task.evaluation_reported`; scores are not interpreted and never affect scheduling |
| Evaluation summary | `get_evaluation_summary` | 1.14 aggregates evaluated counts, average/min/max score, label counts and evaluator counts by task or session |
| Quality report | Analytics | 1.14 read-only scan of durable events aggregating success rate, retry rate, token cost and `cold_start` by `task_type` / `session` / `group` |
| Cold-start flag | `cold_start` | Buckets in a quality report with fewer terminal samples than `min_samples` (default 20); rate fields are `null` |
| Checkpoint rollback | `rollback_checkpoint` | 1.14 rolls a terminal task back to a checkpoint version, truncates newer versions and records the reason in `__checkpoint_rollback__` |
| SQLite group commit | `sqlite_group_commit` | 1.14 opt-in SQLite write batching (off by default): merges concurrent `run_transaction` commits and replays a failing batch in order |
| Event bus | EventBus | Component that delivers lifecycle events to subscribers asynchronously |
| Durable event | Durable event / Outbox | 1.6 event records written in the same transaction as task state; queryable and replayable |
| Event sequence | `sequence` | A globally monotonically increasing cursor inside a single node's event store; event IDs are `evt_{sequence}` |
| Cursor | `after_sequence` | Returns only events with a larger sequence; raises `EventCursorExpiredError` when it falls into a pruned range |
| Consumer | Event consumer | A handler registered by name that resumes reading durable events from its offset |
| Consumer offset | Consumer offset | The highest sequence a consumer has acknowledged; reading resumes from there after a restart, giving at-least-once delivery |
| Event dead letter | Event dead letter | Snapshot of an event whose delivery retries are exhausted; can be queried, replayed or purged |
| Metrics snapshot | Metrics snapshot | Counters and aggregate view returned by `get_metrics()` without loading task entities |

## Easily confused concepts

| Pair | Difference |
| --- | --- |
| `ttl` vs `task_timeout` | `ttl` is the task lifetime and reclaim threshold; `task_timeout` forcibly interrupts a single execution. Setting only one leaves a blind spot. |
| `cancel()` vs `delete()` | Cancel removes the queue entry and marks the task `cancelled` but does not undo side effects; delete only removes the record and does not interrupt a running task. |
| `report_failure()` vs raising | Use `report_failure()` for default business rejections: the task ends without retry; 1.13 transient business failures use `report_failure(..., retryable=True)` to retry, and deterministic failures raise `NonRetryableError` for zero retries. |
| `wait_all()` vs `wait_any()` vs streaming | `wait_all()` returns the full result list aligned with input order; `wait_any()` returns only the first terminal task; `iter_results_async()` / `as_completed()` yield one result view per completion. |
| Budget cap vs forced cancellation | The 1.13 budget guard is cooperative and only evaluates on cost reporting or terminal persistence without interrupting in-flight calls; cancellation terminates tasks but also does not refund reported cost. |
| `task_id` vs `idempotency_key` | `task_id` prevents the same ID from being created twice; `idempotency_key` prevents the same business request from being submitted twice. Both scopes are limited to the current storage. |
| `session_id` vs Blackboard `scope` | `session_id` is a task field and query/aggregation dimension; Blackboard `scope` is a context namespace. They are not auto-linked; the usual convention is `scope=f"session:{session_id}"`. |
| Evaluation `score` vs budget cap | Evaluation scores are only stored and aggregated and never change task state, retries or cost; budget caps are enforced independently by `max_cost` / `max_tokens`. |

## Advanced concept contrasts

| Pair | Difference |
| --- | --- |
| `waiting` vs `pending` | `waiting` has started executing but suspended itself and holds no worker; `pending` has not executed yet and holds a queue slot. |
| Task dead letter vs event dead letter | A task dead letter is a task in Redis that exhausted retries; an event dead letter is a snapshot of a durable event whose delivery failed. The two structures never mix. |
| EventBus vs durable events | The former is in-process, best effort and droppable; the latter is committed with the state in one transaction, survives restarts and guarantees at-least-once delivery. |
| Lock vs fencing token | A lock only guarantees one holder at a time; a fencing token additionally rejects late writes from an old holder, but it does not roll back side effects that already happened. |

## Continue reading

- Overall structure and data flow: [Architecture overview](../concepts/architecture.md)
- State transitions and events: [Task lifecycle](../concepts/task-lifecycle.md)
- Parent dependencies and chains: [Task dependencies and chains](../concepts/task-dependencies.md)
- Retry backoff and failure classes: [RetryPolicy](../concepts/retry-policy.md)
- Multi-task waiting and streaming: [Multi-task waiting and streaming](../concepts/result-waiting.md)
- Budget guard: [Budget guard](../concepts/budget-guard.md)
- Blocking and retry explanation: [Task explanation](./task-explanation.md)
- Waiting and signals: [Human in the loop](../concepts/human-in-the-loop.md)
- Event replay and cursors: [Reliable durable events](../reliability/event-store.md)
- Shared context and scopes: [Shared context (Blackboard)](../concepts/blackboard.md)
- Session fields and aggregation: [Session dimension](../concepts/session.md)
- Evaluation writes and summaries: [Evaluation reporting (Evals)](../concepts/evaluations.md)
- Local quality report: [Read-only quality report](../reliability/analytics.md)
- Checkpoint history and rollback: [Checkpoints](../reliability/checkpoint.md#checkpoint-history-rollback)
- SQLite group commit: [SQLite group commit](../reliability/sqlite-group-commit.md)
- Metric fields: [Monitoring and health checks](../reliability/monitoring.md)
- Benchmark methodology: [Benchmarks](./benchmarks.md)

:::note

**Doc version:** this page covers NeoTask {{v1.version}} ({{v1.releasedAt}}). Terms follow the public 1.x API; planned concepts are marked as such in the [roadmap](../roadmap.md).

:::
