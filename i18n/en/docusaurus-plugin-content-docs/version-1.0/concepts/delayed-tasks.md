---
title: "Delayed and periodic tasks"
description: "Delay, submit-at, fixed interval, and Cron tasks with management and missed-run policies."
slug: /delayed-tasks
sidebar_label: "Delayed and periodic tasks"
sidebar_position: 6
---

Delayed tasks run once at a specific point in time; periodic tasks repeat on an interval or a Cron schedule. Both are provided by `TaskScheduler` and reuse `TaskPool` underneath for execution and storage.

## Overview

`TaskScheduler` adds a time dimension on top of `TaskPool`: delayed triggers, periodic triggers and missed-run compensation. Tasks are not tied to a scheduler thread for execution — once due they are still executed by the internal `TaskPool` workers, so concurrency, retries, group limits and events behave exactly as for immediate tasks.

| Scheduling mode | API | Trigger rule | Typical use |
| --- | --- | --- | --- |
| One-off delay | `submit_delayed` / `submit_at` | Runs once after a relative delay or at an absolute time | Reminders, timeout closures |
| Fixed interval | `submit_interval` | Runs every `interval_seconds`, optionally immediately and up to a run limit | Heartbeats, polling, periodic sync |
| Cron | `submit_cron` | Runs at matching times of a five-field Cron expression | Daily reports, billing, scheduled reports |

They differ mainly in how the next run time is computed and how missed slots are compensated; execution semantics (timeout, retries, priority, grouping) are handled uniformly by the internal task pool.

## Use cases

- Scheduled reminders or one-off triggers with `submit_delayed` / `submit_at`.
- Fixed-cadence work such as heartbeats and polling with `submit_interval`.
- Calendar-driven jobs such as daily reports with `submit_cron` and a Cron expression.
- Missed-run compensation through the `missed_policy` skip / catch-up options.

## One-off delay

```python
from datetime import datetime, timedelta
from neotask import TaskScheduler

scheduler = TaskScheduler(executor=send_reminder)

# relative delay
task_id = scheduler.submit_delayed({"user_id": 42}, delay_seconds=300)

# fixed point in time
run_at = datetime.now() + timedelta(hours=2)
task_id = scheduler.submit_at({"user_id": 42}, execute_at=run_at)
```

| Parameter | Default | Description |
| --- | --- | --- |
| `delay_seconds` | Required | Delay in seconds; a value of 0 or less enqueues the task immediately |
| `task_id` | Generated automatically | Custom IDs must be unique |
| `priority` | `NORMAL` | Priority used when the task is enqueued at expiry |
| `ttl` | `3600` | Task-level timeout / reclaim threshold |

## Time wheel

With `SchedulerConfig(enable_time_wheel=True)`, a delayed task is first written to storage (status `pending`) and then added to the time wheel. At expiry only the task is pushed into the queue, so while it waits it can still be queried and cancelled by task ID.

```python
from neotask import TaskScheduler, SchedulerConfig

config = SchedulerConfig.high_performance()  # 360 slots × 1 second
scheduler = TaskScheduler(executor=handle, config=config)
scheduler.start()
```

- The default range is `slots × tick × max_rounds`, that is 60 × 1 second × 100 rounds ≈ 100 minutes.
- A delay beyond that range falls back to the regular delayed queue and is not lost.
- The time wheel itself is not persisted, so unexpired tasks are not enqueued automatically after a process restart.

## Fixed interval

```python
periodic_id = scheduler.submit_interval(
    {"job": "heartbeat"},
    interval_seconds=30,
    run_immediately=True,
    max_runs=None,
    name="service-heartbeat",
    missed_policy="skip",
)
```

| Parameter | Default | Description |
| --- | --- | --- |
| `interval_seconds` | Required | Interval between two executions |
| `run_immediately` | `True` | Whether the first execution runs immediately |
| `max_runs` | `None` | Maximum number of executions; `None` means unlimited |
| `missed_policy` | `"skip"` | Compensation policy for missed executions |

## Cron

```python
report_id = scheduler.submit_cron(
    {"job": "daily-report"},
    "0 9 * * *",          # every day at 09:00
    name="daily-report",
    max_runs=None,
    missed_policy="run_once",
)
```

Cron expressions are parsed by `croniter` and support the standard five-field format. The first execution happens at the next matching time; it does not run immediately.

| `missed_policy` | Behavior |
| --- | --- |
| `skip` | Skip all missed slots and continue from the current time (default) |
| `ignore` | Ignore missed slots; similar to `skip` |
| `run_once` | Run exactly once to catch up after a miss |
| `catch_up` | Replay missed slots, up to 5 executions per round |

## Managing periodic tasks

| Method | Description |
| --- | --- |
| `get_periodic_tasks()` | List all periodic tasks |
| `get_periodic_task(task_id)` | Query a single periodic task |
| `pause_periodic(task_id)` | Pause the task and keep its definition |
| `resume_periodic(task_id)` | Resume and recompute the next run time |
| `cancel_periodic(task_id)` | Delete the periodic task |

`cancel(task_id)` first tries to cancel a periodic task and falls back to cancelling a regular task when none is found.

## How it works

### Internal structure

`TaskScheduler` owns a `TaskPool` and three scheduling structures:

| Structure | What it holds | Persisted | Action at expiry |
| --- | --- | --- | --- |
| Regular delayed queue | One-off tasks with relative delays or absolute times (min-heap) | No (task records are persisted, wait queues are not) | Pushed into the internal pool's priority queue |
| Time wheel (optional) | Short-delay slots advanced by `slots × tick` | No | Pushed into the priority queue; delays out of range fall back to the delayed queue |
| Periodic manager | Periodic definitions (interval / Cron / next run / run count) | Depends on `enable_persistence` and backend | Applies `missed_policy` for missed slots, then submits the run task |

### From registration to execution

```mermaid
sequenceDiagram
    participant App as Application
    participant S as TaskScheduler
    participant Store as Task/periodic storage
    participant P as Internal TaskPool
    participant W as Worker

    App->>S: submit_delayed / submit_interval / submit_cron
    S->>Store: Save task record or periodic definition (delayed task is pending)
    S->>S: Add to delayed heap / time wheel / periodic manager
    Note over S: Scheduled time arrives
    S->>S: Compute missed slots (periodic tasks per missed_policy)
    S->>Store: Create the run task (periodic tasks use deterministic slot task_id)
    S->>P: Submit to the internal task pool (priority, group, etc.)
    P->>W: Dequeue and run the handler
```

### How the time wheel advances

- The wheel advances a slot per tick and fits second-to-minute delays; the page's default range is `slots × tick × max_rounds` ≈ 100 minutes.
- Delays beyond the range are not added to the wheel and wait in the regular delayed heap instead, never lost.
- Both the delayed heap and the time wheel live in memory only, so unexpired one-off delayed tasks remain `pending` after a restart and are not enqueued automatically; periodic definitions survive restarts with persistence enabled and recompute their next run time.

### Missed-run deduplication for periodic tasks

Each scheduled instant of a periodic task is a slot. At check time the scheduler first applies `missed_policy` to decide whether missed slots are skipped, replayed once or replayed in batches (`catch_up` at most 5 runs per round), then submits with the deterministic task_id (`PRD_{periodic_task_id}_{slot}`) for single-node slot deduplication. This guarantees "at most one run task per slot", but does not stop the next slot from being enqueued while the previous one is still running, and provides no cross-instance claiming.

## Persistence

| Storage | Periodic tasks across restarts | Delayed tasks across restarts |
| --- | --- | --- |
| memory | No; a warning is logged once at registration | No |
| SQLite | Yes, with `enable_persistence=True` | No; unexpired tasks are not enqueued automatically |
| Redis | Yes, with `enable_persistence=True` | No; unexpired tasks are not enqueued automatically |

:::warning

**Restart boundary:** Task records are preserved, but the delayed heap and the time wheel live in process memory. After a restart, delayed tasks still in their waiting period remain `pending` and do not run automatically. The application must scan and resubmit them at startup, or express the recurring schedule as a periodic task instead.

:::

## Shutdown

```python
scheduler.shutdown(graceful=True, timeout=30)
```

Graceful shutdown first stops accepting new tasks, waits for the queue to drain, then stops the periodic manager and the time wheel.

1.0.8 adds `drain_delayed_on_shutdown` (default `False`). When enabled, delayed tasks that have not yet expired are moved into the priority queue at shutdown and awaited. This suits workloads where running early is preferable to losing a task; the trade-off is that those tasks no longer run at their scheduled time.

## Notes and best practices

- The delayed heap and time wheel live in process memory and are not persisted; after a restart, waiting delayed tasks stay `pending` and must be re-submitted by a startup scan, or express recurring schedules as periodic tasks instead.
- Delays beyond the time wheel range (`slots × tick × max_rounds`) fall back to the normal delayed queue and are not lost; tune slots or tick against that range for second-level schedules.
- The first Cron run is the next matching time and never immediate; `catch_up` runs at most 5 missed slots per round, so pick `missed_policy` according to how much a missed run matters.
- In multi-node deployments each scheduler instance fires the same periodic task on its own clock; register periodic tasks on a single instance, or make them idempotent and add a distributed mutex.
- Periodic tasks survive restarts only with `enable_persistence=True`; `cancel(task_id)` first tries to cancel a periodic task and falls back to a normal task.
- Enabling `drain_delayed_on_shutdown` runs not-yet-due tasks early, so use it only when early execution is acceptable.
