---
title: "Glossary"
description: "Shared definitions for task, queue, worker, scheduler, retry, reclaim, dead letter, and more."
slug: /glossary
sidebar_label: "Glossary"
sidebar_position: 4
---

This page collects the task, queue, scheduling and reliability terms used across the docs. Look here first when a concept is unfamiliar, then follow the link to its chapter.

| Term | Identifier | Definition |
| --- | --- | --- |
| Task | Task | A unit of work with data, status, priority, result and timestamps |
| Task pool | TaskPool | Public entry point for immediate tasks: submission, queue, workers and results |
| Scheduler | TaskScheduler | Adds delayed, submit-at, fixed-interval and Cron scheduling on top of the pool |
| Executor | TaskExecutor / Executor | The component that runs tasks: async, thread or process |
| Worker | Worker | Concurrent unit that pulls tasks and invokes the executor |
| Queue | Queue | Priority-ordered set of pending tasks with a capacity limit |
| Prefetch | Prefetch | Workers fetch tasks in batches ahead of time to cut dequeue overhead |
| Priority | Priority | Four levels 0–3, lower is more urgent, FIFO within a level |
| Lifecycle | Lifecycle | State transitions and events from creation to a terminal state |
| Terminal state | Terminal state | `success` / `failed` / `cancelled`; no further transitions |
| Retry | Retry | Re-enqueue after an execution error with a linear delay |
| Timeout | Timeout | `task_timeout` bounds one execution; `ttl` bounds the task lifetime |
| Heartbeat | Heartbeat | Redis-mode node liveness report used for failure detection |
| Reclaimer | Reclaimer | Redis-mode component that adopts tasks from lost nodes or expired runs |
| Dead letter | Dead letter | Records of tasks that exhausted retries or failed reclaim; Redis mode only |
| Checkpoint | Checkpoint | Persisted snapshot of in-task progress used to resume |
| Parent / child task | Parent / child task | Linked through `parent_task_id`; not aggregated automatically |
| Blackboard | Memory context store | In-process shared context available on the Memory backend only |
| Event bus | EventBus | Delivers lifecycle events to subscribers asynchronously |
| Metrics snapshot | Metrics snapshot | Counters and aggregates returned by `get_metrics()` without loading task entities |

## Three easy-to-confuse pairs

| Pair | Difference |
| --- | --- |
| `ttl` vs `task_timeout` | `ttl` is the task lifetime and reclaim threshold; `task_timeout` forcibly interrupts a single execution. Setting only one leaves a blind spot. |
| `cancel()` vs `delete()` | Cancel removes the queue entry and marks the task `cancelled` but does not undo side effects; delete only removes the record and does not interrupt a running task. |
| `report_failure()` vs raising | Use `report_failure()` when business logic rejects the result: the task is terminated without retry. Execution errors go through automatic retry. |

## Continue reading

- Overall structure and data flow: [Architecture overview](../concepts/architecture.md)
- State transitions and events: [Task lifecycle](../concepts/task-lifecycle.md)
- Metric fields: [Monitoring and health checks](../reliability/monitoring.md)
- Benchmark methodology: [Benchmarks](./benchmarks.md)

:::note

**Doc version:** this page covers NeoTask 1.2.1 (2026-11-22). Terms follow the public 1.x API; planned concepts are marked as such in the [roadmap](../roadmap.md).

:::
