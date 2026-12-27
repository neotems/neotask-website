---
title: "Architecture overview"
description: "How TaskPool, TaskScheduler, queues, workers, and storage layers fit together, including 1.12–1.14 waiting, streaming results, budget guard, failure classes and the local digital-employee base."
slug: /architecture
sidebar_label: "Architecture overview"
sidebar_position: 1
---

NeoTask uses a facade structure: only `TaskPool` and `TaskScheduler` are public, while internally it is split by responsibility into dispatch, queue, execution, lifecycle, event and storage components. All nodes are peers and no central scheduler is involved.

## Use cases

- Get a quick picture of component boundaries and data flow during evaluation or design review, and see which components a submission passes through before completion.
- Choose a storage backend, executor type or deployment topology by comparing the responsibility and capability tables.
- Locate which layer — dispatch, queue, worker, lifecycle or storage — a stuck task, undelivered event or node reclamation issue belongs to.
- Understand extension points and version boundaries before adding a custom executor or exposing read-only views to an agent host.

## Component relationships

```mermaid
flowchart LR
    TP["TaskPool / TaskScheduler"]
    TD["TaskDispatcher"]
    QS["QueueScheduler<br/>PriorityQueue · DelayedQueue<br/>4 priority levels · min-heap"]
    WP["WorkerPool<br/>Executor · Prefetcher · Supervisor<br/>async / thread / process / class"]
    LM["TaskLifecycleManager<br/>Task / Queue / Checkpoint<br/>Repository"]
    EB["EventBus<br/>on_created · started · completed<br/>failed · cancelled · progress<br/>reclaimed · checkpointed · cost_reported<br/>evaluation_reported (1.14)"]
    DE["EventRepository + DurableEventDispatcher<br/>sequence · consumer offsets · dead letter (1.6)"]
    CO["Event consumer<br/>handler(record) · at-least-once"]
    BB["BlackboardStore (1.14)<br/>Memory / SQLite / Redis<br/>scope · TTL · max_entries LRU"]
    AN["contrib.analytics<br/>read-only quality report (1.14)"]
    LK["LockManager<br/>MemoryLock / RedisLock<br/>+ WatchDog"]
    RD["Redis-mode components<br/>NodeManager · HeartbeatManager<br/>TaskReclaimer · DeadLetterQueue<br/>Coordinator"]
    TP --> TD
    TD --> QS
    TP --> WP
    WP --> LM
    LM -. "same transaction" .-> DE
    LM --> EB
    DE --> CO
    DE -. "read-only scan" .-> AN
    TP --> EB
    TP --> DE
    TP --> BB
    TP --> LK
    TP --> RD
```

| Component | Responsibility |
| --- | --- |
| `TaskDispatcher` | Creates the task record and writes it to the priority queue or delayed queue |
| `QueueScheduler` | Unified enqueue, dequeue, pause and clear; promotes delayed tasks to the priority queue once they are due |
| `WorkerPool` | Consumes tasks according to `worker_concurrency`; prefetch is driven by local queue consumption progress and woken by enqueue events when idle |
| `TaskLifecycleManager` | Maintains the state machine, results, progress and waiter notifications; periodically cleans up expired terminal tasks |
| `TaskRepository` | Persists task records; Memory / SQLite / Redis implementations |
| `CheckpointRepository` | Stores intermediate task state, pruned by version, with history reads and truncation (1.14 rollback); Memory / SQLite / Redis implementations, used for recovery from automatic retries, manual retries and rollback |
| `EventRepository` | 1.6 durable event repository: allocates `sequence`, queries, prunes and dead-letters events; an optional fourth storage component; since 1.14 `task.cost_reported` persists in the same transaction as cost writes |
| `DurableEventDispatcher` | 1.6 pulls and delivers events per consumer offset; failed deliveries are retried and then move to the event dead letter |
| `BlackboardStore` | 1.14 unified shared context port: Memory / SQLite / Redis implementations; scope, TTL, `max_entries` LRU and custom injection |
| `contrib.analytics` | 1.14 read-only quality report: consumes durable events and aggregates success rate, retry rate and cost by `task_type` / `session` / `group`; writes no events and does not advance offsets |
| `EventBus` | Asynchronous event queue; optional bounded dropping and slow-callback warnings, and dispatch never blocks the main task path; 1.14 adds `task.evaluation_reported` |
| `TaskReclaimer` | Redis mode only: reclaims timed-out tasks, orphan tasks and zombie locks |

## 1.8–1.9 execution extensions and single-host multiprocessing

Since 1.8 the executor is replaceable, and 1.9 adds a single-host multiprocess runtime:

| Capability | Description |
| --- | --- |
| Custom executors (1.8) | Implement `TaskExecutor.execute_with_progress()`, registered via the `neotask.executors` entry-point group or the registry; see [Custom executors](./custom-executor.md) |
| `executor_options` (1.8) | Opaque JSON (≤ 64 KiB) for construction and per-task pass-through across all three backends and workers |
| System-internal priorities (1.9) | Reserved band `-8..-1` only affects queue order while public priorities stay `0–3`; see [Priority queue](./priority-queue.md) |
| `neotask worker` (1.9) | Single-host one control + N workers sharing Redis; single-host only, see [Deployment guide](../start/deployment.md#multiprocess) |
| Operations entry points (1.9) | `diagnose`, `deadletters`, `backup/restore/migrate`, `storage compact`; see [Operations and diagnostics](../reference/operations.md) |

## v1.10 embedding and operations view

On top of the execution pipeline, 1.10 adds agent-facing read-only views and execution context:

| Capability | Description |
| --- | --- |
| `TaskContext` / `current_task()` | `WorkerPool` binds the ContextVar around each handler; visible in async/thread executors, not across processes |
| Progress substeps | `report_progress(..., step, total_steps)` persists stages and publishes them in `task.progress` |
| `snapshot()` | Read-only aggregate counters for agents/UI; never loads task entities |
| `rate_limit_key` | API alias for `group`; still uses the process-local `GroupLimit` |
| `cluster status` / `/deadletters` | Read-only node summaries and event dead-letter views; no cross-node control plane |

## v1.11 dependencies and execution policy

| Capability | Description |
| --- | --- |
| Single-parent dependency | A child with `parent_trigger="success"` is persisted first and not enqueued; released by `DependencyManager` after parent success |
| Failure propagation | Parent failure / cancellation / missing writes `PARENT_FAILED` / `PARENT_CANCELLED` / `PARENT_MISSING` |
| Startup reconciliation | `reconcile()` handles parents already terminal but unreleased, missing parents and crash windows; terminal cleanup skips parents with unresolved blocked children |
| Chains | `submit_chain()` reuses the same mechanism; optional injection into `data["__parent_result__"]` |
| Retry policy | `RetryPolicy` unifies fixed / linear / exponential with `max_delay`, shared by workers and the reclaimer |
| Explain and reorder | `explain_task()` produces read-only diagnostics; `update_priority()` does a field CAS first, then reorders immediate / delayed queues |

Dependency release and propagation work through shared storage and therefore work naturally across processes sharing Redis on one host; cross-host dependencies are not provided.

## v1.12–v1.13 waiting, budget and failure classes

| Capability | Description |
| --- | --- |
| Production preset (1.12) | `TaskPoolConfig.production()` / `SchedulerConfig.production()` accept only sqlite / redis, write `lock_type="redis"` for Redis, and optionally enable `durable_events` |
| Waiting core (1.12) | `core/wait.py` shares `wait_all` / `wait_any`; locally woken by `FutureManager` completion notifications, with a 0.05s cross-process poll fallback on Redis |
| Streaming results (1.13) | `iter_results_async()` / `as_completed()` yield result views in completion order, reusing the same waiting core and completion listeners |
| Batch reads (1.13) | Internal repository `get_many()`: memory direct lookup, SQLite chunked `IN`, Redis chunked `MGET` (500 per batch), reused by wait polling |
| Budget guard (1.13) | Per-task `max_cost` / `max_tokens` evaluated in the single `TaskLifecycleManager.apply_cost()` point; exceeding ends as non-retryable `BUDGET_EXCEEDED` |
| Failure classes (1.13) | `NonRetryableError` skips retries and dead letters; `report_failure(..., retryable=True)` follows the existing retry / dead-letter path |

Waiting and streaming only observe terminal states without changing them; the budget guard is cooperative and only acts on cost reporting or terminal persistence, never interrupting in-flight execution.

## v1.14 local digital-employee base

| Capability | Description |
| --- | --- |
| Blackboard backends | `BlackboardStore` unifies Memory / SQLite / Redis; `context_*` supports `scope` / `ttl` / `blackboard_max_entries` and custom store injection |
| Session dimension | Optional `session_id` across submit, structured queries, cost and evaluation aggregation; not auto-linked to Blackboard — pair with `scope=f"session:{session_id}"` |
| Evals | `report_evaluation` stores the latest `{score, labels, evaluator}` and emits `task.evaluation_reported`; `get_evaluation_summary` aggregates; scores are not interpreted and never affect scheduling |
| Read-only Analytics | `neotask.contrib.analytics.build_quality_report` and `neotask analytics` consume durable events read-only and output `cold_start` markers and multi-dimension quality metrics |
| Checkpoint history and rollback | `load_checkpoint(version=...)` / `list_checkpoints()` / `rollback_checkpoint()`: terminal-task rollback, truncating newer versions and recording the reason |
| SQLite group commit | Opt-in merging of `run_transaction` commits (off by default); a failing batch rolls back and replays item by item without changing semantics or the single-writer boundary |

All of these are 1.x-compatible increments without new core task states or error codes; see the dedicated pages for full semantics.

## Task execution path

1. Call `submit()` or `submit_async()`; `TaskDispatcher` creates a `PENDING` task and writes it to storage.
2. `QueueScheduler` places the task in the priority queue; with `delay > 0` it enters the delayed queue first and wakes waiting consumers.
3. `WorkerPool` dequeues the task and sets it to `RUNNING`, acquires the task lock, binds the checkpoint, cost and failure-reporting contexts, then invokes the executor.
4. When the task calls `wait_for_signal()` it switches to `waiting`: the concurrency slot is released and the current execution is aborted, waiting for `signal()` to re-enqueue it.
5. On completion it writes `SUCCESS` / `FAILED`: with durable events enabled, the state and the event are committed in the same transaction; the event is then published to the EventBus and `wait_for_result()` is woken. Business failures are finalized by `failure_reason`, and execution duration and cost are written to the task record.
6. If the task failed and `max_retries` is not exceeded, it is reset to `PENDING`, the latest checkpoint is injected, and it is re-enqueued with a delay computed by `RetryPolicy` (linear by default).

:::note

**Execution context:** checkpoint, cost, budget snapshots and business-failure reporting are all bound to a single execution through contextvars. Async and thread executors can call the module-level functions directly; the process executor runs in a separate process and cannot see these contexts, so the parent process must call `pool.save_checkpoint()`, `pool.report_cost()` or `pool.report_failure()` (the 1.13 budget guard is also evaluated when cost is reported; waiting and streaming only observe terminal states and never cancel tasks on timeout).

:::

## Event-driven dispatch and backpressure

Workers no longer poll the queue at a fixed interval: when the local queue runs dry the prefetcher refills it immediately, and when the shared queue is empty the worker waits for an enqueue notification. Since 1.2.1, prefetching an empty queue no longer adds exponential backoff, and sparse-task latency is 1.1–2.2 ms (prefetch disabled). The EventBus likewise uses a background queue: task threads only publish events and never wait for subscribers to finish.

| Field | Behavior |
| --- | --- |
| `event_queue_max_size` | `None` is unbounded; with a positive integer, a full queue drops new events and increments `dropped_events` |
| `event_overflow_policy` | Only `"drop"` is supported; any other value raises `ValueError` at construction |
| `event_slow_handler_threshold` | When a single callback exceeds the threshold, `slow_handler_calls` is incremented and a warning is logged |

A bounded queue protects memory at the cost of event completeness; keep it unbounded when you need a full audit trail, and make sure subscribers do not perform blocking work inside callbacks. Runtime state is available through `pool.event_bus.get_stats()`.

## Durable event layer (1.6)

With `event_store` enabled, the lifecycle component writes event records in the same step as the state commit: Memory shares the same lock, SQLite goes through the same `run_transaction`, and Redis embeds both in a single Lua script. State and event therefore either both succeed or both roll back.

- `EventRepository` handles sequence allocation, queries, pruning and dead letters; the sequence is globally monotonic within a single node.
- `DurableEventDispatcher` keeps an offset for each registered consumer, polls and delivers serially by `sequence`; failures are retried with exponential backoff and move to the dead letter once the limit is exceeded.
- Durable events and the EventBus coexist and never forward to each other: the EventBus handles real-time notification, the EventRepository handles replay and audit.
- Events are node-local: nothing is forwarded across nodes, and multiple processes sharing SQLite / Redis must use different consumer names.

See [Reliable durable events](../reliability/event-store.md) for details.

## Three deployment topologies

| Topology | Storage | Use case | Limitation |
| --- | --- | --- | --- |
| Single-process embedded | memory | Scripts, tests, short-lived services | Lost when the process exits |
| Single-host persistence | SQLite | Low volume, single writer, local durability required | Writes are serialized; multiple workers work, but throughput drops as concurrency grows |
| Multi-node peer-to-peer | Redis | Horizontal scaling, shared queue, failure reclamation | Requires Redis, and node IDs must be unique |

## Decentralization boundaries

In Redis mode every node consumes the same queue; there is no primary node, leader election or task assignment. Nodes register liveness through heartbeats, and any idle node can claim and run a task. As a result:

- `TaskPool.is_leader()` always returns `False`;
- a task is not guaranteed to run on the node that submitted it;
- when a node goes down, its `RUNNING` tasks are taken over by the reclaimer on other nodes;
- ordering is guaranteed only for dequeue order from the queue, not for completion order across nodes.

## Choosing an executor

| Executor | Implementation | Notes |
| --- | --- | --- |
| AsyncExecutor | Direct `await` | Default; sync functions are wrapped as async calls but still run on the event loop thread |
| ThreadExecutor | Thread pool | Good for blocking IO; supports `report_progress_sync()`, `save_checkpoint_sync()` and cost/failure reporting |
| ProcessExecutor | Process pool | Good for CPU-bound work; no progress reporting and no access to checkpoint, cost or business-failure contexts |
| ClassExecutor | Calls the object's `execute()` | Good for stateful service objects |
| Custom executor (1.8) | Implements `execute_with_progress()` and is registered | Integrate host runtimes or sandbox protocols; see [Custom executors](./custom-executor.md) |

:::note

**Related pages:** [Task lifecycle](./task-lifecycle.md) · [Priority queue](./priority-queue.md) · [Distributed deployment](./distributed.md) · [Persistence](./persistence.md)

:::

## Notes and best practices

- All nodes are peers with no master or election: do not base scheduling decisions on `TaskPool.is_leader()`, and remember that ordering only covers dequeue order, not cross-node completion order.
- Execution context is bound to a single run via contextvars; the process executor cannot see checkpoint, cost, budget-snapshot or business-failure context, so the parent process must report on its behalf.
- The 1.13 budget guard is cooperative and only evaluates on cost reporting or terminal persistence without interrupting in-flight calls; waiting and streaming only observe terminal states and timeouts never cancel tasks.
- For full event auditing keep `event_queue_max_size=None` and avoid blocking inside subscriber callbacks; a bounded queue drops new events.
- Durable events are node-local: when multiple processes share SQLite / Redis, give each process a distinct consumer name; events are not forwarded across nodes.
- Dependency release and propagation rely on shared storage and work only within the same store; there is no cross-host dependency.
- Remember the limits of each deployment topology: memory loses everything on exit, SQLite has a single writer, and Redis requires a unique `node_id`.
