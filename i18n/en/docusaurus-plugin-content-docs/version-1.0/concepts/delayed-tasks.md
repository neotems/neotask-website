---
title: "Delayed and periodic tasks"
description: "Delay, submit-at, fixed interval, and Cron tasks with management and missed-run policies."
slug: /delayed-tasks
sidebar_label: "Delayed and periodic tasks"
sidebar_position: 6
---

Delayed tasks run once at a specific point in time; periodic tasks repeat on an interval or a Cron schedule. Both are provided by `TaskScheduler` and reuse `TaskPool` underneath for execution and storage.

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
