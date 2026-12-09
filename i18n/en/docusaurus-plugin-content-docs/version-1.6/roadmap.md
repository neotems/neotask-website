---
title: "Roadmap"
description: "Delivered 1.x capabilities and version history, plus plans for performance, monitoring and NeoFlow orchestration integration."
slug: /roadmap
sidebar_label: "Roadmap"
sidebar_position: 5
---

NeoTask is positioned as a lightweight, embeddable execution layer that can be orchestrated. Complex task orchestration is no longer this library's responsibility: DAGs, conditional branches, dynamic routing and plugin systems belong to the upper orchestration service **NeoFlow**, while NeoTask only executes individual tasks reliably and exposes lightweight monitoring metrics.

:::note

**Division of labor with NeoFlow:** NeoFlow is the DAG orchestration service above NeoTask, responsible for workflow decomposition, task dispatch, event listening and state progression; NeoTask handles queueing, execution, retries, persistence and reclamation. The two layers cooperate through public APIs and lifecycle events and can be deployed and evolved independently.

:::

## 1.x capability boundaries (current baseline 1.6.0)

| Capability | Status | Notes |
| --- | --- | --- |
| Immediate tasks, batch submission | Supported | `TaskPool`; `submit_many()` / `submit_batch()` write in batches |
| Four priority levels | Supported | Lower values run first |
| Delayed, fixed interval, Cron | Supported | `TaskScheduler`; since 1.5 periodic runs are deduplicated by slot |
| Memory / SQLite / Redis | Supported | Redis supports a queue shared across nodes |
| Automatic retry, timeout, progress | Supported | Retries use a linear delay |
| Checkpoint resume | Supported (1.1) | `save_checkpoint()` / `load_checkpoint()`; both automatic and manual retries inject the latest checkpoint |
| Business failure reporting | Supported (1.1) | `report_failure()` records `failure_reason` and skips automatic retry |
| Cost and duration collection | Supported (1.1) | `report_cost()`, `get_cost_summary()` and `queue_wait_ms` / `duration_ms` |
| Parent/child tasks and external IDs | Supported (1.1) | `parent_task_id`, `get_children()` / `get_parent()`; links only, no aggregation |
| In-process shared context | Supported (1.1) | Blackboard is memory-only; values do not cross processes and are not persisted |
| Automatic SQLite schema upgrade | Supported (1.1.1) | Missing columns and tables are added at startup; concurrent column additions are idempotent |
| Lightweight monitoring snapshot | Supported (1.2) | `get_metrics()` and `on_metrics()`, without loading task entities |
| Human-in-the-loop: waiting and signals | Supported (1.3) | `wait_for_signal()` / `signal()`; the `waiting` state releases its concurrency slot |
| Single-node console | Optional (1.4) | `WebUIServer` from `neotask[ui]`: task list, details, cancel/retry/wake and monitoring export |
| Group rate limiting and periodic deduplication | Supported (1.5) | `GroupLimit`, `strict_groups`; periodic slot ID `PRD_{id}_{slot}` |
| Node heartbeats, task reclamation, dead letters | Supported (Redis) | Dead letters have no public query API |
| Reliable persistent events | Optional (1.6) | `EventStoreConfig`: written in the same transaction as state, query/replay, consumer offsets and event dead letters |
| Lifecycle events and backpressure | Supported | EventBus dispatches asynchronously; the queue limit and overflow policy are configurable |
| Automatic terminal task cleanup | Supported | Enabled by default; retention is configurable; events are pruned independently under their own policy |
| CLI and lightweight benchmarks | Supported | `neotask --benchmark`, `--version`, `--help` and `neotask events` |
| DAG workflows and conditional branches | Out of scope | Handled by the NeoFlow orchestration service; NeoTask executes individual tasks only |
| Multi-tenancy and a dedicated admin console | Out of scope | Provided by the platform or orchestration service above |

## Alternatives on 1.x

Capabilities outside the library can usually be composed from the existing primitives in business code, or handed to the NeoFlow orchestration service; state and failure handling then become your responsibility. 1.x includes checkpoints, business failure reporting, cost collection and lightweight monitoring snapshots, but none of them provides cross-task orchestration semantics.

| Requirement | Approach on 1.x | Left to you |
| --- | --- | --- |
| Chaining multiple tasks | Link tasks with `parent_task_id` and submit the next step on the completion event or after `wait_for_result()` returns | Ordering dependencies, failure propagation, timeouts and cross-task checkpoint recovery |
| Conditional branches | Have tasks return structured results, and let the business layer decide which task to submit next | Branch state tracking and failure compensation |
| Parallel subtasks | Use `submit_batch()`, or submit individually with `parent_task_id`, then aggregate with `wait_all()` | Cleanup on partial failure, retries and parent/child status rollup |
| Business rule rejection | `report_failure()` records `failure_reason` and ends the task directly, skipping automatic retry | Reason-code conventions, compensation flows and manual review |
| Long task resume | Save progress with `save_checkpoint()` and read `data["__checkpoint__"]` on retry | Business steps must still be idempotent; in memory mode checkpoints are lost when the process exits |
| Human approval / external callback | Suspend the task with `wait_for_signal()` and wake it from outside with `signal()` | After a wake the executor reruns the task, so earlier steps must be idempotent; the wait timeout must be configured |
| Scheduled orchestration | Define periodic tasks separately with `TaskScheduler` | Duplicate triggering across instances; each periodic definition should have exactly one scheduler |
| Business-level rate limiting | Configure group concurrency and rate with `GroupLimit` | Single-node scope; not aggregated across nodes |
| Event auditing / compensation | Enable persistent events, register a consumer or query with `list_events()` | At-least-once delivery, so the business must be idempotent by `event_id` |
| Multi-tenancy | Not in the library; deploy a separate TaskPool and storage per tenant from the upper platform | Resource quotas, unified authentication and cross-tenant statistics |
| Visual management | Inspect and operate tasks with the `neotask[ui]` console, or consume `get_metrics()` and build your own | Orchestration views and operations consoles belong to the upper service |

## Released versions

| Version | Date | Highlights |
| --- | --- | --- |
| 1.6.0 | 2026-12-08 | Reliable persistent events: atomic writes, query/replay, consumer offsets, event dead letters, a read-only HTTP interface and `neotask events`; minimum Python raised to 3.10 |
| 1.5.1 | 2026-12-06 | Lifecycle cache race fix; dynamic group state bounded by an LRU of 1024 |
| 1.5.0 | 2026-12-06 | Group rate limiting (`GroupLimit`) and periodic task slot deduplication |
| 1.4.2 / 1.4.1 | 2026-12-04 | Queue pause barrier fix; console polish and observability improvements |
| 1.4.0 | 2026-12-03 | Single-node console, task list pagination and monitoring export |
| 1.3.3 | 2026-11-30 | Single-node task reliability and web observability improvements |
| 1.3.2 / 1.3.1 | 2026-11-29 | Lifecycle and storage concurrency boundaries tightened; metrics and statistics definitions fixed |
| 1.3.0 | 2026-11-26 | Human-in-the-loop: `waiting` state and signal wakeup; license switched to Apache-2.0 |
| 1.2.1 | 2026-11-22 | End-to-end performance fixes: prefetch backoff on empty queues, in-memory queue batch write and delete, blocking monitoring sampling, Redis batch reads |
| 1.2.0 | 2026-11-20 | Added `get_metrics()` and `on_metrics()`; benchmarks for monitoring, concurrency, checkpoints and progress reporting |
| 1.1.2 | 2026-11-18 | Fixed timing precision in scheduled execution and executor configuration not taking effect |
| 1.1.1 | 2026-11-15 | Concurrent legacy database upgrade, startup schema readiness and metrics read race fixes |
| 1.1.0 | 2026-11-13 | Checkpoint resume, cost collection, parent/child tasks, Blackboard and business failure reporting |

## v1.1: local task capabilities completed (released)

1.1.0 was released on 2026-11-13; 1.1.1 on 2026-11-15 resolved concurrency and startup readiness issues in the automatic legacy database upgrade, and 1.1.2 fixed timing precision and configuration handling. All of the following are available:

- Checkpoint resume: `save_checkpoint()` / `load_checkpoint()`, with three recovery paths — automatic retry, manual retry and explicit submission;
- Cost and duration collection: `report_cost()`, `queue_wait_ms` / `duration_ms` and `get_cost_summary()`;
- Parent/child task links: `parent_task_id`, `get_children()` / `get_parent()`; links only, no aggregation;
- Local context reads and writes (Blackboard) and business failure reporting with `report_failure()`;
- The `task.checkpointed` / `task.cost_reported` events, plus support for an externally supplied `task_id`;
- Legacy SQLite databases gain missing columns and tables automatically at startup; no manual migration is needed.

For details see [Checkpoint resume](./reliability/checkpoint.md), [Cost and duration](./reliability/cost-tracking.md), [Task relations and shared context](./concepts/task-context.md) and [Failure recovery](./reliability/failure-recovery.md).

## v1.2: lightweight monitoring and performance fixes (released)

- **1.2.0**: standardized `get_metrics()` snapshots and periodic `on_metrics()` pushes; benchmarks for monitoring, concurrency, checkpoints and progress reporting.
- **1.2.1**: in prefetch mode an empty queue no longer accrues exponential backoff, cutting sparse-task latency from a worst case in the 500 ms range to 12–26 ms; in-memory queue batch writes dropped from O(total queue size) to O(k log n) and batch removal became a lazy tombstone; psutil sampling moved to a thread pool, eliminating periodic stalls on the event loop; Redis batch reads are coalesced.

For monitoring fields and push mechanisms see [Monitoring and health checks](./reliability/monitoring.md); for how the numbers are defined see [Performance benchmarks](./reference/benchmarks.md).

## v1.3: human-in-the-loop and observability (released)

1.3.0 was released on 2026-11-26; 1.3.1–1.3.3 tightened statistics definitions, lifecycle concurrency and web observability:

- `waiting` state and `wait_for_signal()` / `signal()`: a suspended task releases its concurrency slot and is enqueued again after an external wake;
- wait timeout scanning, `cleanup_expired_waiting()` and the `task.waiting` / `task.signal_received` / `task.signal_reverted` events;
- the license switched from MIT to Apache-2.0;
- single-node reliability boundaries and read-only web observability completed.

For details see [Human-in-the-loop](./concepts/human-in-the-loop.md).

## v1.4: single-node console (released)

1.4.0 was released on 2026-12-03; 1.4.1 / 1.4.2 wrapped up:

- `WebUIServer` from `neotask[ui]`: task list pagination, details, cancel / retry / wake and batch operations;
- monitoring dashboard and metric export; write operations can require a token;
- queue pause barrier fix and observability improvements.

For the console's role and interfaces see [Web console](./reference/web-console.md).

## v1.5: group rate limiting and periodic deduplication (released)

1.5.0 was released on 2026-12-06; 1.5.1 fixed a lifecycle cache race:

- `GroupLimit`: limit concurrency and start rate by `group`, with non-blocking admission;
- `strict_groups` and `group_limit_default`: reject unregistered groups or apply a default limit;
- periodic task runs generate a deterministic `task_id` by slot (`PRD_{periodic_task_id}_{slot}`), so duplicate triggers do not create a second task;
- dynamic group state is bounded to 1024 idle groups by LRU.

For details see [Group limits and periodic deduplication](./concepts/group-limits.md).

## v1.6: reliable persistent events (released)

1.6.0 was released on 2026-12-08. Acceptance record: 1,149 unit and integration tests passed / 21 skipped; crash replay cases passed 2 each on SQLite / Redis.

- lifecycle events and task state are written atomically in the same transaction (shared lock for Memory, single transaction for SQLite, a single Lua script for Redis);
- a global `sequence` and stable `event_id`, with cursor-based queries, replay and pruning;
- persistent consumer offsets, exponential backoff retries, event dead letters and backpressure;
- optional persistent progress events (`persist_progress`, throttled to 1 second);
- a read-only HTTP interface with SSE, the `neotask events` CLI, and the `event_store` section of `get_metrics()`;
- minimum Python version raised to 3.10.

Performance acceptance (300 tasks × 3 interleaved A/B rounds): Memory 1.28×, SQLite 1.87×, Redis 1.14× completion time. This is the cost of explicitly enabling events, which are off by default. See [Reliable persistent events](./reliability/event-store.md) and [Performance benchmarks](./reference/benchmarks.md#persistent-events).

## v2.0: orchestration integration (not committed)

Work will start only after the local capabilities are stable and there is real multi-service demand; it is not part of the current release commitment. Integration will be delivered as a client for the NeoFlow orchestration service:

- `OrchestratorClient`: task consumption, event reporting, heartbeats and local retry storage;
- Redis Stream consumer groups and a cross-language protocol;
- Instance registration, reclamation of tasks from lost instances and control message handling.

The following are handled by the NeoFlow orchestration layer and will not be implemented in NeoTask: DAG workflows, conditional branches, parallel orchestration, dynamic routing, plugin systems, a standalone web UI and multi-tenant isolation.

## Upgrade preparation

- Keep tasks idempotent: orchestration reruns, failure recovery, wait wakeups and manual retries all execute tasks again.
- Depend on public APIs only: do not read or write Redis keys directly or call internal modules; storage structures may change between versions.
- Record your current configuration: save `TaskPoolConfig` and `SchedulerConfig` before upgrading, then compare them against the new configuration reference after release.
- 1.0.x → 1.6.x requires no manual migration: missing columns and the `task_checkpoints` table are created automatically at startup; once `event_store` is enabled, the event tables are created automatically as well.
- Since 1.6 the minimum supported Python version is 3.10 (3.8 / 3.9 are EOL); confirm the runtime environment before upgrading.
- Persistent events in 1.6 are off by default and behavior matches 1.5.x when off; when enabled, only `running_persist_delay=0` is supported.
- 1.2.1 changed the internal implementation of prefetch on empty queues and of queue batching, with compatible behavior; custom monitoring that depends on internal counters or log formats needs retesting in staging.
- Do not put planned items into production dependencies, and do not import a `workflow` module on 1.x — it does not exist yet.

## Versions and documentation paths

1.x delivers backward-compatible feature enhancements and performance work only, with no breaking changes; major-version capabilities are reserved for 2.0. The current documentation line, **v1.6**, covers the 1.6 baseline; v1.0 is kept as a historical archive, and 2.0 will open a separate documentation path when it ships.

| Library version | Documentation path | Notes |
| --- | --- | --- |
| 1.6 (including 1.3–1.6 capabilities) | `/docs/v1.6/` | Current documentation line; ongoing 1.x enhancements and fixes are published at this path |
| 1.0–1.2 | `/docs/v1.0/` | Historical archive; old links remain accessible and no new content is added |
| 2.0 | `/docs/v2.0/` | Added when 2.0 ships; major-version features and breaking changes are documented there |

After upgrading to 1.6, consult the v1.6 documentation; deployments still on 1.0–1.2 can keep using the v1.0 archive.

:::note

**Versioning policy:** the v1.6 documentation covers 1.3–1.6 capabilities with 1.6.0 as its baseline; the v1.0 documentation remains an archive for 1.2.x and earlier. 2.0 opens a new documentation path for major-version capabilities, while old links remain accessible.

:::
