---
title: "Configuration reference"
description: "TaskPoolConfig and SchedulerConfig fields, defaults, scope, and common presets."
slug: /configuration
sidebar_label: "Configuration reference"
sidebar_position: 2
---

NeoTask configuration is provided by two dataclasses: `TaskPoolConfig` for immediate tasks and `SchedulerConfig` for delayed and periodic tasks. Every field has a default, so a direct instantiation is enough to run.

```python
from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig(
    storage_type="redis",
    redis_url="redis://127.0.0.1:6379/0",
    lock_type="redis",       # must be set explicitly when built by hand; the redis() factory sets it automatically
    worker_concurrency=20,
    task_timeout=60,
    max_retries=3,
)
pool = TaskPool(executor=handle, config=config)
```

## TaskPoolConfig

| Field | Default | Notes |
| --- | --- | --- |
| `storage_type` | `"memory"` | `memory` / `sqlite` / `redis` |
| `sqlite_path` | `"/data/neotask.db"` | SQLite database path |
| `redis_url` | `None` | Redis connection string; required when using Redis |
| `executor_type` | `ExecutorType.ASYNC` | Takes effect only when an asynchronous executor is passed |
| `max_workers` | `10` | Thread/process count inside the executor, depending on the executor implementation |
| `worker_concurrency` | `10` | Number of tasks executed concurrently |
| `prefetch_size` | `20` | Tasks prefetched per batch; also determines the local queue capacity (5 times) |
| `task_timeout` | `None` | Single-task execution timeout in seconds; unlimited by default |
| `queue_max_size` | `10000` | Queue limit; submission raises `QueueFullError` when full |
| `priority_levels` | `4` | Number of priority levels; the current implementation is fixed at four |
| `event_queue_max_size` | `None` | Pending event queue limit; `None` means unbounded |
| `event_overflow_policy` | `"drop"` | Policy when the queue is full; currently only dropping new events is supported |
| `event_slow_handler_threshold` | `1.0` | Count and warn when a single event callback exceeds this many seconds |
| `lock_type` | `"memory"` | `memory` / `redis`; `TaskPoolConfig.redis()` sets it to `redis` automatically |
| `lock_timeout` | `30` | Task lock TTL in seconds |
| `enable_metrics` | `True` | Collect task metrics |
| `enable_health_check` | `True` | Enable storage, queue and system health checks |
| `enable_reporter` | `False` | Print a console metrics summary every 60 seconds |
| `max_retries` | `3` | Automatic retries after a failure |
| `retry_delay` | `1.0` | Retry delay base; the delay of the n-th retry is `retry_delay × n` |
| `enable_checkpoint` | `True` | Enable checkpoint resume; when off no checkpoint repository is created and the related APIs return 0 / `False` |
| `checkpoint_keep_versions` | `5` | Checkpoint versions kept per task; 0 means keep none |
| `enable_prefetch` | `True` | Enable batch prefetch |
| `prefetch_min_threshold` | `5` | Not effective in the current version; the threshold is derived from `prefetch_size` |
| `enable_terminal_cleanup` | `True` | Periodically clean up succeeded, failed and cancelled terminal tasks |
| `terminal_cleanup_interval` | `60.0` | Terminal cleanup scan interval in seconds; not started when ≤ 0 |
| `terminal_retention_seconds` | `0` | Terminal retention period; 0 means use the task's own `ttl` |
| `enable_reclaimer` | `True` | Enable the task reclaimer in Redis mode; not created when off |
| `enable_heartbeat` | `True` | Enable the node heartbeat in Redis mode; not created when off |
| `drain_delayed_on_shutdown` | `False` | On shutdown, move delayed tasks that are not yet due into the priority queue immediately and wait for execution |
| `reclaimer_interval` | `30.0` | Reclaimer scan interval in Redis mode in seconds |
| `heartbeat_interval` | `5` | Heartbeat interval in Redis mode in seconds |
| `heartbeat_timeout` | `20` | Node heartbeat timeout in seconds |
| `enable_dead_letter` | `True` | Enable the dead letter queue in Redis mode |
| `dead_letter_max_size` | `10000` | Dead letter queue capacity |
| `dead_letter_ttl` | `604800` | Dead letter retention time in seconds (7 days by default) |
| `node_id` | Hostname | Node identifier; must be unique in a distributed deployment |

:::note

**The switches take effect since 1.0.8:** `enable_reclaimer` and `enable_heartbeat` now directly decide whether the reclaimer and heartbeat components are created, and they only apply when `storage_type="redis"` and `redis_url` is configured. Turning off the heartbeat also loses the node liveness view, and orphan reclamation is skipped.

:::

## SchedulerConfig

| Field | Default | Notes |
| --- | --- | --- |
| `storage_type` | `"memory"` | Shared with the underlying TaskPool |
| `sqlite_path` / `redis_url` | Same as TaskPoolConfig | Storage connection parameters |
| `worker_concurrency` | `10` | Number of tasks executed concurrently |
| `max_retries` / `retry_delay` | `3` / `1.0` | Failure retry policy |
| `enable_checkpoint` / `checkpoint_keep_versions` | `True` / `5` | Checkpoint switch and version retention count, passed to the internal TaskPool |
| `event_queue_max_size` / `event_overflow_policy` | `None` / `"drop"` | Same as TaskPoolConfig, passed to the internal TaskPool |
| `event_slow_handler_threshold` | `1.0` | Slow event callback warning threshold in seconds |
| `enable_persistence` | `True` | Periodic tasks are written to SQLite / Redis and can be recovered after a restart |
| `scan_interval` | `1.0` | Scheduling loop scan interval in seconds |
| `enable_periodic_manager` | `True` | When off, degrades to a simple in-memory periodic scheduler |
| `enable_time_wheel` | `False` | Enable the time wheel for delayed tasks |
| `time_wheel_slots` | `60` | Number of time wheel slots |
| `time_wheel_tick` | `1.0` | Time wheel tick interval in seconds |
| `default_max_runs` | `None` | Default maximum runs for periodic tasks |
| `default_missed_policy` | `"skip"` | Default policy for missed executions |

:::warning

**Configuration is only passed down in part:** `TaskScheduler` passes storage, `worker_concurrency`, retries, checkpoint, progress write-back, cache limits, shutdown delay handling and event bus fields to the internal `TaskPool`, and sets the lock type according to the storage type. Prefetch, monitoring, `task_timeout`, queue capacity, dead letter and other parameters still require constructing `TaskPool` directly or modifying the underlying config; `SchedulerConfig` does not expose these fields today.

:::

## Common presets

| Scenario | Configuration |
| --- | --- |
| Local development | `TaskPoolConfig.memory()` |
| Single-machine persistence | `TaskPoolConfig.sqlite("/var/lib/neotask.db")`; writes are already serialized, but a single writer is still recommended |
| Shared queue across nodes | `TaskPoolConfig.redis("redis://host:6379/0", node_id="worker-1")` |
| Scheduled tasks | `SchedulerConfig.redis("redis://host:6379/0")` or `SchedulerConfig.sqlite(path)` |
| Low-latency delayed tasks | `SchedulerConfig.high_performance()` (time wheel enabled) |

## Environment variables {#env-vars}

This version does not read environment variables; all configuration is passed in code. In containerized deployments, construct the configuration object explicitly in your startup script.
