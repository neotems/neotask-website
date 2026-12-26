---
title: "Prefetch"
description: "Demand-driven prefetch triggers, batch sizing, and effects on latency and priority."
slug: /prefetch
sidebar_label: "Prefetch"
sidebar_position: 6
---

The prefetcher moves tasks from the shared queue to each worker's local queue in batches, reducing dequeue requests to Redis or the storage layer. It is on by default. Refill is driven by consumption progress on the local queue and woken by enqueue events when idle; since 1.2.1 an empty queue no longer adds exponential backoff, so sparse tasks are not slowed to hundreds of milliseconds by prefetching.

## Overview

Prefetch is a classic "trade per-task latency for throughput" mechanism: instead of N workers hitting Redis one task at a time, the prefetcher moves tasks into the local queue in batches and workers only dequeue locally. The gain is clear for large volumes or long-running tasks; very short, latency-sensitive tasks need careful configuration.

| Feature | Behavior |
| --- | --- |
| Local buffer | One local queue per worker with capacity `prefetch_size × 5` |
| Consumption-driven refill | When consumption reaches the low-water mark the worker sets the demand signal and the prefetcher refills immediately, with no high-frequency fixed polling |
| Idle wait | When the shared queue is empty it waits for an enqueue notification instead of a fixed sleep, and adds no exponential backoff |
| Graceful return | Shutdown waits for the local queue to drain; after the timeout remaining tasks are returned to the shared queue |
| Can be disabled | With `enable_prefetch=False` workers dequeue directly from the shared queue |

## Use cases

- High-throughput workloads: move tasks from the shared queue into worker-local queues in batches to reduce dequeue requests to Redis or storage.
- Tasks with long execution or IO waits, where cutting dequeue round trips improves throughput.
- Order-sensitive workloads where you lower cross-priority impact by shrinking `prefetch_size` or disabling prefetch.

## Configuration

```python
from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig(
    prefetch_size=20,        # tasks fetched per batch
    enable_prefetch=True,
)
pool = TaskPool(executor=handle, config=config)
```

The remaining parameters are derived from `prefetch_size` and cannot be set individually through `TaskPoolConfig`:

| Parameter | Derivation rule (default `prefetch_size=20`) |
| --- | --- |
| Local queue capacity | `prefetch_size × 5` = 100 |
| Low-water trigger | `max(1, prefetch_size // 4)` = 5 |
| High-water stop | `prefetch_size × 3` = 60 |
| Wait fallback interval | 0.1 seconds; used only as a timeout while waiting for consumption, no longer a cap on refill cadence |
| Idle timeout | Prefetching pauses after 5 seconds without consumption |
| Empty-queue wait | Waits for an enqueue notification; no exponential backoff since 1.2.1 |

## How it works

### Trigger logic

The default is the HYBRID strategy:

- When the local queue drops below the low-water mark (5), prefetch immediately; every time a worker takes a task it checks and sets the demand signal.
- While the local queue still has stock, refill waits for the worker to consume down to the low-water mark; the wait timeout is the fallback.
- When the shared queue is empty, wait for an enqueue notification instead of sleeping a fixed 0.1 seconds; since 1.2.1 consecutive empty prefetches also add no backoff.

```mermaid
flowchart TD
    A["Worker consumes a task from the local queue"] --> B{"Local queue length <= low-water mark (5)?"}
    B -- Yes --> C["Set demand signal"]
    B -- No --> D["Keep consuming locally"]
    C --> E["Prefetch loop wakes up"]
    E --> F["Dequeue up to prefetch_size tasks in one batch"]
    F --> G{"Got tasks from the shared queue?"}
    G -- Yes --> H["Put into local queue (capacity = prefetch_size × 5)"]
    H --> A
    G -- No --> I["Wait for enqueue notification or fallback timeout"]
    I --> J{"Idle for more than 5 seconds?"}
    J -- Yes --> K["Pause prefetch until next consumption/enqueue"]
    J -- No --> E
```

### One prefetch cycle

1. Compute the remaining capacity of the local queue.
2. Pop up to `prefetch_size` tasks from the shared queue in one batch.
3. Put them into the local queue; stop when capacity runs out. Remaining tasks stay in the shared queue and are never dropped.
4. Workers take tasks from the local queue and run them.
5. Enqueue events are coalesced within a very short window (about 0.01 seconds) so bursts do not cause high-frequency churn; prefetch pauses after `idle_timeout` (5 seconds) without local consumption and resumes on the next consumption or enqueue.

### Why consumption-driven

A prefetcher that refills on a fixed interval would keep all nodes polling an empty queue and let tasks pile up in one node's local queue, amplifying cross-priority reordering. Consumption-driven refill follows the worker's actual consumption rate and switches to waiting for notifications when the queue is empty, balancing throughput and idle cost.

## Impact on priority

Prefetching dequeues in batches, so strict ordering across priorities holds only within each batch. A low-priority task already sitting in the local queue can run before a high-priority task that arrives later in the shared queue.

| Requirement | Configuration |
| --- | --- |
| Strict priority ordering | `enable_prefetch=False` |
| Reduce the ordering effect | Decrease `prefetch_size`, for example 1–5 |
| High throughput, longer tasks | Increase `prefetch_size`, for example 50–100 |

## Throughput versus latency

The main gain from prefetching is on the batch dequeue side. In the 1.2.1 baseline with 2,000 noop tasks and 10 workers, `prefetch_size=20` reaches 4,241 tasks/s of completion throughput against 3,156 tasks/s with prefetching off, about 34% higher. The cost is per-task P50 rising from 1.20 ms to 11.24 ms.

Sparse submission shows a wider gap: submit a single task after 1 second idle and end-to-end latency is 1.1–2.2 ms with prefetching off versus 12.2–26.2 ms with it on, mostly from the prefetcher's coalescing window. 1.2.1 fixed the exponential backoff on an empty queue, so the worst-case 500 ms-class delay is gone, but the coalescing window remains.

When task bodies wait on IO or run for a while, saving the dequeue round trip is worth more; for very short tasks that need low latency, turning prefetching off or reducing the batch size fits better.

:::note

Decide based on task duration and queue backend: tasks in the millisecond range or longer usually benefit; for very short tasks, run an A/B comparison with the same set of parameters rather than turning prefetching off by default. See [Performance benchmarks](../reference/benchmarks.md) for the measurement basis.

:::

## Statistics

```python
stats = pool.get_stats()
print(stats.get("prefetcher"))
# total_prefetch / total_fetched / total_errors
# avg_batch_size / avg_latency_ms / p95_latency_ms
```

The `prefetcher` field is returned only when prefetching is enabled. Prefetcher statistics do not include actual worker execution time.

## Disabling and shutdown

- With `enable_prefetch=False`, workers dequeue directly from the shared queue.
- On graceful shutdown the prefetcher first waits for the local queue to be consumed; after the timeout it returns the remaining tasks to the shared queue so they do not become orphans.
- A forced termination loses tasks that were dequeued into the local queue but not yet run; only the reclaimer's `ttl` fallback can recover them.

## Notes and best practices

- Prefetch dequeues in batches, so strict cross-priority order holds only per batch; set `enable_prefetch=False`, or use `worker_concurrency=1` with `prefetch_size=1` for order-sensitive workloads.
- Enabling prefetch raises throughput but increases per-task latency; for very short latency-sensitive tasks disable prefetch or shrink the batch, and A/B test with the same parameters.
- All other parameters are derived from `prefetch_size` and cannot be set separately on `TaskPoolConfig`; the local queue capacity is `prefetch_size × 5`.
- On graceful shutdown the prefetcher waits for the local queue to be consumed and returns remaining tasks to the shared queue after the timeout; forced termination loses dequeued-but-unrun tasks, recoverable only by the reclaimer's `ttl` fallback.
- `get_stats()` returns the `prefetcher` field only when prefetching is enabled, and those statistics exclude actual worker execution time.
