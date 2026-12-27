---
title: "Roadmap"
description: "NeoTask 2.x version status: {{v2.version}} pre-release (NeoFlow execution plane integration), delivered 1.x capabilities, planned items, plus the maintenance policy and upgrade notes."
slug: /roadmap
sidebar_label: "Roadmap"
sidebar_position: 5
---

NeoTask is positioned as a lightweight, embeddable execution layer that can be orchestrated. Complex task orchestration is not this library's responsibility: DAGs, conditional branches, dynamic routing and plugin systems belong to the upper orchestration service **NeoFlow**, while NeoTask only executes individual tasks reliably and exposes lightweight monitoring metrics.

:::note

**Division of labor with NeoFlow:** NeoFlow is the DAG orchestration service above NeoTask, responsible for workflow decomposition, task dispatch, event listening and state progression; NeoTask handles queueing, execution, retries, persistence and reclamation. The two layers cooperate through public APIs and lifecycle events and can be deployed and evolved independently.

:::

## Status key

Every version and capability on this site is labeled with one of the states below, so planned items are never mistaken for delivered capabilities.

| Status | Meaning | How to use it |
| --- | --- | --- |
| Released | Published to PyPI; public APIs and documentation are available | Safe for production use; consult the docs for that version |
| Pre-release | Published to PyPI as a pre-release (RC) for validation and feedback | Validate in staging first; do not replace the production stable release directly |
| Planned | Scope is defined but implementation has not started | Use it to evaluate direction only; it is not a release commitment |
| Deferred or out of scope | Postponed, or explicitly owned by the upper service | Do not expect these capabilities on 1.x today |

**Current status:** the latest stable release is **{{v1.version}}** ({{v1.releasedAt}}), the license is **Apache-2.0**, and the minimum Python version is **3.10** (validated on 3.10–3.13). 1.8–1.14 are all released (1.14 belongs to the 1.x stable line); **{{v2.version}} pre-release is published on PyPI** ({{v2.releasedAt}}, including NeoFlow execution plane integration, HTTPS Webhook and multi-target outbound, task-level pause/resume and observability); the optional sandbox component is planned. This page is the roadmap for the 2.x documentation line; for 1.x stable guidance see the [v1.x docs](/en/docs/v1.0/).

## Version overview

| Version | Theme | Status |
| --- | --- | --- |
| 1.0.x | Base task pool, scheduled execution, distributed foundation, observability foundation | Released |
| 1.1.x | Local task capabilities completed (checkpoints, cost, parent/child tasks, Blackboard) | Released |
| 1.2.x | Lightweight monitoring and performance fixes | Released |
| 1.3.x | Human-in-the-loop (waiting state and signal wakeup) | Released |
| 1.4.x | Single-node console, task list semantics and monitoring export | Released |
| 1.5.x | Periodic task slot deduplication, group concurrency and rate limiting | Released |
| 1.6.0 | Reliable single-node events, durable Outbox and terminal replay | Released (2026-12-08) |
| 1.7.0 | Idempotent submission, structured task fields and queries, execution policy | Released (2026-12-09) |
| 1.7.1 | Distributed lock reliability hardening (renewal / loss / fencing) | Released (2026-12-11) |
| 1.8.0 | Execution extension points and throughput governance | Released (2026-12-13) |
| 1.9.0 | Production operations, scheduling enhancements and multi-process deployment | Released (2026-12-14) |
| 1.10.0 | Agent embedding, local operations and validation | Released (2026-12-16) |
| 1.11.0 | Single-parent task dependency and execution policy | Released (2026-12-17) |
| 1.12.0 | Production preset, wait enhancements and extension recipes | Released (2026-12-18) |
| 1.13.0 | Streaming results, budget guard, failure classes and agent practices | Released (2026-12-20) |
| 1.13.1 | Embedded Shared Contracts, 1.x compatibility boundary and documentation links | Released (2026-12-27) |
| 1.14.0 | 1.x local digital-employee base (1.x stable line only; not merged into 2.0.0rc1) | Released (2026-12-27, see v1.x docs) |
| 2.0.0 | NeoFlow execution-plane integration (four ports, delivery semantics, Webhook and multi-target outbound, execution coordination, observability) | {{v2.version}} pre-release ({{v2.releasedAt}}) |
| neotask-sandbox 1.0 / 1.1 | Sandbox resource core and pooled reuse as an optional companion component | Planned (started on demand) |

## Maintenance policy

- `releases/release_1.x` maintains only the **latest 1.x minor**; patch releases follow `always-bump-patch`.
- When a new minor (such as 1.8.0) ships, the maintenance line moves to it and the previous minor (such as 1.7.x) stops receiving patches.
- Hotfixes released from the maintenance line must be merged back into `main` / `dev`. 1.8–1.14 are all 1.x releases and do not get separate maintenance branches.

## Capability boundaries ({{v2.basedOn}} baseline + 2.0 additions)

> The core baseline of 2.0.0rc1 is {{v2.basedOn}}; the 1.14 Blackboard backends, Session, Evals, read-only Analytics, SQLite group commit and checkpoint rollback belong to the 1.x stable line and are not yet synced to 2.x — see the [v1.x docs](/en/docs/v1.0/).

| Capability | Status | Notes |
| --- | --- | --- |
| Immediate tasks, batch submission | Released | `TaskPool`; `submit_many()` / `submit_batch()` write in batches |
| Four priority levels | Released | Lower values run first |
| Delayed, fixed interval, Cron | Released | `TaskScheduler`; since 1.5 periodic runs are deduplicated by slot |
| Memory / SQLite / Redis | Released | Redis supports a queue shared across nodes |
| Automatic retry, timeout, progress | Released | 1.7 allows per-task overrides of `max_retries` / `retry_delay`; 1.10 adds progress substeps; 1.11 unifies backoff with `RetryPolicy`; timeouts use `task_timeout` |
| Custom executors (1.8) | Released | `TaskExecutor.execute_with_progress()`, the `neotask.executors` entry-point group and `ExecutorRegistry`; `executor_options` for construction and per-task pass-through (≤ 64 KiB) |
| System-internal priorities (1.9) | Released | Reserved band `-8..-1` for signal / timeout / recovery only; public entry points accept `0–3`, invalid values raise `InvalidPriorityError` |
| Operations tools (1.9) | Released | `diagnose`, `deadletters`, `backup/restore/migrate`, `storage compact`; redacted export via `get_diagnostics()` |
| Idempotent submission | Released (1.7) | `idempotency_key`: the same key with the same parameters returns the original `task_id`, a different payload raises `IdempotencyConflictError` |
| Structured task fields and queries | Released (1.7) | `task_type`, `batch_id`, `tags`, `metadata`; `query_tasks()` / `count_tasks()` / `purge_tasks()` |
| Structured errors | Released (1.7) | `error_info` carries `code`, `exception_type`, `retryable` and a truncated `traceback` |
| Parallel waiting with `wait_all` | Released (1.7) | Returns a list of result views in input order with a shared deadline; raises `WaitAllTimeoutError` on timeout |
| Lock reliability and fencing | Released (1.7.1) | Renewal failure classification, abort on lock loss, Redis fencing tokens and CAS on terminal writes |
| Checkpoint resume | Released (1.1) | `save_checkpoint()` / `load_checkpoint()`; both automatic and manual retries inject the latest checkpoint |
| Business failure reporting | Released (1.1) | `report_failure()` records `failure_reason` and skips automatic retry |
| Cost and duration collection | Released (1.1) | `report_cost()`, `get_cost_summary()` and `queue_wait_ms` / `duration_ms` |
| Parent/child tasks and external IDs | Released (1.1) | `parent_task_id`, `get_children()` / `get_parent()`; links only, no aggregation |
| In-process shared context | Released (1.1) | Blackboard is memory-only; values do not cross processes and are not persisted |
| Automatic SQLite schema upgrade | Released (1.1.1) | Columns and tables are added at startup; since 1.7 this includes structured fields and the lock fence column |
| Lightweight monitoring snapshot | Released (1.2) | `get_metrics()` and `on_metrics()`, without loading task entities |
| Human-in-the-loop: waiting and signals | Released (1.3) | `wait_for_signal()` / `signal()`; the `waiting` state releases its concurrency slot |
| Single-node console | Released (1.4, optional dependency) | `WebUIServer` from `neotask[ui]`: task list, details, cancel/retry/wake and monitoring export |
| Group rate limiting and periodic deduplication | Released (1.5) | `GroupLimit`, `strict_groups`; periodic slot ID `PRD_{id}_{slot}` |
| Node heartbeats, task reclamation, dead letters | Released (Redis) | Task dead letters have no public query API; event dead letters since 1.6 have their own API |
| Reliable durable events | Released (1.6, optional dependency) | `EventStoreConfig`: written in the same transaction as state, query/replay, consumer offsets and event dead letters |
| Lifecycle events and backpressure | Released | EventBus dispatches asynchronously; the queue limit and overflow policy are configurable |
| Automatic terminal task cleanup | Released | Enabled by default; retention is configurable; events are pruned independently under their own policy |
| `current_task` execution context | Released (1.10) | Visible in async/thread; returns `None` in the process executor |
| Progress substeps | Released (1.10) | `step/total_steps` written to the task record and `task.progress` events |
| `snapshot()` display snapshot | Released (1.10) | Stable display contract with read-only aggregate counters |
| `rate_limit_key` alias | Released (1.10) | Equivalent to `group`; still process-local rate limiting |
| Local operations entry points | Released (1.10) | Read-only `cluster status`, dead-letter UI, `purge_completed`, `storage compact` |
| Single-host multiprocessing (1.9) | Released | `neotask worker` managed launch of control + N workers sharing Redis; `--workers > 1` requires Redis |
| Single-parent task dependency (1.11) | Released | `depends_on` / `parent_trigger="success"`; child persisted without enqueue, released on parent success, failure propagates `PARENT_*` |
| Task chains (1.11) | Released | `submit_chain()` linear dependency chain, first-step idempotency, optional injection into `data["__parent_result__"]` |
| Retry policy (1.11) | Released | `RetryPolicy`: fixed / linear / exponential with `max_delay` cap, no jitter |
| Task explanation (1.11) | Released | `explain_task()` read-only schema v1: queue, dependency blocking, retry and suggestions |
| Priority update (1.11) | Released | `update_priority()` pending tasks only, user priorities `0–3`; field CAS first, then best-effort reorder |
| Production preset (1.12) | Released | `TaskPoolConfig.production()` / `SchedulerConfig.production()`: sqlite / redis only, Redis sets `lock_type="redis"`, optional `durable_events` |
| Wait enhancements (1.12) | Released | `wait_any()` and `WaitAnyTimeoutError`; `wait_all()` uses local completion notifications with a 0.05s Redis cross-process poll fallback; `TaskScheduler` forwards both |
| Extension recipes (1.12) | Released | Executor routing (`neotask.executors` + per-task `executor_options`) and in-process lightweight fan-in are recipes, not core changes |
| Streaming results (1.13) | Released | `iter_results_async()` / `as_completed()` yield result views in completion order; timeout raises `WaitStreamTimeoutError`; internal `get_many` batch reads |
| Budget guard (1.13) | Released | Per-task `max_cost` / `max_tokens` (strictly exceeding triggers `BUDGET_EXCEEDED`, no retry, no dead letter); `remaining_budget()` and `explain_task().budget` |
| Failure classes (1.13) | Released | `NonRetryableError` skips retries and dead letters; `report_failure(..., retryable=True)` re-enters the existing retry / dead-letter path |
| CLI and lightweight benchmarks | Released | `neotask --benchmark`, `--version`, `--help` and `neotask events` |
| Execution plane integration (2.0) | Pre-release ({{v2.version}}) | `neotask[flow]` subpackage, four ports and `FlowIntegration.attach()`; Redis Streams and HTTPS Webhook adapters, multi-target outbound, task-level `PAUSED` pause/resume, active lease / checkpoint / inventory reporting, metrics and structured logs are implemented; {{v2.version}} is on PyPI while {{v1.version}} remains the production recommendation. See [NeoFlow execution plane integration](./flow/neoflow-integration.md) and the [2.0 upgrade guide](./flow/upgrade-guide.md) |
| DAG workflows and conditional branches | Out of scope | Handled by the NeoFlow orchestration service; NeoTask executes individual tasks only |
| Multi-tenancy and a dedicated admin console | Out of scope | Provided by the platform or orchestration service above |

## Alternatives on 1.x

Capabilities outside the library can usually be composed from the existing primitives in business code, or handed to the NeoFlow orchestration service; state and failure handling then become your responsibility. 1.x ships checkpoints, business failure reporting, cost collection, idempotent submission and lightweight monitoring snapshots, but none of them provides cross-task orchestration semantics.

| Requirement | Approach on 1.x | Left to you |
| --- | --- | --- |
| Deduplicating repeated submissions | Pass `idempotency_key` at submit time (1.7) | The idempotency scope is the current NeoTask storage only; cross-system transactions and business projections still need compensation |
| Chaining multiple tasks | Express single-parent linear order with `depends_on` or `submit_chain()` (1.11) | Single parent, same store, not a DAG; multi-branch and conditional orchestration still belong to NeoFlow |
| Conditional branches | Have tasks return structured results, and let the business layer decide which task to submit next | Branch state tracking and failure compensation |
| Parallel subtasks | Use `submit_batch()`, or submit individually with `parent_task_id`, then aggregate with `wait_all()` / `wait_any()` / streaming results | Cleanup on partial failure, retries and parent/child status rollup |
| Handling results as they finish | 1.13 `iter_results_async()` (async) or `as_completed()` (sync) consume in completion order | Close the stream on early exit to release listeners; Redis cross-process still polls about every 0.05s |
| Business rule rejection | `report_failure()` records `failure_reason` and ends the task directly, skipping automatic retry; 1.13 transient business failures can pass `retryable=True` to retry | Reason-code conventions, compensation flows and manual review |
| Deterministic non-retryable failures | 1.13 raise `NonRetryableError` to fail directly with zero retries and no dead letter | Failure classification and messaging for input validation, policy rejection and similar cases |
| Limiting per-task cost / tokens | 1.13 set `max_cost` / `max_tokens` at submit; exceeding ends with `BUDGET_EXCEEDED` | The guard is cooperative and does not interrupt in-flight calls; check `remaining_budget()` between calls |
| Long task resume | Save progress with `save_checkpoint()` and read `data["__checkpoint__"]` on retry | Business steps must still be idempotent; in memory mode checkpoints are lost when the process exits |
| Human approval / external callback | Suspend the task with `wait_for_signal()` and wake it from outside with `signal()` | After a wake the executor reruns the task, so earlier steps must be idempotent; the wait timeout must be configured |
| Scheduled orchestration | Define periodic tasks separately with `TaskScheduler` | Duplicate triggering across instances; each periodic definition should have exactly one scheduler |
| Business-level rate limiting | Configure group concurrency and rate with `GroupLimit` | Single-node scope; not aggregated across nodes |
| Querying tasks by business dimension | `task_type` / `batch_id` / `tags` / `metadata` together with `query_tasks()` (1.7) | Only `metadata` keys registered in `metadata_index_keys` can be queried |
| Event auditing / compensation | Enable durable events, register a consumer or query with `list_events()` | At-least-once delivery, so the business must be idempotent by `event_id` |
| Multi-tenancy | Not in the library; deploy a separate TaskPool and storage per tenant from the upper platform | Resource quotas, unified authentication and cross-tenant statistics |
| Visual management | Inspect and operate tasks with the `neotask[ui]` console, or consume `get_metrics()` and build your own | Orchestration views and operations consoles belong to the upper service |

## Released versions

| Version | Date | Highlights |
| --- | --- | --- |
| 1.7.1 | 2026-12-11 | Distributed lock reliability hardening: renewal failure classification, abort on lock loss, fencing tokens with CAS on terminal writes, lock metrics |
| 1.7.0 | 2026-12-09 | Idempotent submission, structured task fields and queries, per-task retry overrides, structured errors, `wait_all` result views |
| 1.6.0 | 2026-12-08 | Reliable durable events: atomic writes, query/replay, consumer offsets, event dead letters, a read-only HTTP interface and `neotask events`; minimum Python raised to 3.10 |
| 1.5.1 | 2026-12-06 | Lifecycle cache race fix; dynamic group state bounded by an LRU of 1024 |
| 1.5.0 | 2026-12-06 | Group rate limiting (`GroupLimit`) and periodic task slot deduplication |
| 1.4.2 / 1.4.1 | 2026-12-04 | Queue pause barrier fix; console polish and observability improvements |
| 1.4.0 | 2026-12-03 | Single-node console, task list pagination and monitoring export |
| 1.3.3 | 2026-11-30 | Single-node task reliability and web observability improvements |
| 1.3.2 / 1.3.1 | 2026-11-29 | Lifecycle and storage concurrency boundaries tightened; metrics and statistics definitions fixed |
| 1.3.0 | 2026-11-26 | Human-in-the-loop: `waiting` state and signal wakeup; the license is Apache-2.0 |
| 1.2.1 | 2026-11-22 | End-to-end performance fixes: prefetch backoff on empty queues, in-memory queue batch write and delete, blocking monitoring sampling, Redis batch reads |
| 1.2.0 | 2026-11-20 | Added `get_metrics()` and `on_metrics()`; benchmarks for monitoring, concurrency, checkpoints and progress reporting |
| 1.1.2 | 2026-11-18 | Fixed timing precision in scheduled execution and executor configuration not taking effect |
| 1.1.1 | 2026-11-15 | Concurrent legacy database upgrade, startup schema readiness and metrics read race fixes |
| 1.1.0 | 2026-11-13 | Checkpoint resume, cost collection, parent/child tasks, Blackboard and business failure reporting |

## v1.7: idempotency, structured tasks and lock hardening (released)

### v1.7.0: idempotent submission and structured tasks

1.7.0 was released on 2026-12-09. Acceptance record: 1,240 unit and integration tests passed / 21 skipped.

- **Business idempotency keys**: `submit(..., idempotency_key=...)` atomically stores the idempotency record, a digest of the original parameters and the `task_id`; the same key with the same parameters returns the original `task_id`, while a different payload raises `IdempotencyConflictError`. The retention period is controlled by `idempotency_ttl` (86400 seconds by default) and is decoupled from the task TTL.
- **Structured task fields**: `task_type`, `batch_id`, `tags` and an arbitrary JSON `metadata` are persisted consistently across all three backends, and existing tasks keep their previous behavior.
- **Structured queries**: `query_tasks()`, `count_tasks()` and `purge_tasks()` support a limited AND combination of `task_type`, `batch_id`, tags, status, `task_group` and `metadata`; `metadata` only accepts keys registered in `metadata_index_keys`, otherwise `UnsupportedQueryError` is raised.
- **Per-task execution policy**: task-level `max_retries` / `retry_delay` override the global configuration; timeouts keep using the per-task `ttl`, with no separate timeout field.
- **Structured errors**: `error_info` gains `code`, `exception_type`, `retryable` and a truncated `traceback`, while the string `error` field stays backward compatible.
- **Parallel waiting**: `wait_all()` returns a list of result views in input order; positions that are missing or not yet finished are `None`, a single failure does not affect the other tasks, and exceeding the shared deadline raises `WaitAllTimeoutError`.

:::warning

**Breaking change in 1.7**: `wait_all()` now returns a list ordered by input instead of the `{task_id: result}` dictionary. Code that depends on the old dictionary shape must migrate per section 7.1 of the contract; every other 1.7 change is an additive field.

:::

For details see [API reference](./reference/api-reference.md), [Configuration reference](./start/configuration.md) and [Task links and shared context](./concepts/task-context.md).

### v1.7.1: distributed lock reliability hardening

1.7.1 was released on 2026-12-11. It hardens the existing lock semantics only and adds no cross-node task claiming or control-plane capability.

- **In-memory locks**: the worker path treats a lock as "held until release" and no longer starts a WatchDog renewal coroutine per task.
- **Renewal failure classification**: Redis renewal distinguishes "key expired / missing" from "owner mismatch"; transient errors are retried with backoff inside the remaining TTL budget.
- **Visible lock loss**: a regrab is only safe when the key has expired and nobody holds it; an owner mismatch is never regrabbed. The worker aborts execution when the lock is lost and records `lock_lost` / `lock_lost_uncertain` as the failure reason.
- **Fencing tokens**: the Redis lock value becomes `{owner}:{fence}`, where the fence comes from a global `INCR neotask:lock-fence`; `Task.lock_fence` is added by the migration on all three backends, terminal writes are CAS-guarded by the fence, and writes from an old executor are discarded and counted as `stale_fence`.
- **Observability**: `get_metrics()` gains `lock_metrics`, exposing renewal failures, regrabs, lock losses and `stale_fence` counts; Prometheus exports `neotask_lock_*` metrics.

For details see [Distributed locks](./reliability/distributed-lock.md). Acceptance record: the full `pytest tests/` run passed 1552 / 21 skipped.

## Released: v1.1–v1.6

### v1.1: local task capabilities completed (released)

1.1.0 was released on 2026-11-13; 1.1.1 on 2026-11-15 resolved concurrency and startup readiness issues in the automatic legacy database upgrade, and 1.1.2 fixed timing precision and configuration handling. All of the following are available:

- Checkpoint resume: `save_checkpoint()` / `load_checkpoint()`, with three recovery paths — automatic retry, manual retry and explicit submission;
- Cost and duration collection: `report_cost()`, `queue_wait_ms` / `duration_ms` and `get_cost_summary()`;
- Parent/child task links: `parent_task_id`, `get_children()` / `get_parent()`; links only, no aggregation;
- Local context reads and writes (Blackboard) and business failure reporting with `report_failure()`;
- The `task.checkpointed` / `task.cost_reported` events, plus support for an externally supplied `task_id`;
- Legacy SQLite databases gain missing columns and tables automatically at startup; no manual migration is needed.

For details see [Checkpoint resume](./reliability/checkpoint.md), [Cost and duration](./reliability/cost-tracking.md), [Task links and shared context](./concepts/task-context.md) and [Failure recovery](./reliability/failure-recovery.md).

### v1.2: lightweight monitoring and performance fixes (released)

- **1.2.0**: standardized `get_metrics()` snapshots and periodic `on_metrics()` pushes; benchmarks for monitoring, concurrency, checkpoints and progress reporting.
- **1.2.1**: in prefetch mode an empty queue no longer accrues exponential backoff, cutting sparse-task latency from a worst case in the 500 ms range to 12–26 ms; in-memory queue batch writes dropped from O(total queue size) to O(k log n) and batch removal became a lazy tombstone; psutil sampling moved to a thread pool, eliminating periodic stalls on the event loop; Redis batch reads are coalesced.

For monitoring fields and push mechanisms see [Monitoring and health checks](./reliability/monitoring.md); for how the numbers are defined see [Performance benchmarks](./reference/benchmarks.md).

### v1.3: human-in-the-loop and observability (released)

1.3.0 was released on 2026-11-26; 1.3.1–1.3.3 tightened statistics definitions, lifecycle concurrency and web observability:

- `waiting` state and `wait_for_signal()` / `signal()`: a suspended task releases its concurrency slot and is enqueued again after an external wake;
- wait timeout scanning, `cleanup_expired_waiting()` and the `task.waiting` / `task.signal_received` / `task.signal_reverted` events;
- the license is Apache-2.0;
- single-node reliability boundaries and read-only web observability completed.

For details see [Human-in-the-loop](./concepts/human-in-the-loop.md).

### v1.4: single-node console (released)

1.4.0 was released on 2026-12-03; 1.4.1 / 1.4.2 wrapped up:

- `WebUIServer` from `neotask[ui]`: task list pagination, details, cancel / retry / wake and batch operations;
- monitoring dashboard and metric export; write operations can require a token;
- queue pause barrier fix and observability improvements.

For the console's role and interfaces see [Web console](./reference/web-console.md).

### v1.5: group rate limiting and periodic deduplication (released)

1.5.0 was released on 2026-12-06; 1.5.1 fixed a lifecycle cache race:

- `GroupLimit`: limit concurrency and start rate by `group`, with non-blocking admission;
- `strict_groups` and `group_limit_default`: reject unregistered groups or apply a default limit;
- periodic task runs generate a deterministic `task_id` by slot (`PRD_{periodic_task_id}_{slot}`), so duplicate triggers do not create a second task;
- dynamic group state is bounded to 1024 idle groups by LRU.

For details see [Group limits and periodic deduplication](./concepts/group-limits.md).

### v1.6: reliable durable events (released)

1.6.0 was released on 2026-12-08. Acceptance record: 1,149 unit and integration tests passed / 21 skipped; crash replay cases passed 2 each on SQLite / Redis.

- lifecycle events and task state are written atomically in the same transaction (shared lock for Memory, single transaction for SQLite, a single Lua script for Redis);
- a global `sequence` and stable `event_id`, with cursor-based queries, replay and pruning;
- persistent consumer offsets, exponential backoff retries, event dead letters and backpressure;
- optional persistent progress events (`persist_progress`, throttled to 1 second);
- a read-only HTTP interface with SSE, the `neotask events` CLI, and the `event_store` section of `get_metrics()`;
- minimum Python version raised to 3.10.

Performance acceptance (300 tasks × 3 interleaved A/B rounds): Memory 1.28×, SQLite 1.87×, Redis 1.14× completion time. This is the cost of explicitly enabling events, which are off by default. See [Reliable durable events](./reliability/event-store.md) and [Performance benchmarks](./reference/benchmarks.md#persistent-events).

## Released: v1.8–v1.11

### v1.8: execution extension points and throughput governance (released)

1.8.0 was released on 2026-12-13:

- Stable executor protocol `TaskExecutor.execute_with_progress(task_data, progress_callback, executor_options)`;
- the `neotask.executors` entry-point group and `ExecutorRegistry`; `executor_type` can reference a registered name, and an unregistered name raises `ExecutorNotFoundError` during factory construction;
- `executor_options` for construction and per-task pass-through (opaque JSON, ≤ 64 KiB); the core does not interpret sandbox or host protocols;
- the completion path now deep-copies only mutable fields written in this update instead of whole-object clones and repeated `deepcopy`; reference implementation `reference-process` and `examples/28_custom_executor.py`.

See [Custom executors](./concepts/custom-executor.md) and [Benchmarks](./reference/benchmarks.md).

### v1.9: production operations, scheduling enhancements and single-host multiprocessing (released)

1.9.0 was released on 2026-12-14:

- **System-internal priorities**: reserved band `-8..-1`; signal wakeup (-3), timeout re-dispatch (-2) and recovery (-1) dequeue first; `Task.priority` stays user `0–3`, invalid user priorities raise `InvalidPriorityError`;
- **Observability and operations**: Prometheus event and internal re-enqueue metrics, console runtime state panel, `neotask deadletters`, `TaskPool.get_diagnostics()` / `neotask diagnose`;
- **Storage operations**: `neotask backup/restore/migrate` ships in the wheel; archives exclude events and idempotency records, and writes require `--apply`;
- **Single-host multiprocessing**: `neotask worker` and `ProcessSupervisor` start control + N workers sharing Redis, with graceful drain, crash restart, parent-death self-drain and aggregate metrics;
- new config fields `maintenance_enabled`, `event_dispatcher_enabled`, `startup_recovery_enabled` and `shutdown_drain_scope`.

See [Priority queue](./concepts/priority-queue.md), [Operations and diagnostics](./reference/operations.md) and [Deployment guide](./start/deployment.md#multiprocess).

### v1.10: agent embedding and local operations (released)

1.10.0 was released on 2026-12-16:

- `TaskContext` / `current_task()` execution context, visible in async / thread, `None` in process;
- progress substeps `report_progress(..., step=..., total_steps=...)` and the `rate_limit_key` alias;
- `snapshot()` stable display contract (`schema_version: 1`);
- `purge_completed()` terminal cleanup and `neotask storage compact`;
- read-only `cluster status`, console `/deadletters` and agent embedding examples.

See [Agent embedding](./start/agent-embedding.md), [Progress substeps](./concepts/progress.md), [Display snapshot](./reference/snapshot.md) and [Storage maintenance](./reference/storage-maintenance.md).

### v1.11: single-parent task dependency and execution policy (released)

1.11.0 was released on 2026-12-17:

- **Single-parent dependency**: `depends_on=parent_id` or `parent_task_id` + `parent_trigger="success"`; blocked children are persisted but not enqueued, released on parent success, and parent failure / cancellation / missing propagates `PARENT_*` codes; `reconcile()` covers startup and crash windows; no new `TaskStatus`;
- **Chains**: `submit_chain()` submits a linear chain, with first-step idempotency and optional `inject_parent_result=True` into `data["__parent_result__"]`;
- **Retry policy**: `RetryPolicy(max_retries, delay, backoff, max_delay)` with fixed / linear / exponential, `max_delay` cap and no jitter; workers and the reclaimer share `compute_retry_delay`;
- **Diagnosis and updates**: `explain_task()` read-only schema v1; `update_priority()` adjusts only `pending` user priorities `0–3`, CAS on the field first then best-effort queue reorder, never preempting `running`;
- **Boundaries**: single parent, linear, same store; not a DAG; delayed / periodic / batch entry points reject dependencies.

See [Task dependencies and chains](./concepts/task-dependencies.md), [RetryPolicy](./concepts/retry-policy.md) and [Task explanation explain_task](./reference/task-explanation.md).

## Released: v1.12–v1.13

### v1.12: production preset, wait enhancements and extension recipes (released)

1.12.0 was released on 2026-12-18:

- **Production preset**: `TaskPoolConfig.production()` / `SchedulerConfig.production()` accept only `sqlite` / `redis` (memory is rejected); the Redis preset writes `lock_type="redis"`; `durable_events=True` enables persistent events and pins `running_persist_delay=0`; other fields keep their defaults and can be customized with `dataclasses.replace`.
- **Wait enhancements**: new `wait_any()` and `WaitAnyTimeoutError` (`WAIT_ANY_TIMEOUT`) return the result view of the first terminal task without cancelling tasks on timeout; `wait_all()` switches to completion-notification wakeups on the local path (memory / sqlite stop batch polling; Redis keeps a 0.05s cross-process poll fallback) with an unchanged contract; `TaskScheduler` forwards `wait_all` / `wait_any`.
- **Extension recipes (no core change)**: executor routing based on the `neotask.executors` registry and per-task `executor_options` (`examples/35_executor_routing.py`); in-process lightweight fan-in via `wait_all` then a normal submit (`examples/36_local_fan_in.py`), with no restart recovery and single-parent core dependencies.
- **Performance and profiling**: batched event dispatch and inline sync callbacks (a single async subscriber goes from ~16.5k to 224k events/s), SQLite create and enqueue merged into one transaction (sequential-submit throughput +25%–50%, p50 12.7 → 8.5 ms), empty-queue prefetch without backoff, lazy deletion in the memory queue, single `MGET` per state on Redis, and psutil sampling moved off the event loop. A SQLite write-path profile shows writes take about 50% of wall time; group commit is not implemented in 1.12 and gets its own plan review.

See [Configuration reference](./start/configuration.md#production-preset), [Multi-task waiting and streaming](./concepts/result-waiting.md) and [Benchmarks](./reference/benchmarks.md).

### v1.13: streaming results, budget guard, failure classes and agent practices (released)

1.13.0 was released on 2026-12-20:

- **Streaming result views**: `iter_results_async()` (async generator) and `as_completed()` (sync iterator) yield result views in completion order; inputs are deduplicated preserving order, missing IDs are ignored, failures / cancellations are yielded too; exceeding the shared deadline raises `WaitStreamTimeoutError` (`WAIT_STREAM_TIMEOUT`) without cancelling tasks; close the stream on early exit to release listeners.
- **Batch read primitive**: repositories gain an internal `get_many()` (memory direct lookup, SQLite chunked `IN`, Redis chunked `MGET`, 500 per batch; not public API), reused by wait polling; custom repositories fall back to per-ID reads.
- **Budget guard (opt-in)**: per-task `max_cost` / `max_tokens` (validated at submit and persisted; legacy SQLite DBs gain columns automatically); evaluated in the single `apply_cost` point using **strictly greater than**, exceeding ends with `FAILED` + `BUDGET_EXCEEDED` (`retryable=false`, `failure_reason="budget_exceeded"`), keeps accumulated cost, and does not retry or enter dead letters; `remaining_budget()` returns a read-only snapshot inside handlers; `explain_task()` adds an optional `budget` section when a budget is configured.
- **Failure classes**: new `NonRetryableError` (`NON_RETRYABLE_ERROR`) fails directly with zero retries and zero dead letters, leaving `retry_count` unchanged; `report_failure(..., retryable=True)` keeps `BUSINESS_FAILURE` and enters the existing retry / backoff and dead-letter path, clearing `failure_reason` on success; the default `retryable=False` behavior is unchanged.
- **Agent practices**: the agent embedding guide adds six practices covering streaming consumption, budget guard, failure classes, artifact references, cancellation boundaries and trace pass-through; new examples `examples/37_streaming_results.py`, `38_budget_guard.py` and `39_retry_classification.py`.
- **Boundaries**: cross-process shared rate limiting, SQLite write batching C4b, multi-parent fan-in / DAG, forced interruption, artifact storage and an LLM gateway are out of scope for this version.

See [Multi-task waiting and streaming](./concepts/result-waiting.md), [Budget guard](./concepts/budget-guard.md), [RetryPolicy](./concepts/retry-policy.md) and [Agent embedding](./start/agent-embedding.md).

## Pre-release

The versions below are published as PyPI pre-releases for validation and feedback; keep using the 1.x stable release in production, and interfaces/defaults may still be refined from RC feedback.

### v2.0: NeoFlow execution plane integration ({{v2.version}})

2.0 adds execution plane integration incrementally on top of the {{v2.basedOn}} baseline with no breaking changes; the goal is to run NeoTask as the execution plane of NeoFlow. {{v2.version}} was published to PyPI on {{v2.releasedAt}} and must be installed explicitly with `neotask=={{v2.version}}` or `pip install --pre "neotask>=2,<3"`.

**Implemented in {{v2.version}}**:

- Optional subpackage and four ports: `neotask.flow`, extra `neotask[flow]` (`redis>=4.5.0,<8`); `TaskSource` / `EventSink` / `EventSource` / `InstanceRegistry` / `ExecutionChannel`; `FlowIntegration.attach()` and `TaskPool.add_pool_component()` lifecycle hooks; zero overhead without attach.
- Core runtime components: `TaskConsumer`, `EventReporter`, `RegistryReporter`, `ExecutionReporter`; `FlowConfig` supports `inbound` / `outbound` / `extra_outbounds` / `registry` / `execution`.
- Inbound: persist before ACK, authorized assignment validation, `data.__helpenx__` platform fields and generations, `task_id` / `idempotency_key` idempotency, capacity backoff and control dead letters (D4); control commands support cancel and task-level pause/resume.
- Outbound: three Delivery State backends (Memory / SQLite / Redis), relay lease (30 seconds, D7), batching and exponential backoff (D10), dead-letter inspection and replay; independent state and dead-letter spaces per target; `task.reclaimed` added to durable events (D6); `assignment_id` / `assignment_generation` echoed back (D11).
- Execution coordination: lease renewal (at about 2/3 of validity), checkpoint reporting and inventory reporting; task-level `PAUSED` pause/resume that injects the checkpoint on resume and requeues the task; `PAUSED` tasks continue lease renewal and inventory reporting.
- Transport adapters: NeoFlow Redis Streams (`NeoFlowAdapter`, including `NeoFlowExecutionChannel`) and stdlib HTTPS Webhook (`WebhookEventSink` / `WebhookInstanceRegistry` with TLS validation, SSRF / DNS rebinding protection and header-only credentials); the four ports can mix transports.
- Observability and tests: `collect_metrics()` / `render_metrics()` aggregate four-port metrics, structured logs use `log_with_context`; real NeoFlow 0.3 validation covers success/cancel/lease/checkpoint/inventory/task-level pause-resume; new examples `examples/40_flow_mixed_transport.py` and `41_flow_port_resilience.py`.

**Follow-up**:

- Collect RC feedback and publish the stable 2.0.0 release;
- Sandbox capability comes from the optional companion package `neotask-sandbox` (planned); sandbox policies currently fail closed;
- Webhook `Content-Encoding: gzip` negotiation is off by default in {{v2.version}}.

See the [2.0 upgrade guide](./flow/upgrade-guide.md), [NeoFlow execution plane integration](./flow/neoflow-integration.md), [Delivery semantics and the three-port model](./flow/delivery-semantics.md), [Execution plane configuration](./flow/configuration.md) and [Ports and error codes](./flow/ports-and-errors.md). The following remain NeoFlow orchestration responsibilities and are not implemented in NeoTask: DAG workflows, conditional branches, parallel orchestration, dynamic routing, plugin systems, a standalone web UI and multi-tenant isolation.

## Planned

The versions below have not started implementation; their scope only serves to evaluate direction and is not a release commitment. Design documents and acceptance criteria are added when work is kicked off.

### neotask-sandbox 1.0 / 1.1: optional companion component (planned)

- A separate version line that does not consume a core minor; started as soon as the first real consumer appears;
- 1.0 provides the Sandbox / Execution / Workspace / Lease resource core and pluggable adapters;
- 1.1 provides pooled reuse, workspace snapshots and a public Execution API.

See `docs/neotask-sandbox-plan.md` in the source repository; this component is not part of the core 1.7 package and is not available today.

## Upgrade preparation

- Keep tasks idempotent: orchestration reruns, failure recovery, wait wakeups and manual retries all execute tasks again.
- Depend on public APIs only: do not read or write Redis keys directly or call internal modules; storage structures may change between versions.
- Record your current configuration: save `TaskPoolConfig` and `SchedulerConfig` before upgrading, then compare them against the new configuration reference after release.
- 1.0.x → 1.7.1 requires no manual migration: missing columns and the `task_checkpoints` table are created automatically at startup; 1.7 adds the structured fields and the `lock_fence` column, and once `event_store` is enabled the event tables are created automatically as well.
- 1.8 automatically adds the `executor_options` column to legacy databases; since 1.9 an invalid priority on single submission raises `InvalidPriorityError` (it used to fall back to NORMAL silently), so check caller values before upgrading.
- 1.10 unifies `ttl` as result retention; execution timeout uses `task_timeout`; legacy databases gain `progress_step` / `progress_total_steps` columns and terminal indexes automatically.
- 1.11 keeps children `pending` without a queue slot until the parent succeeds; delayed / periodic / batch entry points reject dependency parameters, and the `submit_chain()` idempotency key applies to the first step only.
- 1.12 production presets accept only sqlite / redis and reject memory; `durable_events=True` adds noticeable write cost on SQLite, so enable it on demand; wait API semantics are unchanged and need no migration.
- 1.13 adds task fields `max_cost` / `max_tokens`, and legacy SQLite DBs gain the columns at startup; `report_failure()` defaults are unchanged (`retryable=False`); streaming and budget features are additive APIs with no breaking change.
- The minimum supported Python version is 3.10 (validated on 3.10–3.13; 3.8 / 3.9 are EOL); confirm the runtime environment before upgrading.
- Persistent events in 1.6 are off by default and behavior matches 1.5.x when off; when enabled, only `running_persist_delay=0` is supported.
- 1.7's `wait_all()` returns a list instead of a dictionary; search for and migrate callers that depend on the old shape before upgrading.
- 1.2.1 changed the internal implementation of prefetch on empty queues and of queue batching, with compatible behavior; custom monitoring that depends on internal counters or log formats needs retesting in staging.
- Do not put planned items into production dependencies; 2.0 is currently a pre-release, so do not replace the {{v1.version}} stable release in production directly.
- 2.0 is additive: it adds the `neotask[flow]` extra and the `neotask.flow` subpackage, not exported from `neotask/__init__.py`; behavior is unchanged unless `FlowIntegration.attach()` is called. Inbound requires SQLite / Redis storage, outbound requires durable events by default, and shared multi-node execution requires Redis (D8); read the [2.0 upgrade guide](./flow/upgrade-guide.md) and [Execution plane configuration](./flow/configuration.md) before trying {{v2.version}}.

## Versions and documentation paths

2.0 adds execution plane integration on top of 1.x with no breaking changes. Docs offer both **version paths** and a **latest alias**: `/docs/latest/` always points to the newest documentation line, while `/docs/v1.0/` and `/docs/v2.0/` keep the snapshot for each version.

| Documentation entry | Path | Notes |
| --- | --- | --- |
| Newest line (2.x) | `/docs/v2.0/` | {{v2.version}} pre-release docs (execution plane integration, upgrade guide and 1.x baseline) |
| Latest alias | `/docs/latest/` | Always points to the newest line; currently `/docs/v2.0/` |
| 1.x stable snapshot | `/docs/v1.0/` | {{v1.version}} stable docs; pin this path for production |

Whichever 1.x release you run, use `/docs/latest/` for the newest docs or `/docs/v1.0/` to pin the stable version; historical behavior is documented in the changelog for that version. Until the stable 2.0.0 release, production guidance is `/docs/v1.0/`.

:::note

**Versioning policy:** 1.0–1.14 share the `/docs/v1.0/` line; `/docs/v2.0/` and `/docs/latest/` point to the 2.x documentation line ({{v2.version}} pre-release, core baseline {{v2.basedOn}}, 1.14 capabilities pending sync), while `/docs/v1.0/` keeps the 1.x stable snapshot ({{v1.version}}). Once stable 2.0.0 ships, the roadmap status and version number will be updated.

:::
