---
title: "Architecture overview"
description: "How TaskPool, TaskScheduler, queues, workers, and storage layers fit together."
slug: /architecture
sidebar_label: "Architecture overview"
sidebar_position: 1
---

NeoTask uses a facade structure: only `TaskPool` and `TaskScheduler` are public, while internally it is split by responsibility into dispatch, queue, execution, lifecycle, event and storage components. All nodes are peers and no central scheduler is involved.

## Component relationships

```
TaskPool / TaskScheduler
        │
        ├── TaskDispatcher ──────► QueueScheduler
        │                              ├── PriorityQueue (4 levels)
        │                              └── DelayedQueue (min-heap)
        │
        ├── WorkerPool ──────────► Executor (async / thread / process / class)
        │      ├── Prefetcher
        │      └── Supervisor
        │
        ├── TaskLifecycleManager ─► TaskRepository / QueueRepository /
        │                            CheckpointRepository
        ├── EventBus ─────────────► on_created / started / completed / failed /
        │                            cancelled / progress / reclaimed /
        │                            checkpointed / cost_reported
        ├── MemoryContextStore ───► Blackboard (memory backend only)
        ├── LockManager ──────────► MemoryLock / RedisLock + WatchDog
        │
        └── Redis-mode components
               ├── NodeManager
               ├── HeartbeatManager
               ├── TaskReclaimer
               ├── DeadLetterQueue
               └── Coordinator
```

| Component | Responsibility |
| --- | --- |
| `TaskDispatcher` | Creates the task record and writes it to the priority queue or delayed queue |
| `QueueScheduler` | Unified enqueue, dequeue, pause and clear; promotes delayed tasks to the priority queue once they are due |
| `WorkerPool` | Consumes tasks according to `worker_concurrency`; prefetch is driven by local queue consumption progress and woken by enqueue events when idle |
| `TaskLifecycleManager` | Maintains the state machine, results, progress and waiter notifications; periodically cleans up expired terminal tasks |
| `TaskRepository` | Persists task records; Memory / SQLite / Redis implementations |
| `CheckpointRepository` | Stores intermediate task state, pruned by version; Memory / SQLite / Redis implementations, used for recovery from automatic and manual retries |
| `MemoryContextStore` | In-process Blackboard key-value space; created only with the memory storage backend |
| `EventBus` | Asynchronous event queue; optional bounded dropping and slow-callback warnings, and dispatch never blocks the main task path |
| `TaskReclaimer` | Redis mode only: reclaims timed-out tasks, orphan tasks and zombie locks |

## Task execution path

1. Call `submit()` or `submit_async()`; `TaskDispatcher` creates a `PENDING` task and writes it to storage.
2. `QueueScheduler` places the task in the priority queue; with `delay > 0` it enters the delayed queue first and wakes waiting consumers.
3. `WorkerPool` dequeues the task and sets it to `RUNNING`, acquires the task lock, binds the checkpoint, cost and failure-reporting contexts, then invokes the executor.
4. On completion it writes `SUCCESS` / `FAILED`, publishes the event to the EventBus and wakes `wait_for_result()`; business failures are finalized by `failure_reason`, and execution duration and cost are written to the task record.
5. If the task failed and `max_retries` is not exceeded, it is reset to `PENDING`, the latest checkpoint is injected, and it is re-enqueued with a linear delay.

:::note

**Execution context:** checkpoint, cost and business-failure reporting are all bound to a single execution through contextvars. Async and thread executors can call the module-level functions directly; the process executor runs in a separate process and cannot see these contexts, so the parent process must call `pool.save_checkpoint()`, `pool.report_cost()` or `pool.report_failure()`.

:::

## Event-driven dispatch and backpressure

Workers no longer poll the queue at a fixed interval: when the local queue runs dry the prefetcher refills it immediately, and when the shared queue is empty the worker waits for an enqueue notification. Since 1.2.1, prefetching an empty queue no longer adds exponential backoff, and sparse-task latency is 1.1–2.2 ms (prefetch disabled). The EventBus likewise uses a background queue: task threads only publish events and never wait for subscribers to finish.

| Field | Behavior |
| --- | --- |
| `event_queue_max_size` | `None` is unbounded; with a positive integer, a full queue drops new events and increments `dropped_events` |
| `event_overflow_policy` | Only `"drop"` is supported; any other value raises `ValueError` at construction |
| `event_slow_handler_threshold` | When a single callback exceeds the threshold, `slow_handler_calls` is incremented and a warning is logged |

A bounded queue protects memory at the cost of event completeness; keep it unbounded when you need a full audit trail, and make sure subscribers do not perform blocking work inside callbacks. Runtime state is available through `pool.event_bus.get_stats()`.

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

:::note

**Related pages:**[Task lifecycle](./task-lifecycle.md) · [Priority queue](./priority-queue.md) · [Distributed deployment](./distributed.md) · [Persistence](./persistence.md)

:::
