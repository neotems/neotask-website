---
title: "Glossary"
description: "Unified definitions of core terms such as task, queue, worker, scheduling, retry, reclaim, dead letter, waiting, streaming results, budget guard, structured tasks and durable events."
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
| Structured task fields | `task_type` / `batch_id` / `tags` / `metadata` | 1.7 optional business dimensions used for querying, counting and bulk purging |
| Structured query | `TaskQuery` | 1.7 limited AND query model; `metadata` only accepts whitelisted keys |
| Structured error | `error_info` | 1.7 error code, exception type, retryable flag and truncated traceback of a failed task |
| Lock fence | `lock_fence` | 1.7.1 monotonic token of the Redis lock, used to reject terminal writes from an old executor |
| Blackboard | Memory context store | In-process shared context available on the Memory backend only |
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

## Advanced concept contrasts

| Pair | Difference |
| --- | --- |
| `waiting` vs `pending` | `waiting` has started executing but suspended itself and holds no worker; `pending` has not executed yet and holds a queue slot. |
| Task dead letter vs event dead letter | A task dead letter is a task in Redis that exhausted retries; an event dead letter is a snapshot of a durable event whose delivery failed. The two structures never mix. |
| EventBus vs durable events | The former is in-process, best effort and droppable; the latter is committed with the state in one transaction, survives restarts and guarantees at-least-once delivery. |
| Lock vs fencing token | A lock only guarantees one holder at a time; a fencing token additionally rejects late writes from an old holder, but it does not roll back side effects that already happened. |

## 2.0 execution plane terms ({{v2.version}}) {#flow-terms}

| Term | English / identifier | Definition |
| --- | --- | --- |
| Execution plane integration | Flow integration | The 2.0 capability that runs NeoTask as the NeoFlow execution plane, entered through `neotask.flow.FlowIntegration` |
| Four ports | TaskSource / EventSink / EventSource / InstanceRegistry / ExecutionChannel | Transport-agnostic inbound, outbound, registry and execution coordination protocols; Redis Streams and HTTPS Webhook adapters are provided and can be mixed |
| TaskSource | TaskSource | Inbound port: receives task and control messages, provides `ack` / `retry` / `dead_letter` and dead-letter replay |
| EventSink | EventSink | Outbound port: publishes events in batches and returns `PublishResult` |
| EventSource | EventSource | Mergeable event source: the core EventStore or a sandbox event stream (D5) |
| InstanceRegistry | InstanceRegistry | Registry port: reports instance capability, resources, usage and heartbeats |
| ExecutionChannel | ExecutionChannel | Active execution coordination port: reports lease renewals, checkpoints and inventory, and receives responses |
| Delivery State | Delivery State | Outbound delivery state stored per `(target_id, event_id)`: `PENDING` / `INFLIGHT` / `ACKED` / `DEAD` |
| Multi-target outbound | Multi-target outbound | Additional targets via `FlowConfig.extra_outbounds`; each target has independent Delivery State, retries and dead-letter space |
| Relay lease | Relay lease | Lease for claiming event records during multi-process relaying, 30 seconds by default (D7); can be taken over after expiry |
| Execution envelope | `data.__helpenx__` | Execution context written into task `data` (`execution_id`, `assignment_id`, `assignment_generation`, `fencing_token`, lease and workflow fields, etc.) |
| Generation fields | assignment_id / assignment_generation | Paired fields per D11; echoed in outbound events and result views, stale generations rejected by the control plane |
| Inbound dead letter | Inbound dead letter | Snapshot of messages that cannot be handed to the execution plane (`SCHEMA_INVALID`, `CAPACITY_REJECTED`, `CONTROL_UNKNOWN_TASK`, etc.); inspectable and replayable |
| Task-level pause / resume | Task pause / resume | `pause` / `resume` carrying `task_id`: the task enters non-terminal `PAUSED`, saves/reuses a checkpoint and interrupts execution; resume returns it to `PENDING` and continues from the checkpoint |
| Instance-level pause / resume | Instance pause / resume | `pause` / `resume` without `task_id`: affects only local polling and admission, never a single task |
| Runtime heartbeat | Runtime heartbeat | Periodic report from `RegistryReporter`, combined with registration TTL so the control plane can judge instance availability |
| Execution report | Execution report | `ExecutionReporter` sends lease renewals, `execution.checkpoint.persisted` and `execution.inventory.reported` |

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
- Metric fields: [Monitoring and health checks](../reliability/monitoring.md)
- Benchmark methodology: [Benchmarks](./benchmarks.md)
- 2.0 execution plane integration: [2.0 upgrade guide](../flow/upgrade-guide.md), [NeoFlow execution plane integration](../flow/neoflow-integration.md), [Delivery semantics and the three-port model](../flow/delivery-semantics.md), [Execution plane configuration](../flow/configuration.md) and [Ports and error codes](../flow/ports-and-errors.md)

:::note

**Doc version:** this page covers the NeoTask 2.x documentation line ({{v2.basedOn}} baseline + {{v2.version}} execution plane integration, {{v2.releasedAt}}); see the [v1.x glossary](/en/docs/v1.0/glossary/) for 1.14 terms. Terms follow the public 1.x API unless marked 2.0; planned concepts are marked as such in the [roadmap](../roadmap.md).

:::
