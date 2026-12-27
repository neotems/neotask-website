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

## Use cases

- Look up fields, defaults and scope when configuring `TaskPoolConfig` or `SchedulerConfig` for the first time.
- Choose between the common presets: local development, single-host persistence, multi-node shared queue and the low-latency time wheel.
- Confirm field meanings when configuring group rate limits (1.5) and durable events (1.6).
- Confirm defaults and scope for the 1.14 Blackboard capacity cap (`blackboard_max_entries`) and SQLite group commit (`sqlite_group_commit*`).
- Diagnose configuration conflicts (e.g. `running_persist_delay` must be 0 when the event store is enabled) or confirm `lock_type` when constructing a Redis config by hand.

## TaskPoolConfig

| Field | Default | Notes |
| --- | --- | --- |
| `storage_type` | `"memory"` | `memory` / `sqlite` / `redis` |
| `sqlite_path` | `"/data/neotask.db"` | SQLite database path |
| `sqlite_group_commit` | `False` | 1.14 SQLite group commit switch (off by default); merges concurrent `run_transaction` commits, rolls back a failing batch and replays in order; see [SQLite group commit](../reliability/sqlite-group-commit.md) |
| `sqlite_group_commit_max_batch` | `16` | 1.14 max transactions per batch; must be a positive integer, invalid values raise `ValueError` |
| `sqlite_group_commit_window_ms` | `1.0` | 1.14 merge window in milliseconds; non-negative finite number, `0` commits immediately |
| `redis_url` | `None` | Redis connection string; required when using Redis |
| `executor_type` | `ExecutorType.ASYNC` | Built-in enum, or a custom executor name registered since 1.8 |
| `executor_options` | `{}` | 1.8 opaque constructor options passed unchanged to the executor factory; ignored by built-in executors |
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
| `retry_delay` | `1.0` | Retry delay base; linear `retry_delay × n` by default, since 1.11 overridable per task with `RetryPolicy` |
| `enable_checkpoint` | `True` | Enable checkpoint resume; when off no checkpoint repository is created and the related APIs return 0 / `False` |
| `checkpoint_keep_versions` | `5` | Checkpoint versions kept per task; 0 means keep none |
| `blackboard_max_entries` | `None` | 1.14 Blackboard global entry cap (LRU across all scopes); `None` is unlimited, a positive integer enables it, invalid values raise `ValueError`; applied to auto-created Memory / SQLite / Redis backends |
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
| `group_limits` | `{}` | Group admission limits: `{group_name: GroupLimit}`; empty means no rate limiting |
| `group_limit_default` | `None` | Default limit for unregistered groups; `None` means no rate limiting |
| `strict_groups` | `False` | When `True`, submitting to an unregistered group raises `UnknownGroupError` |
| `rate_limit_defer_interval` | `0.05` | Re-enqueue delay in seconds for tasks that were not admitted |
| `waiting_timeout` | `None` | Default timeout in seconds for waiting for a signal; `None` means no timeout |
| `waiting_scan_interval` | `30.0` | Scan interval in seconds for waiting timeouts; ≤ 0 disables the scan |
| `idempotency_ttl` | `86400` | Seconds idempotency records are kept, decoupled from the task TTL |
| `metadata_index_keys` | `[]` | Whitelist of indexable `metadata` keys; querying an unregistered key raises `UnsupportedQueryError` |
| `error_traceback_max_bytes` | `4096` | Byte limit for the failure traceback written into `error_info`; 0 means no traceback |
| `running_persist_delay` | `0.0` | Delay before `RUNNING` is written to storage; must be 0 when the event store is enabled |
| `event_store` | `EventStoreConfig(enabled=False)` | Persistent event configuration, see below and [Reliable persistent events](../reliability/event-store.md) |
| `maintenance_enabled` | `True` | 1.9 master switch for maintenance tasks: terminal cleanup, wait-timeout scan and event pruning |
| `event_dispatcher_enabled` | `True` | 1.9 whether to start durable event consumer delivery |
| `startup_recovery_enabled` | `True` | 1.9 recover `PENDING` and abandoned `RUNNING` tasks at startup |
| `shutdown_drain_scope` | `"shared"` | 1.9 drain scope: `shared` waits for the shared queue to empty, `local` drains in-flight tasks only; invalid values raise `ValueError` at construction |
| `node_id` | Hostname | Node identifier; must be unique in a distributed deployment |

:::note

**The switches take effect since 1.0.8:** `enable_reclaimer` and `enable_heartbeat` now directly decide whether the reclaimer and heartbeat components are created, and they only apply when `storage_type="redis"` and `redis_url` is configured. Turning off the heartbeat also loses the node liveness view, and orphan reclamation is skipped.

:::

## SchedulerConfig

| Field | Default | Notes |
| --- | --- | --- |
| `storage_type` | `"memory"` | Shared with the underlying TaskPool |
| `sqlite_path` / `redis_url` | Same as TaskPoolConfig | Storage connection parameters |
| `sqlite_group_commit` / `sqlite_group_commit_max_batch` / `sqlite_group_commit_window_ms` | `False` / `16` / `1.0` | 1.14 SQLite group commit settings, passed through to the internal TaskPool |
| `blackboard_max_entries` | `None` | 1.14 Blackboard global entry cap, passed through to the internal TaskPool |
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
| `group_limits` / `group_limit_default` | `{}` / `None` | Group admission limits, passed through to the internal TaskPool |
| `strict_groups` / `rate_limit_defer_interval` | `False` / `0.05` | Strict group validation and the re-enqueue delay for tasks that were not admitted |
| `waiting_timeout` / `waiting_scan_interval` | `None` / `30.0` | Signal wait timeout and scan interval |
| `idempotency_ttl` / `metadata_index_keys` / `error_traceback_max_bytes` | `86400` / `[]` / `4096` | 1.7 idempotency record retention, metadata index whitelist and error traceback limit, passed to the internal TaskPool |
| `event_store` | `EventStoreConfig(enabled=False)` | Persistent event configuration, passed through to the internal TaskPool |
| `maintenance_enabled` / `event_dispatcher_enabled` / `startup_recovery_enabled` | `True` / `True` / `True` | 1.9 maintenance, event delivery and startup recovery switches, passed through to the internal TaskPool |
| `shutdown_drain_scope` | `"shared"` | 1.9 shutdown drain scope: `shared` / `local` |

:::warning

**Configuration is only passed down in part:** `TaskScheduler` passes storage, `worker_concurrency`, retries, checkpoint, 1.14 `blackboard_max_entries` and `sqlite_group_commit*`, progress write-back, group limits, waiting timeouts, the 1.7 idempotency / metadata index / error traceback fields, the 1.9 maintenance / recovery / drain fields, 1.11 per-task `RetryPolicy` parameters, the event store and event bus fields to the internal `TaskPool`, and sets the lock type according to the storage type. Prefetch, monitoring, `task_timeout`, queue capacity, dead letter and other parameters still require constructing `TaskPool` directly or modifying the underlying config; `SchedulerConfig` does not expose these fields today.

:::

## Group limits (1.5)

```python
from neotask import GroupLimit, TaskPoolConfig

config = TaskPoolConfig(
    group_limits={
        "llm": GroupLimit(max_concurrency=3, rate=60, per_seconds=60),
        "email": GroupLimit(max_concurrency=8),
    },
    group_limit_default=None,
    strict_groups=False,
)
pool.submit(data, group="llm")
```

| Field | Default | Notes |
| --- | --- | --- |
| `max_concurrency` | `None` | Maximum number of tasks from the same group executing concurrently |
| `rate` | `None` | Maximum number of starts per unit time |
| `per_seconds` | `1.0` | Rate window in seconds |
| `burst` | Equal to `rate` | Burst capacity |

When both dimensions are configured, both must be satisfied; `None` for both means no rate limiting. Admission is non-blocking: tasks that are not admitted are re-enqueued with a short delay and do not consume timeout or retry budget. For the full semantics see [Group limits and periodic deduplication](../concepts/group-limits.md).

## Persistent events (1.6)

```python
from neotask import EventStoreConfig, TaskPoolConfig

config = TaskPoolConfig.sqlite("/var/lib/neotask.db")
config.event_store = EventStoreConfig(
    enabled=True,
    persist_progress=False,
    max_total_events=1_000_000,
    delivery_max_attempts=5,
)
```

`EventStoreConfig` fields:

| Field | Default | Notes |
| --- | --- | --- |
| `enabled` | `False` | Master switch; when off no tables or keys are created and nothing extra is written |
| `persist_progress` | `False` | Whether `task.progress` is persisted |
| `terminal_retention_seconds` | `86400` | Lifecycle event retention period in seconds |
| `progress_retention_seconds` | `3600` | Progress event retention period in seconds |
| `max_total_events` | `1000000` | Total event limit per node |
| `max_events_per_task` | `1000` | Event count limit per task |
| `overflow_policy` | `"reject"` | Overflow policy: `reject` / `prune_terminal` |
| `prune_interval` | `60.0` | Periodic cleanup interval in seconds; ≤ 0 disables it |
| `prune_batch_size` | `1000` | Entries removed per cleanup batch |
| `delivery_poll_interval` | `0.5` | Consumer poll interval in seconds |
| `delivery_batch_size` | `100` | Entries fetched per poll |
| `delivery_max_attempts` | `5` | Maximum delivery attempts per event |
| `delivery_retry_base_seconds` | `1.0` | Exponential backoff base in seconds |
| `delivery_retry_max_seconds` | `300.0` | Backoff cap in seconds |
| `max_dead_letters` | `10000` | Event dead letter capacity |
| `dead_letter_retention_seconds` | `604800` | Dead letter retention period in seconds |

:::note

When the event store is enabled, `running_persist_delay` must be `0` (which is the default), otherwise constructing the configuration raises `ValueError`. SQLite / Redis keep events and consumer offsets across restarts; Memory can replay them only within the process. See [Reliable persistent events](../reliability/event-store.md) for details.

:::

## Production config preset (1.12) {#production-preset}

1.12 adds a `production()` factory to `TaskPoolConfig` and `SchedulerConfig` as an explicit production starting point:

```python
from neotask import SchedulerConfig, TaskPool, TaskPoolConfig

config = TaskPoolConfig.production("sqlite", sqlite_path="/var/lib/neotask.db")
redis_config = TaskPoolConfig.production(
    "redis", redis_url="redis://127.0.0.1:6379/0"
)  # sets lock_type="redis" automatically
durable = TaskPoolConfig.production(
    "sqlite", sqlite_path="/var/lib/neotask.db", durable_events=True
)
scheduler_config = SchedulerConfig.production(
    "sqlite", sqlite_path="/var/lib/neotask.db"
)

pool = TaskPool(executor=handle, config=config)
```

```python
TaskPoolConfig.production(
    storage, *, sqlite_path="/data/neotask.db", redis_url=None,
    node_id=None, durable_events=False,
)
SchedulerConfig.production(
    storage, *, sqlite_path="/data/neotask.db", redis_url=None,
    durable_events=False,
)
```

| Parameter | Notes |
| --- | --- |
| `storage` | Accepts only `"sqlite"` / `"redis"` (or the matching `StorageType`); passing memory or anything else raises `ValueError` |
| `sqlite_path` | SQLite path, default `"/data/neotask.db"`; an empty string raises `ValueError` |
| `redis_url` | Redis connection string; required when `storage="redis"` |
| `durable_events` | Defaults to `False`; `True` enables `EventStoreConfig(enabled=True)` and pins `running_persist_delay=0` |
| `node_id` | Only supported by `TaskPoolConfig.production`; when omitted, the `hostname-pid` auto-derivation is kept |

- The Redis preset in `TaskPoolConfig.production` also writes `lock_type="redis"`; `SchedulerConfig.production` handles the Redis lock when `TaskScheduler` assembles its internal config.
- The preset only covers storage, the Redis lock, the durable events switch and `running_persist_delay`; `worker_concurrency`, `max_retries`, `retry_delay`, `idempotency_ttl` and the rest keep their existing defaults and are not auto-tuned. Customize with `dataclasses.replace(config, ...)` or assignment.
- `durable_events=True` has noticeable write overhead (roughly halves SQLite throughput); enable it on demand. The preset does not change the existing `memory()` / `sqlite()` / `redis()` factories.

## Blackboard and SQLite group commit (1.14)

```python
from neotask import TaskPoolConfig

config = TaskPoolConfig.sqlite("/var/lib/neotask.db")
# Blackboard global LRU cap (across all scopes; applies to auto-created Memory/SQLite/Redis backends)
config.blackboard_max_entries = 10_000
# Optional SQLite group commit (off by default; enable with many concurrent submitters)
config.sqlite_group_commit = True
config.sqlite_group_commit_max_batch = 16
config.sqlite_group_commit_window_ms = 1.0
```

| Setting | When to use | Notes |
| --- | --- | --- |
| `blackboard_max_entries=None` | Unlimited by default | Set a positive integer (start around 1000–10000) to bound growth; ignored when a custom `blackboard_store` is injected |
| `sqlite_group_commit=False` | Per-transaction commits by default | Enable with many concurrent submitters, high `worker_concurrency` or durable events; transaction bodies must be replayable |
| `sqlite_group_commit_window_ms=1.0` | 1 ms merge window by default | Lower it or set `0` for low-concurrency serial submitters to avoid window overhead |

- Blackboard backend extras: Memory and SQLite are in the base package; the Redis backend needs `neotask[memory-redis]` (`neotask[memory-sqlite]` is an explicit alias); see [Shared context (Blackboard)](../concepts/blackboard.md).
- SQLite group commit can also be passed via `StorageConfig.sqlite(..., group_commit=True, group_commit_max_batch=16, group_commit_window_ms=1.0)`; `EngineConfig` exposes `sqlite_group_commit*` too.
- See [SQLite group commit](../reliability/sqlite-group-commit.md) for full semantics, benchmarks and failure isolation.

## Common presets

| Scenario | Configuration |
| --- | --- |
| Local development | `TaskPoolConfig.memory()` |
| Single-machine persistence | `TaskPoolConfig.sqlite("/var/lib/neotask.db")`; writes are already serialized, but a single writer is still recommended |
| Single-host heavy concurrent writes | SQLite + `sqlite_group_commit=True` (defaults `max_batch=16`, `window_ms=1.0`); transaction bodies must be replayable |
| Shared queue across nodes | `TaskPoolConfig.redis("redis://host:6379/0", node_id="worker-1")` |
| Production starting point (1.12) | `TaskPoolConfig.production("sqlite", sqlite_path=...)` or `production("redis", redis_url=...)`; optionally `durable_events=True` |
| Scheduled tasks | `SchedulerConfig.redis("redis://host:6379/0")` or `SchedulerConfig.sqlite(path)`; production can use `SchedulerConfig.production(...)` |
| Low-latency delayed tasks | `SchedulerConfig.high_performance()` (time wheel enabled) |

## Environment variables {#env-vars}

This version does not read environment variables; all configuration is passed in code. In containerized deployments, construct the configuration object explicitly in your startup script.

## Notes and best practices

- This version does not read environment variables — all configuration is passed in code; in containerized deployments construct the configuration object explicitly in the startup script instead of relying on injected environment variables.
- When constructing `TaskPoolConfig(storage_type="redis", ...)` by hand, `lock_type` still defaults to `"memory"`; multi-node deployments must set `"redis"` explicitly, or use `TaskPoolConfig.redis()` / `TaskPoolConfig.production("redis", ...)`.
- `production()` accepts only sqlite / redis and only covers storage, the Redis lock, the durable events switch and `running_persist_delay`; it is a starting point and does not lower concurrency or tune retries / TTL — customize other fields with `dataclasses.replace` or assignment.
- `durable_events=True` enables durable events and pins `running_persist_delay=0`, which has noticeable write overhead on SQLite (roughly halves throughput); enable it on demand.
- With the event store enabled, `running_persist_delay` must be 0, otherwise constructing the config raises `ValueError`.
- `priority_levels` is fixed at four levels in the current implementation; submissions raise `QueueFullError` when `queue_max_size` is full.
- `prefetch_size` also determines the local queue capacity (5×), and the remaining prefetch parameters are derived from it and cannot be set separately.
- Long tasks need a larger task-level `ttl` in addition to `task_timeout`; SQLite writes are serialized, so keep a single writer — evaluate `sqlite_group_commit` when many concurrent submitters exist.
- `blackboard_max_entries` must be a positive integer or `None` (rejects `bool`); `sqlite_group_commit_max_batch` must be ≥ 1 and `sqlite_group_commit_window_ms` must be a non-negative finite number; invalid values raise `ValueError` at config construction.
- When injecting a custom `blackboard_store`, manage capacity in the custom implementation; auto-created Blackboard backends follow the storage type (Memory / SQLite / Redis).
