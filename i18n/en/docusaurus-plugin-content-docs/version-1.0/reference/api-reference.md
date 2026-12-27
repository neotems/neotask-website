---
title: "API reference"
description: "Public TaskPool and TaskScheduler methods, 1.12–1.14 wait/stream/budget/failure-class/Blackboard/Session/Evals/Checkpoint rollback/Analytics APIs, parameter defaults, and return semantics."
slug: /api-reference
sidebar_label: "API reference"
sidebar_position: 1
---

The public entry points are `TaskPool` and `TaskScheduler`. Unless noted otherwise, every synchronous method has an `_async` counterpart with the same parameters and return value. This documentation is based on {{v1.version}}; version markers in the tables indicate the release in which a capability became available.

```python
from neotask import TaskPool, TaskScheduler, TaskPoolConfig, SchedulerConfig, TaskQuery
```

## Use cases

- Look up public methods, default arguments and return semantics of `TaskPool` and `TaskScheduler`.
- Use as a quick reference for the 1.11 dependency, retry policy, task explanation and priority update APIs, the 1.12–1.13 wait, streaming, budget and failure-class APIs, and the 1.14 Blackboard / Session / Evals / Analytics / checkpoint rollback APIs.
- Match exceptions and error codes in the tables to diagnose failed calls.
- Confirm exported symbols and import paths before writing host or operations scripts.

## TaskPool

```python
TaskPool(executor=None, config=None, checkpoint_repo=None, *, blackboard_store=None)
```

`executor` can be a plain function, a coroutine function or a `TaskExecutor` instance; when it is `None`, a default executor that returns a fixed result is used. Since 1.14, `blackboard_store` injects a custom `BlackboardStore`; when omitted, a Memory / SQLite / Redis backend is created from the storage type. `TaskScheduler` accepts the same `checkpoint_repo` and `blackboard_store` keyword arguments.

### Lifecycle and submission

| Method | Description |
| --- | --- |
| `start()` | Explicit start; the first submission also starts it automatically |
| `shutdown(graceful=True, timeout=30)` | Stop accepting new tasks, wait for the queue to drain and then shut down |
| `submit(data, task_id=None, priority=NORMAL, delay=0, ttl=3600, parent_task_id=None, resume_from_checkpoint=False, group=None, ...)` | Submit a task and return its ID; `resume_from_checkpoint` requires an explicit `task_id`; `group` (1.5) participates in group rate limiting; 1.7 adds structured fields, retry overrides and idempotency parameters, see [Submission parameters (1.7)](#submit-params) below |
| `submit_many(tasks, priority=NORMAL, ttl=3600, group=None, *, session_id=None)` | 1.1 batch submission; creation and enqueueing each use a single batch write; returns a list of IDs; 1.14 adds batch `session_id` |
| `submit_batch(tasks, priority=NORMAL, ttl=3600, partial_on_error=False, group=None, *, session_id=None)` | All-or-nothing batch submission; `partial_on_error=True` returns a `BatchSubmitResult`; entries may pass `session_id` to override the batch default |
| `create_pending_task(data, task_id=None, priority=NORMAL, ttl=3600, resume_from_checkpoint=False, group=None)` | Create the record only; do not enqueue it |
| `enqueue_task(task_id)` | Enqueue a `pending` task; returns `False` for states other than `pending` |

`submit_many` and `submit_batch` differ in error semantics: the former submits one task at a time and stops at the first failure; the latter rolls back the whole batch by default. In batch scenarios prefer these two over calling `submit()` in a loop.

### Submission parameters (1.7) {#submit-params}

`submit()` / `submit_async()` accept the following optional parameters after the existing ones, and the same-named submission entries on `TaskScheduler` apply the same validation:

| Parameter | Description |
| --- | --- |
| `task_type` | Business task type, used for equality queries and counting |
| `batch_id` | Batch identifier, used to retrieve and purge by batch |
| `tags` | Set of string tags; queries require all of them to be present |
| `metadata` | Arbitrary JSON object; only keys registered in `metadata_index_keys` can be queried |
| `max_retries` | Overrides the global `max_retries`; `None` inherits |
| `retry_delay` | Overrides the global `retry_delay`; `None` inherits |
| `idempotency_key` | Business idempotency key (1–255 characters); the same key with the same parameters returns the original `task_id`, a different payload raises `IdempotencyConflictError` |
| `idempotency_ttl` | Seconds the idempotency record is kept; defaults to `TaskPoolConfig.idempotency_ttl` (86400) |
| `executor_options` | 1.8 per-task pass-through options, opaque JSON (≤ 64 KiB), persisted with the task and passed to custom executors |
| `max_cost` | 1.13 cost cap (non-negative finite amount); strictly exceeding ends as non-retryable `BUDGET_EXCEEDED` |
| `max_tokens` | 1.13 token cap (non-negative integer, accumulating `tokens_in + tokens_out`); strictly exceeding ends as non-retryable `BUDGET_EXCEEDED` |
| `session_id` | 1.14 optional session dimension (≤ 128 characters, `None` normalizes to `""`); returned in task JSON / result views and used for session queries, cost and evaluation summaries; omitting it keeps the idempotency digest unchanged |

Timeouts keep using the per-task `ttl`; 1.7 adds no separate timeout field. Idempotency records are decoupled from the task TTL, so after they expire the same key can be submitted again as a new request; since 1.14 a non-empty `session_id` participates in the idempotency digest.

### Dependencies and execution policy (1.11)

| Method / parameter | Description |
| --- | --- |
| `submit(..., depends_on=parent_id)` | Run the child after the parent succeeds; equivalent to `parent_task_id + parent_trigger="success"` |
| `submit(..., parent_trigger="none" \| "success")` | `none` by default (link only); `success` creates an execution dependency |
| `submit(..., retry_policy=RetryPolicy(...))` | Per-task backoff policy; conflicting explicit `max_retries` / `retry_delay` raises `InvalidTaskFieldError` |
| `submit_chain(steps, parent_task_id=None, inject_parent_result=False, idempotency_key=None)` | Submit an ordered dependency chain; optional injection into `data["__parent_result__"]`, idempotency applies to the first step only |
| `explain_task(task_id)` / `explain_task_async(task_id)` | Read-only explanation schema v1; returns `None` if the task does not exist |
| `update_priority(task_id, priority)` / `update_priority_async(...)` | `pending` tasks and user priorities `0–3` only; invalid values raise `InvalidPriorityError` |

Every `submit_chain` step accepts `data`, `priority`, `ttl`, `max_retries`, `retry_delay`, `retry_policy`, `tags`, `metadata`, `executor_options`, `max_cost`, `max_tokens` and `session_id` (1.14, inheriting the chain-level value when omitted). For dependency, chain and blocking error codes see [Task dependencies and chains](../concepts/task-dependencies.md); for backoff formulas see [RetryPolicy](../concepts/retry-policy.md); for explanation fields see [Task explanation](./task-explanation.md).

### Waiting and queries

| Method | Description |
| --- | --- |
| `wait_for_result(task_id, timeout=300)` | Wait for and return the result; raises on failure, cancellation or timeout |
| `wait_all(task_ids, timeout=None)` | Since 1.7 waits for every task and returns a list of result views in input order; missing or unfinished positions are `None`, a single failure does not raise, and exceeding the shared deadline raises `WaitAllTimeoutError`; since 1.12 the local path uses completion notifications while Redis keeps a 0.05s cross-process poll fallback |
| `wait_any(task_ids, timeout=None)` / `wait_any_async(...)` | 1.12 waits for any task and returns the result view of the first terminal task; failures / cancellations also return a view, missing IDs are ignored, empty or all-missing input returns `None`; exceeding the shared deadline raises `WaitAnyTimeoutError` without cancelling tasks |
| `iter_results_async(task_ids, timeout=None)` | 1.13 async generator yielding result views in completion order; already-terminal tasks are yielded first in input order, failures / cancellations are yielded too; exceeding the shared deadline raises `WaitStreamTimeoutError` without cancelling tasks; close the stream on early exit |
| `as_completed(task_ids, timeout=None)` | 1.13 sync iterator with the same semantics as `iter_results_async()`; provided by `TaskPool` and `TaskScheduler`, raises `RuntimeError` when called on the `TaskPool` event loop thread; close or use `with` on early exit |
| `get_status(task_id)` | Status string, or `None` |
| `get_result(task_id)` | Result summary dictionary, or `None` |
| `get_task(task_id)` | Full task dictionary, or `None` |
| `task_exists(task_id)` | Whether the task exists |
| `list_tasks(status=None, limit=100, offset=0, *, session_id=None)` | List tasks by status with pagination; `status` accepts a `TaskStatus` or a lowercase status name, and passing `"waiting"` queries tasks in the waiting state; since 1.14 a non-empty `session_id` narrows results to that session |

### Structured queries and idempotency records (1.7)

`TaskQuery` provides a limited AND combination of conditions over `task_type`, `batch_id`, `session_id` (1.14), `tags`, `status`, `task_group` and `metadata`; a single query returns at most 1000 rows, and ordering reuses the stable order contract from 1.4.

| Method | Description |
| --- | --- |
| `query_tasks(query, limit=100, offset=0)` | Paged query by condition; returns a list of task dictionaries |
| `count_tasks(query)` | Total number of matches, ignoring pagination |
| `purge_tasks(query, max_tasks=1000)` | Deletes terminal tasks only; returns `{matched, deleted, skipped_non_terminal}` |
| `get_idempotency_record(idempotency_key)` | Reads an idempotency record; returns `None` if it does not exist |
| `purge_idempotency_records(before=None)` | Removes idempotency records; `before` is a Unix timestamp, and when omitted only expired records are removed |

`metadata` queries only accept keys registered in `metadata_index_keys`; an unregistered key raises `UnsupportedQueryError` instead of degrading to a full table scan.

```python
from neotask import TaskQuery

query = TaskQuery(task_type="etl", batch_id="b-2026-12", tags=["sync"])
tasks = pool.query_tasks(query, limit=50)
total = pool.count_tasks(query)
result = pool.purge_tasks(TaskQuery(batch_id="b-2026-11"))
print(result)  # {'matched': 120, 'deleted': 120, 'skipped_non_terminal': 0}
```

### Task management

| Method | Description |
| --- | --- |
| `cancel(task_id)` | Remove the queue entry and set the task to `cancelled`; valid for `pending` / `running` / `waiting` only |
| `retry(task_id, delay=0)` | Reset a terminal task and enqueue it again |
| `delete(task_id)` | Delete the task record |
| `cleanup_terminal_tasks()` / `cleanup_terminal_tasks_async()` | Clean up terminal tasks past their retention period immediately; returns the number deleted |
| `purge_completed(before=None, statuses=("success", "failed", "cancelled"))` | 1.10 purge terminal tasks in bulk by completion time; returns the number deleted; `before=None` uses the retention policy, non-terminal tasks are unaffected |
| `cleanup_expired_waiting()` | 1.3 process timed-out waiting tasks immediately; returns the number moved to `failed` |
| `pause()` / `resume()` | Pause / resume dequeueing; submissions are still accepted |
| `clear_queue()` | Clear the queue; existing task records are not modified |

### Checkpoint resume (1.1)

| Method | Description |
| --- | --- |
| `save_checkpoint(task_id, state)` | Save a full state snapshot and return the new version number; returns `0` if the task does not exist or checkpointing is disabled |
| `load_checkpoint(task_id, version=None)` | 1.14 `version=None` reads the latest, a positive integer reads that version; returns `None` if missing, not found or disabled |
| `list_checkpoints(task_id)` | 1.14 returns ascending summaries `[{"version": n, "created_at": ...}]` |
| `rollback_checkpoint(task_id, version=None, reason=None, delay=0)` | 1.14 rolls a terminal task back to the given checkpoint version (`None` = latest), truncates newer versions, injects state and records `{version, reason}` in `data["__checkpoint_rollback__"]` before re-enqueueing; returns `False` for missing target / invalid version / non-terminal / disabled checkpoints; `reason` is at most 1024 characters, invalid values raise `InvalidTaskFieldError` |

Inside executors use the module-level functions: `await save_checkpoint(state)` / `await load_checkpoint(version=None)` for async tasks, and `save_checkpoint_sync()` / `load_checkpoint_sync(timeout=5.0, version=None)` for threaded tasks; with a process executor, the parent process calls the methods above. Rollback re-runs emit `task.retry` with `checkpoint_version` / `rollback_reason`. See [Checkpoint resume](../reliability/checkpoint.md#checkpoint-history-rollback).

### Cost, failure and relations (1.1)

| Method | Description |
| --- | --- |
| `get_children(task_id)` | Return child task IDs for a `parent_task_id`, ascending by creation time |
| `get_parent(task_id)` | Return the parent task ID, or `None` when there is none |
| `report_failure(task_id, reason, detail="")` | Terminate a task from outside when a business rule fails; applies to `running` tasks only and does not enter automatic retry; since 1.13 no `retryable` parameter (the parent process cannot guarantee executor state or lock semantics) |
| `report_cost(task_id, tokens_in=0, tokens_out=0, api_calls=0, estimated_cost=None, currency=None)` | Accumulate task cost; terminal tasks can also be updated |
| `get_cost_summary(task_ids=None, *, session_id=None)` | Aggregate cost and return task count, tokens, API calls, amount and currency; `task_ids=None` means all tasks; since 1.14 `session_id` narrows to that session (intersection when both are given) |

Inside executors use `report_failure(reason, detail="", *, retryable=False)` and `report_cost(...)`; both are synchronous functions. See [Failure recovery](../reliability/failure-recovery.md) and [Cost and duration](../reliability/cost-tracking.md).

### Budget guard and failure classes (1.13)

| Method / function | Description |
| --- | --- |
| `submit(..., max_cost=..., max_tokens=...)` | Per-task cost / token caps; also supported by `submit_many` / `submit_batch` (batch defaults with entry overrides) / `submit_chain` (first step and each step) / `create_pending_task` and the matching `TaskScheduler` entry points; invalid values raise `InvalidTaskFieldError` |
| `remaining_budget()` | Module-level function returning a read-only budget snapshot inside handlers (`max_cost` / `max_tokens` / `estimated_cost` / `tokens_in` / `tokens_out` / `tokens_used` / `remaining_cost` / `remaining_tokens` / `cost_exceeded` / `tokens_exceeded` / `exceeded`); returns `None` without a cap, outside context or in the process executor |
| `NonRetryableError` | Raised inside handlers to fail directly as `FAILED` (`error_info.code="NON_RETRYABLE_ERROR"`, `retryable=false`) with zero retries and zero dead letters, leaving `retry_count` unchanged; exported from top-level `neotask` |
| `report_failure(reason, detail="", *, retryable=False)` | Registers a business failure inside handlers; default `retryable=False` fails directly, while `retryable=True` keeps `BUSINESS_FAILURE` and enters the existing retry / backoff and dead-letter path, clearing `failure_reason` on retry success |

Budget violations end as `FAILED` + `error_info.code="BUDGET_EXCEEDED"`, `failure_reason="budget_exceeded"`, `retryable=false`, keeping accumulated cost and skipping retries and dead letters; appending cost to a terminal task does not rewrite state or error. `explain_task()` adds an optional `budget` section only when a cap is configured (`schema_version` stays 1). For full semantics see [Budget guard](../concepts/budget-guard.md) and [RetryPolicy](../concepts/retry-policy.md).

### Human-in-the-loop (1.3)

| Method / function | Description |
| --- | --- |
| `signal(task_id, payload=None)` | Wake a `waiting` task: write the payload, move it to `pending`, enqueue it again and publish `task.signal_received`; returns `False` if the task is not `waiting` or has already been woken |
| `wait_for_signal(signal, timeout=None)` | Module-level async function that suspends the task inside the executor; returns the payload passed to `signal()` |
| `wait_for_signal_sync(signal, timeout=None)` | Synchronous version for thread executors; raises when called on the event loop thread |
| `cleanup_expired_waiting()` | Scan immediately and mark timed-out waiting tasks as `failed`; returns the count |

Like `report_failure`, `wait_for_signal` is a module-level function imported directly from `neotask`, not a `TaskPool` method. The timeout defaults to `waiting_timeout`, and the `timeout` argument takes precedence; after being woken the executor reruns the task from the start, so side effects must be idempotent. See [Human-in-the-loop](../concepts/human-in-the-loop.md).

### Blackboard shared context (1.1; three backends since 1.14)

| Method | Description |
| --- | --- |
| `context_set(key, value, ttl=None, *, scope=None)` | Write or overwrite shared context; `ttl` is in seconds and `None` means no expiry; `scope` is `None` or a non-empty string; sync returns `None` |
| `context_get(key, *, scope=None)` | Read a value; returns `None` if it is missing or expired |
| `context_delete(key, *, scope=None)` | Delete a key; returns `True` when matched, otherwise `False` |
| `context_set_async` / `context_get_async` / `context_delete_async` | Async variants; always use these inside handlers |

Since 1.14 Memory / SQLite / Redis backends are all available: Memory supports any deepcopy-able value and sync calls in handlers; SQLite / Redis require JSON-serializable values and their sync APIs cannot run on the pool loop thread. Empty `key` / `scope` raise `ValueError`; the global cap is `blackboard_max_entries` (LRU across scopes). Custom `BlackboardStore` injection is supported; the Redis backend needs `neotask[memory-redis]`. See [Shared context (Blackboard)](../concepts/blackboard.md).

### Evaluation reporting and summary (1.14)

| Method | Description |
| --- | --- |
| `report_evaluation(task_id, score, labels=None, evaluator="")` | Store the latest evaluation `{score, labels, evaluator}`; returns `True` on success, `False` when the task is missing; `score` must be a finite number (rejects `bool` / `NaN` / `Inf`), `labels` ≤ 16 labels each ≤ 64 chars, trimmed and deduped keeping first order, `evaluator` ≤ 128 chars; terminal tasks accepted; invalid values raise `InvalidTaskFieldError` without writing; `_async` variant available |
| `get_evaluation_summary(task_ids=None, *, session_id=None)` | Aggregate evaluations: `{task_count, evaluated_count, average_score, min_score, max_score, label_counts, evaluator_counts}`; scores are `None` when there are no evaluations; supports `task_ids` and `session_id` intersection; `_async` variant available |

Evaluation writes never change task state, retries, dead letters or budgets; success emits `task.evaluation_reported`, and task JSON, result views and `explain_task()` expose the latest `evaluation`. See [Evaluation reporting (Evals)](../concepts/evaluations.md).

### Statistics and health

| Method | Description |
| --- | --- |
| `get_stats()` | Queue, task counters, metrics, reclamation and prefetch summary |
| `get_metrics()` | 1.2 lightweight monitoring snapshot: counters, queue depth by priority, age of the oldest pending task, retry queue, storage health and checkpoint count, without loading task entities; includes an `event_store` section when persistent events are enabled (1.6) |
| `on_metrics(handler, interval=60)` | 1.2 periodic push of `get_metrics()` snapshots; returns an unsubscribe function |
| `get_worker_stats()` | Busy state and counters for each worker |
| `get_health_status()` | Storage, queue and system health checks; cached for 5 seconds |
| `snapshot()` / `snapshot_async()` | 1.10 read-only display snapshot (`schema_version: 1`): counters, queue depth by priority, worker utilization and storage health, without loading task entities |
| `get_diagnostics(recent_error_limit=10)` / `get_diagnostics_async(...)` | 1.9 redacted diagnostics bundle: version, config allowlist, metrics, health and recent failure summaries; excludes business `data` |
| `get_queue_size()` | Total of the priority queue and the delayed queue |

`get_metrics()` reads counters and aggregate queries only and suits probes and high-frequency reporting; when you need full task detail, use `get_stats()` or `get_task()` instead. See [Monitoring and health checks](../reliability/monitoring.md).

### Locks and nodes

| Method | Description |
| --- | --- |
| `acquire_lock(task_id, ttl=30)` | Acquire the `task:{task_id}` lock |
| `release_lock(task_id)` | Release a lock held by this instance |
| `get_active_nodes()` | List of active nodes in Redis mode |
| `is_leader()` | Always returns `False` |

### Events

| Method / attribute | Description |
| --- | --- |
| `event_bus` | Read-only property returning the internal `EventBus`; call `get_stats()` to inspect the queue and drop counters |
| `on_created(handler)` | `task.created` |
| `on_started(handler)` | `task.started` |
| `on_completed(handler)` | `task.completed` |
| `on_failed(handler)` | `task.failed` |
| `on_cancelled(handler)` | `task.cancelled` |
| `on_progress(handler)` | `task.progress` |
| `on_reclaimed(handler)` | `task.reclaimed` |
| `event_bus.subscribe("task.checkpointed", handler)` | `task.checkpointed` (1.1); `data` is `{"version": n}` |
| `event_bus.subscribe("task.cost_reported", handler)` | `task.cost_reported` (1.1); `data` holds the details of this report; since 1.14 it persists in the same transaction as cost writes (when `event_store` is enabled) |
| `event_bus.subscribe("task.evaluation_reported", handler)` | `task.evaluation_reported` (1.14); `data` is `{score, labels, evaluator}`; EventBus-only |

`task.checkpointed` / `task.cost_reported` (1.1) and `task.evaluation_reported` (1.14) have no `on_*` convenience methods; subscribe through `event_bus.subscribe()` only.

### Persistent events (1.6)

The methods below are available when `event_store.enabled=True`; when it is not enabled they raise `UnsupportedFeatureError`. Query methods return `EventRecord` (`event_id`, `sequence`, `event_type`, `task_id`, `timestamp`, `node_id`, `schema_version`, `data`) or a list of them.

| Method | Description |
| --- | --- |
| `list_task_events(task_id, after_sequence=0, limit=100, event_types=None)` | Query by task, ascending by `sequence` |
| `list_events(after_sequence=0, limit=100, event_types=None)` | Query across tasks, for replay |
| `get_event(event_id)` | Read a single event by ID; returns `None` if it does not exist |
| `latest_event_sequence()` | The largest sequence number assigned so far |
| `purge_task_events(task_id)` | Delete all events of a task; returns the count |
| `register_event_consumer(name, handler, start_from="latest")` | Register a consumer; `start_from` is `latest` / `earliest`, and an existing offset takes precedence |
| `unregister_event_consumer(name)` | Unregister and keep the offset |
| `reset_event_consumer(name, sequence)` | Move the offset backward / forward; raises `ValueError` when it passes the latest sequence |
| `list_dead_letters(consumer=None, limit=100, offset=0)` | Query event dead letters, ascending by creation time |
| `replay_dead_letter(event_id, consumer=None)` | Put a dead letter back on the delivery queue; returns whether it was found |
| `purge_dead_letters(consumer=None)` | Delete dead letters; returns the count |

Delivery semantics are at-least-once per consumer and ordered by `sequence` within a single consumer; when `after_sequence` falls into a purged range, `EventCursorExpiredError` is raised. For configuration fields and the crash matrix see [Reliable persistent events](../reliability/event-store.md).

## TaskScheduler

```python
TaskScheduler(executor=None, config=None)
```

It creates a `TaskPool` internally and adds delayed, periodic and Cron scheduling. Apart from sync-only items such as `get_periodic_*`, the methods below also have `_async` versions.

### Delayed tasks

| Method | Description |
| --- | --- |
| `submit_delayed(data, delay_seconds, task_id=None, priority=NORMAL, ttl=3600)` | Run once after a delay |
| `submit_at(data, execute_at, task_id=None, priority=NORMAL, ttl=3600)` | Run once at a specified time |

### Periodic tasks

| Method | Description |
| --- | --- |
| `submit_interval(data, interval_seconds, task_id=None, priority=NORMAL, run_immediately=True, max_runs=None, name="", missed_policy=None)` | Run at a fixed interval |
| `submit_cron(data, cron_expr, task_id=None, priority=NORMAL, max_runs=None, name="", missed_policy=None)` | Run according to a Cron expression |
| `get_periodic_tasks()` | List periodic tasks |
| `get_periodic_task(task_id)` | Query a single periodic task |
| `pause_periodic(task_id)` | Pause a periodic task |
| `resume_periodic(task_id)` | Resume a periodic task |
| `cancel_periodic(task_id)` | Delete a periodic task |

### Methods delegated to TaskPool

| Method | Description |
| --- | --- |
| `submit(...)` / `submit_async(...)` | Same as TaskPool; 1.7 structured fields, 1.11 dependency / retry parameters, 1.13 `max_cost` / `max_tokens` and 1.14 `session_id` are available as well |
| `submit_chain(...)` / `explain_task(...)` / `update_priority(...)` | Same as TaskPool (1.11); `submit_chain` supports `max_cost` / `max_tokens` since 1.13 and `session_id` since 1.14 |
| `submit_delayed(...)` / `submit_at(...)` | Since 1.13 support `max_cost` / `max_tokens`; 1.14 adds `session_id` |
| `snapshot(...)` / `purge_completed(...)` | Same as TaskPool (1.10) |
| `submit_many(...)` | Same as TaskPool; since 1.13 supports `max_cost` / `max_tokens` and since 1.14 `session_id`; the batch entry point does not accept the 1.7 per-task fields or idempotency key, so call `submit()` per task when needed |
| `wait_for_result(...)` | Same as TaskPool |
| `wait_all(...)` / `wait_any(...)` | Same as TaskPool (1.7 / 1.12); since 1.12 forwards the completion-notification fast path |
| `iter_results_async(...)` / `as_completed(...)` | Same as TaskPool (1.13) |
| `get_status` / `get_result` / `get_task` / `task_exists` / `list_tasks` | Same as TaskPool; `list_tasks` supports `session_id` filtering since 1.14 |
| `cancel` / `delete` / `retry` | Tries the periodic task first, then operates on regular tasks |
| `signal` / `cleanup_expired_waiting` | Same as TaskPool (1.3) |
| `list_task_events` / `list_events` / `get_event` / `latest_event_sequence` / `purge_task_events` | Same as TaskPool (1.6) |
| `register_event_consumer` / `unregister_event_consumer` / `reset_event_consumer` | Same as TaskPool (1.6) |
| `get_stats` / `get_metrics` / `on_metrics` / `get_queue_size` / `get_health_status` | Includes periodic and timing-wheel statistics |
| `event_bus` | Returns the EventBus of the internal TaskPool |
| `pause` / `resume` / `clear_queue` | Same as TaskPool |
| `get_children` / `get_parent` | Same as TaskPool |
| `report_failure` / `report_cost` / `get_cost_summary` | Same as TaskPool; `get_cost_summary` supports `session_id` since 1.14 |
| `report_evaluation` / `get_evaluation_summary` | Same as TaskPool (1.14) |
| `save_checkpoint` / `load_checkpoint` / `list_checkpoints` / `rollback_checkpoint` | Same as TaskPool (1.1 / 1.14) |
| `context_set` / `context_get` / `context_delete` | Same as TaskPool (since 1.14 on Memory / SQLite / Redis with `scope` / `ttl` / `_async`) |
| `on_created` and the other 5 callbacks | Same as TaskPool; no `on_reclaimed` |

Event dead letter management (`list_dead_letters` / `replay_dead_letter` / `purge_dead_letters`) is not delegated on `TaskScheduler`; use the `TaskPool` instance when you need it. Structured queries (`query_tasks` / `count_tasks` / `purge_tasks`) and the idempotency record APIs (`get_idempotency_record` / `purge_idempotency_records`) are also available on `TaskPool` only.

## Return value semantics

| Method | Success | Failure / not found |
| --- | --- | --- |
| `submit*` | Task ID string | Raises `QueueFullError` when the queue is full; raises `TaskAlreadyExistsError` on a duplicate ID; raises `IdempotencyConflictError` on an idempotency conflict; raises `ParentTaskNotFoundError` / `ParentTaskNotSuccessError` when a dependency parent is missing or not successful |
| `submit_chain` | List of task_ids in the chain | Raises `InvalidTaskFieldError` on an invalid step; dependency parent errors as above |
| `explain_task` | Schema v1 dictionary | `None` when the task does not exist |
| `update_priority` | `True` | `False` (missing or not `pending`); invalid priority raises `InvalidPriorityError` |
| `purge_completed` | Number deleted | Raises `InvalidTaskFieldError` on invalid arguments; only terminal tasks are processed |
| `snapshot` | Read-only display dictionary | Field semantics in [Display snapshot](./snapshot.md) |
| `wait_for_result` | Executor return value | Raises an exception; `TimeoutError` on timeout |
| `wait_all` | List of result views in input order | Raises `WaitAllTimeoutError` when the shared deadline passes; missing items are `None` |
| `wait_any` | Result view of the first terminal task | Empty or all-missing input returns `None`; shared deadline raises `WaitAnyTimeoutError` |
| `iter_results_async` / `as_completed` | Result view async generator / sync iterator | Shared deadline raises `WaitStreamTimeoutError`; the sync version raises `RuntimeError` on the event loop thread |
| `remaining_budget` | Read-only budget snapshot dictionary | `None` without a cap, outside context or in the process executor |
| `NonRetryableError` | — | Raised inside handlers to fail directly (`NON_RETRYABLE_ERROR`) with zero retries and zero dead letters |
| `query_tasks` | List of task dictionaries | Raises `UnsupportedQueryError` when a `metadata` key has no registered index |
| `count_tasks` | Number of matches | Raises `UnsupportedQueryError` when a `metadata` key has no registered index |
| `purge_tasks` | `{matched, deleted, skipped_non_terminal}` | Only terminal tasks are deleted; non-terminal ones are counted as skipped |
| `get_idempotency_record` | Idempotency record dictionary | `None` |
| `purge_idempotency_records` | Number of records removed | `0` when nothing matches |
| `get_status` / `get_result` / `get_task` | Corresponding data | `None` |
| `cancel` / `retry` / `delete` | `True` | `False` |
| `save_checkpoint` | New version number | `0` (task missing or checkpointing disabled) |
| `load_checkpoint` / `list_checkpoints` | State dictionary / summary list | `None` / empty list |
| `rollback_checkpoint` | `True` | `False` (missing task, non-terminal, missing/invalid target version or disabled checkpoints); invalid `reason` raises `InvalidTaskFieldError` |
| `report_evaluation` | `True` | `False` (task missing); invalid fields raise `InvalidTaskFieldError` |
| `get_evaluation_summary` | Aggregate dictionary (`task_count` / `evaluated_count` / score stats / label and evaluator counts) | Scores `None` and counts empty when there are no evaluations |
| `context_set` / `context_get` / `context_delete` | `None` / value or `None` / `True` | Empty key or scope raises `ValueError`; sync external-backend APIs raise `RuntimeError` on the pool loop thread |
| `report_failure` / `report_cost` | `True` | `False` (state mismatch or task missing) |
| `get_children` / `get_parent` | ID list / parent ID | Empty list / `None` |
| `get_cost_summary` | Aggregate dictionary | Zero-value dictionary (unknown IDs are ignored) |
| `signal` | `True` | `False` (not `waiting`, already woken, or rolled back after a failed enqueue) |
| `list_events` / `list_task_events` | List of `EventRecord` | Raises `EventCursorExpiredError` when the cursor has expired |
| `replay_dead_letter` | `True` | `False` (not found) |

## Exceptions

| Exception | Trigger |
| --- | --- |
| `TaskSchedulerError` | Base class for all exceptions |
| `TaskNotFoundError` | Waiting for a task that does not exist |
| `TaskAlreadyExistsError` | Submitting with an existing `task_id`, including tasks already in a terminal state |
| `QueueFullError` | The queue reached `queue_max_size` |
| `BatchSubmitError` | A batch submission contains a failing item and was rolled back; read `index` and `cause` to locate it |
| `TimeoutError` | `wait_for_result` timed out |
| `WaitAllTimeoutError` | 1.7, `wait_all` exceeded the shared deadline; carries the partial `results` and `timed_out` |
| `WaitAnyTimeoutError` | 1.12, `wait_any` exceeded the shared deadline; carries `timed_out` and `timeout` without cancelling tasks |
| `WaitStreamTimeoutError` | 1.13, streaming result views exceeded the shared deadline; carries `completed`, `timed_out` and `timeout` without cancelling tasks |
| `NonRetryableError` | 1.13 non-retryable exception raised inside handlers; fails directly (`NON_RETRYABLE_ERROR`) without retries or dead letters |
| `InvalidTaskFieldError` | 1.7, a structured field or the idempotency key is invalid; inherits from `ValueError` |
| `IdempotencyConflictError` | 1.7, the same `idempotency_key` was used with different submission parameters; carries `idempotency_key` |
| `UnsupportedQueryError` | 1.7, a `metadata` query used a key that is not registered in `metadata_index_keys` |
| `UnsupportedFeatureError` | The current configuration does not support the capability, for example persistent events not being enabled; since 1.14 Blackboard supports Memory / SQLite / Redis (custom injected components aside) |
| `ParentTaskNotFoundError` | 1.11 dependency parent does not exist |
| `ParentTaskNotSuccessError` | 1.11 dependency parent has already failed or been cancelled |
| `InvalidPriorityError` | 1.11 `update_priority` received a priority outside `0–3` |
| `UnknownGroupError` | 1.5, a group that was not declared was submitted while `strict_groups=True`; inherits from `ValueError` |
| `EventStoreFullError` | The total event count, a single task or the dead letter capacity exceeded its limit; `reason` is `total` / `task` / `dead_letter` |
| `EventCursorExpiredError` | The event cursor is earlier than the prune watermark; carries `cursor`, `oldest_sequence`, `last_pruned_sequence` |
| `TaskError` | Defined but unused in the current version |

## CLI and lightweight benchmarks

Since 1.0.8 the installed package provides a `neotask` entry point, equivalent to `python -m neotask`:

```bash
neotask --version
neotask --help
neotask --benchmark --tasks 2000 --concurrency 10 --json
```

| Option | Description |
| --- | --- |
| `--executor MODULE:FUNC` | Executor; also accepts a file path form such as `./bench.py:func` |
| `--tasks` / `--concurrency` | Task count and worker concurrency, 200 / 10 by default |
| `--warmup` / `--timeout` | Number of warmup tasks and the wait timeout |
| `--payload` | JSON task data template, `{"index": i}` by default |
| `--no-prefetch` | Disable worker prefetch |
| `--json` | Emit JSON for CI or scripts to consume |

From code, call `run_benchmark()` / `run_benchmark_async()`, which return a `BenchmarkResult`; benchmarks disable health checks, metrics and reporters by default.

### Event inspection (1.6)

`neotask events` reads the SQLite / Redis event store directly without starting a task pool, which suits troubleshooting and auditing:

```bash
neotask events --storage sqlite --sqlite-path /var/lib/neotask.db --limit 20
neotask events --storage redis --redis-url redis://127.0.0.1:6379/0 \
  --task-id ORDER-1001 --event-type task.completed --json
```

| Option | Description |
| --- | --- |
| `--storage sqlite\|redis` | Event store backend, `sqlite` by default |
| `--sqlite-path` | SQLite database path; required when `--storage sqlite` |
| `--redis-url` | Redis connection URL; required when `--storage redis` |
| `--task-id` | Only show events of a single task |
| `--after` | Only return events with `sequence > N`, for incremental reads |
| `--event-type` | Filter by type; can be passed multiple times |
| `--limit` | Maximum number of records to return, 100 by default |
| `--json` | Emit JSON |

### Read-only quality report (1.14)

`neotask analytics` and `neotask.contrib.analytics.build_quality_report()` consume durable events read-only and aggregate success rate, retry rate and token cost by `task_type` / `session` / `group`; the event store must be enabled. See [Read-only quality report](../reliability/analytics.md) for full fields and window semantics.

```bash
neotask analytics --storage sqlite --sqlite-path tasks.db --min-samples 20
neotask analytics --storage sqlite --sqlite-path tasks.db --min-samples 20 --json
neotask analytics --storage redis --redis-url redis://127.0.0.1:6379/0 --after 100
```

| Option | Description |
| --- | --- |
| `--storage sqlite\|redis` | Event store backend, `sqlite` by default |
| `--sqlite-path` / `--redis-url` | Connection parameters for the selected backend; required |
| `--min-samples N` | Cold-start threshold (terminal task count), 20 by default; ≥ 1 |
| `--after N` | Only count events with `sequence > N`; default starts from the oldest retained event; ≥ 0 |
| `--json` | Emit the JSON report |

Exit codes: `0` success; `2` invalid arguments; `3` explicit cursor expired (`EventCursorExpiredError`); `1` other failures. Python entry point: `build_quality_report(repository, *, min_samples=20, after_sequence=None, batch_size=500)`.

## Other exports

`neotask` also exports executor, storage, queue, lock, monitoring and distributed components: `AsyncExecutor`, `ThreadExecutor`, `ProcessExecutor`, `MemoryTaskRepository`, `SQLiteTaskRepository`, `RedisTaskRepository`, `MemoryCheckpointRepository`, `SQLiteCheckpointRepository`, `RedisCheckpointRepository`, `PriorityQueue`, `DelayedQueue`, `MemoryLock`, `RedisLock`, `WatchDog`, `MetricsCollector`, `HealthChecker`, `NodeManager`, `Coordinator` and more.

The executor-scoped functions added in 1.1, `report_failure`, `report_cost`, `save_checkpoint`, `load_checkpoint`, and the synchronous variants `save_checkpoint_sync` and `load_checkpoint_sync`, are exported directly as well.

Exports added in 1.3–1.7: `wait_for_signal` / `wait_for_signal_sync`, `GroupLimit`, `EventStoreConfig`, `EventRecord`, `TaskQuery`, and the exceptions `UnknownGroupError`, `EventStoreFullError`, `EventCursorExpiredError`, `WaitAllTimeoutError`, `InvalidTaskFieldError`, `IdempotencyConflictError` and `UnsupportedQueryError`. 1.8 adds the executor extension interfaces `neotask.executor.TaskExecutor`, `get_registry` and `ExecutorNotFoundError` (a registered name is referenced through `config.executor_type`); 1.11 adds `RetryPolicy`, `ParentTaskNotFoundError`, `ParentTaskNotSuccessError` and `InvalidPriorityError`; 1.13 adds `remaining_budget`, `NonRetryableError`, `WaitAnyTimeoutError` and `WaitStreamTimeoutError`; 1.14 adds `BlackboardStore`, `MemoryBlackboardStore`, `SQLiteBlackboardStore`, `RedisBlackboardStore` and `EventType.EVALUATION_REPORTED`, while `build_quality_report` is exported from `neotask.contrib.analytics` (not top-level). The `WebUIServer` console is not a top-level export; import it from `neotask.web.server`. See `neotask.__all__` for the complete list.

## Notes and best practices

- Unless noted otherwise, every synchronous method has an `_async` counterpart; call the `_async` version inside an event loop to avoid blocking.
- Prefer `submit_many` / `submit_batch` over looping `submit()`: the former submits one by one and stops on first failure, while the latter rolls back the whole batch by default.
- `resume_from_checkpoint` requires an explicit `task_id`; `metadata` queries only allow keys listed in `metadata_index_keys`, and unregistered keys raise `UnsupportedQueryError`.
- `wait_all()` does not raise on an individual failure and returns `None` for missing tasks, raising `WaitAllTimeoutError` only past the shared deadline; `wait_for_result()` raises on failure, cancellation or timeout; `wait_any()` returns `None` for empty or all-missing input and raises `WaitAnyTimeoutError` on timeout without cancelling tasks.
- Streaming `iter_results_async()` / `as_completed()` must be closed on early exit to release completion listeners; sync `as_completed()` must not be called on the `TaskPool` event loop thread (inside a handler) or it raises `RuntimeError`.
- Budget evaluation is strictly greater than the cap (equal does not trigger); `remaining_budget()` returns `None` without a cap or in the process executor — use `pool.report_cost(task_id, ...)` there.
- `report_failure(reason, detail)` and `TaskPool.report_failure(task_id, ...)` differ in signature: in-handler `report_failure` supports `retryable=True` since 1.13, while the public `pool.report_failure` exposes no `retryable` parameter; `NonRetryableError` fails directly with zero retries and zero dead letters.
- 1.14 `context_set` / `context_get` / `context_delete` work on Memory / SQLite / Redis backends; for external backends use the `_async` variants inside handlers, because sync versions raise `RuntimeError` on the pool loop thread.
- 1.14 `rollback_checkpoint` accepts terminal tasks only and returns `False` for invalid `version` (non-positive integer / bool) or missing targets; a non-string `reason` or one over 1024 characters raises `InvalidTaskFieldError`.
- `report_evaluation` stores finite numeric scores only, does not interpret them and never affects scheduling / retries / budgets; `task.evaluation_reported` is EventBus-only and not part of the durable event set.
- `wait_for_signal` / `wait_for_signal_sync` are module-level functions rather than `TaskPool` methods.
- `get_health_status()` is cached for 5 seconds; `get_metrics()` only reads counters and aggregate queries — use `get_stats()` or `get_task()` when you need task details.
