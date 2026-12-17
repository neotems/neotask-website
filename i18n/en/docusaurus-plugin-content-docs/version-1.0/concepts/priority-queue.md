---
title: "Priority queue"
description: "Four priority levels, FIFO behavior within a level, and batch submission."
slug: /priority-queue
sidebar_label: "Priority queue"
sidebar_position: 5
---

NeoTask uses four priority levels. Lower numbers run first, so `CRITICAL` is dequeued first. Priority is fixed at submission time; since 1.11 you can adjust it while the task is still `pending` with `update_priority()`, and it never changes during execution.

## Use cases

- Separate tasks by business importance: alerting and billing at high priority, background cleanup at low priority.
- Assign one priority to a whole batch when submitting similar tasks together.
- Adjust dequeue order dynamically with `update_priority()` while a task is still `pending` (since 1.11).
- Diagnose ordering issues within the same priority, with custom task IDs on Redis, or caused by prefetching.

## Priority values

| Enum | Value | Use |
| --- | --- | --- |
| `TaskPriority.CRITICAL` | 0 | Work that must be handled as soon as possible |
| `TaskPriority.HIGH` | 1 | Above normal priority |
| `TaskPriority.NORMAL` | 2 | Default |
| `TaskPriority.LOW` | 3 | Background work that can be deferred |

```python
from neotask import TaskPool, TaskPriority

pool = TaskPool(executor=handle)

pool.submit({"job": "cleanup"}, priority=TaskPriority.LOW)
pool.submit({"job": "billing"}, priority=TaskPriority.HIGH)
pool.submit({"job": "alert"}, priority=0)  # integers work too

# One priority for the whole batch
pool.submit_batch([{"job": "report"}], priority=TaskPriority.NORMAL)
```

## Ordering rules

| Storage | Implementation | Order within the same priority |
| --- | --- | --- |
| memory | Min-heap of `(priority, sequence, task_id)` | Strict FIFO, guaranteed by an auto-incrementing sequence |
| SQLite | `ORDER BY priority ASC, created_at ASC` | FIFO by enqueue time |
| Redis | ZSET with the priority as score | Lexicographic by member; default task IDs carry a timestamp prefix, so the result is close to FIFO |

:::warning

**Custom task IDs affect Redis ordering:** members with the same score are ordered lexicographically in Redis. If you pass unordered custom `task_id` values, same-priority tasks no longer dequeue in submission order. For strict FIFO, use default IDs or choose SQLite.

:::

## Priority and concurrency

Priority decides dequeue order; it does not preempt running tasks. If all 10 workers are executing long low-priority jobs, a newly arrived `CRITICAL` task still waits for an idle worker. To reduce latency:

- raise `worker_concurrency` to keep idle execution capacity;
- split long jobs into several shorter tasks so each one holds a worker briefly;
- give critical work a dedicated TaskPool instance and storage namespace.

:::warning

**No priority aging:** the queue sorts by value only and never promotes a low-priority task because it has waited long. Sustained high-priority traffic can starve `LOW` tasks indefinitely; when you need fairness, rate-limit high-priority submissions in the business layer or move low-priority work to a separate queue.

:::

## System-internal priorities (1.9)

Besides user priorities `0–3`, 1.9 adds a reserved band `-8..-1` used only by the core so internal resumes dequeue ahead of normal tasks:

| Band | Value | Use |
| --- | --- | --- |
| `SIGNAL` | -3 | Resume after `signal()` wakeup |
| `TIMEOUT` | -2 | Re-dispatch after an execution / wait timeout |
| `RECOVERY` | -1 | Startup recovery, dead-node and orphan reclamation |

- It only affects queue item ordering; `Task.priority` always keeps the user-declared `0–3`; statistics, events and retry policy are unchanged.
- Public entry points still accept `0–3` only; passing `-1`, `4`, booleans and similar raises `InvalidPriorityError` instead of silently falling back.
- Ordinary execution retries, manual retries, lock-loss retries and shutdown re-enqueue are not promoted to system bands.
- Since 1.9 queue depth includes a `system` bucket, Prometheus exports `neotask_internal_requeues_total{source}`, and the console shows internal re-enqueue counts.

## Update PENDING task priority (1.11)

```python
pool.update_priority(task_id, 0)              # sync
await pool.update_priority_async(task_id, 0)  # async
```

- Accepts only `pending` tasks and user priorities `0–3`; invalid values raise `InvalidPriorityError`, and a missing or non-`pending` task returns `False`.
- First updates the task field with CAS, then best-effort reorders the immediate or delayed queue; a queue reorder failure does not roll back the field.
- Never preempts a `running` task and never sets an internal system priority.
- Blocked or not-yet-enqueued `pending` tasks only update the field; the new value applies when they are later released or enqueued.
- Delayed tasks update the priority in the delayed queue and enter the ready queue with the new value when due.

:::note

**Related pages:** [Task explanation explain_task](../reference/task-explanation.md) · [Task dependencies and chains](./task-dependencies.md)

:::

## How prefetch affects ordering

With prefetch enabled, a worker pulls `prefetch_size` tasks from the queue into its local queue at once. Strict cross-priority ordering holds only within each batch dequeue; a low-priority task already in the local queue can run before a high-priority task that arrives later on the shared queue.

:::note

For order-sensitive workloads, set `enable_prefetch=False`, or use `worker_concurrency=1` with `prefetch_size` set to 1. See [Prefetching](../reliability/prefetch.md) for details.

:::

## Delayed tasks

Tasks submitted with `submit(..., delay=n)` enter the delayed queue first and move to the priority queue at their original priority once they are due. `delay=0` goes straight to the priority queue. The delayed queue is an in-process min-heap and is not persisted with storage.

## Notes and best practices

- Priority only controls dequeue order and never preempts running tasks; many low-priority long tasks delay `CRITICAL` work, so raise concurrency, split long tasks or use a separate TaskPool.
- There is no priority aging: sustained high-priority traffic can starve `LOW` tasks; if you need fairness, rate-limit high-priority submissions in the business layer or split queues.
- On Redis, equal scores are dequeued in lexicographic order, so unsorted custom `task_id` values break same-priority FIFO; use default IDs or SQLite when strict FIFO matters.
- Public entry points accept only `0–3`; passing `-1`, `4` or a boolean raises `InvalidPriorityError`, and `-8..-1` are reserved for the kernel.
- `update_priority()` only applies to `pending` tasks and never preempts `running` ones; a failed queue reorder does not roll back the field update.
- With prefetching enabled, strict cross-priority order holds only per dequeue batch; disable prefetch, or use `worker_concurrency=1` with `prefetch_size=1` for order-sensitive workloads.
