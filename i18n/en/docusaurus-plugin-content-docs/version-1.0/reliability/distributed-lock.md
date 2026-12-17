---
title: "Distributed locks"
description: "Task-level mutex locks, TTL, watchdog renewal, and manual locking APIs."
slug: /distributed-lock
sidebar_label: "Distributed locks"
sidebar_position: 5
---

Task locks keep the same task from running on several nodes at once. The default is an in-memory lock that works only within a process; cross-node mutual exclusion requires the Redis lock.

## Use cases

- Prevent the same task from running on several nodes when multiple nodes share Redis: workers acquire and release the task lock automatically.
- Use `acquire_lock()` / `release_lock()` for manual mutual exclusion around business critical sections such as report generation.
- Diagnose renewal failures, lock loss or `stale_fence` through `get_metrics()["lock_metrics"]`, Prometheus counters and `failure_reason`.

## Enable

```python
from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig(
    storage_type="redis",
    redis_url="redis://10.0.0.10:6379/0",
    node_id="worker-1",
    lock_type="redis",       # key: explicitly enable cross-node locks
    lock_timeout=30,
)
pool = TaskPool(executor=handle, config=config)
```

:::warning

**Default-value trap:** `TaskPoolConfig.redis()` turns on both Redis storage and the Redis lock, but when you build `TaskPoolConfig(storage_type="redis", ...)` by hand, `lock_type` still defaults to `"memory"`. A multi-node deployment that does not use the factory method must set `lock_type="redis"` explicitly.

:::

## Automatic locking

The worker acquires the lock automatically before running each task, using the key `lock:task:{task_id}` (`RedisLock` prefix `lock:`), and releases it when the task ends.

| Property | Behavior |
| --- | --- |
| TTL | Automatic Redis locks use a fixed 30 seconds; an in-memory lock is treated as held until release on the worker path and no longer expires by TTL |
| Renewal | The Redis lock watchdog renews every `TTL × 0.3` (minimum 0.5 seconds); in-memory locks do not start a watchdog |
| Renewal failure | Transient errors, a missing key and an owner mismatch are distinguished; transient errors are retried with backoff inside the remaining TTL budget |
| Lock loss | The worker aborts execution and the task records `lock_lost` / `lock_lost_uncertain` as the failure reason |
| Release | A Lua script checks the owner before deleting, so another holder's lock is never removed |
| Acquisition failure | This run is skipped and the task stays `pending` |

The lock is acquired when the task starts and released when it ends; it does not cover the queueing phase. So the same task never starts on two workers at once, but duplicate execution after an execution timeout or a lost node is still possible, and business code must be idempotent.

## Lock loss and fencing (1.7.1)

Since 1.7.1 the Redis lock no longer treats "key expired" and "owner mismatch" as the same failure:

- **Missing key**: a safe regrab is only allowed once the key is confirmed expired and nobody holds it.
- **Owner mismatch**: the lock has been taken over by another executor, so it is never regrabbed; the watchdog immediately declares the lease lost.
- **Transient errors**: retried with a short backoff inside the remaining TTL budget instead of waiting for the next full renewal cycle.

After a lock loss the worker no longer runs to a normal completion; it aborts the current execution and records `lock_lost` or `lock_lost_uncertain`. The Redis lock value becomes `{owner}:{fence}`, where `fence` comes from a global `INCR neotask:lock-fence`; `Task.lock_fence` is written in `start_task`, and `complete_task` / `fail_task` / `prepare_retry` perform a CAS against the fence held by the executor. Terminal writes from an old executor are discarded and counted as `stale_fence`, so they never overwrite the new executor's task record.

| Observation | Location |
| --- | --- |
| Renewal failures (`transient` / `missing` / `mismatch`), regrabs, lock losses, `stale_fence` | `get_metrics()["lock_metrics"]` |
| Prometheus counters | `neotask_lock_*` |
| Failure reason | `failure_reason`: `lock_lost` / `lock_lost_uncertain` |

## Manual locking

```python
if pool.acquire_lock("report-2026-10", ttl=60):
    try:
        generate_report()
    finally:
        pool.release_lock("report-2026-10")
```

| Method | Notes |
| --- | --- |
| `acquire_lock(task_id, ttl=30)` | Acquires the `task:{task_id}` lock and returns whether it succeeded |
| `release_lock(task_id)` | Releases the lock held by this instance |

Manual locks and automatic task locks share one namespace. Do not use the ID of a running task as a manual lock key, or you will contend with the worker.

## Implementation details

| Step | Implementation |
| --- | --- |
| Acquire | A single Lua script: a global `INCR` generates the fence, then `SET key {owner}:{fence} NX EX ttl` |
| Release | Lua: `DEL` only if the value equals the current token |
| Renewal | Lua: `EXPIRE` only if the value equals the current token |
| owner | A random UUID generated per lock instance and kept in-process |
| Fence guard | `Task.lock_fence` is written together with the state; terminal and retry writes are CAS-guarded by the fence, and writes from an old executor are discarded |

:::note

**Not reentrant:** Acquiring the same lock again from the same instance fails. If you need reentrancy, merge the critical sections in business code rather than calling `acquire_lock()` repeatedly.

:::

## Correctness boundaries

- A lock guarantees "one holder at a time", not "executed exactly once". Execution timeouts, process pauses (GC, container freeze) and network partitions can all cause duplicate execution.
- The watchdog can renew only while its process is alive; after the process is killed the lock expires within the TTL.
- A fencing token can reject terminal writes from an old executor, but it cannot roll back side effects that already happened; business code must still be idempotent by its own business key.
- A Redis primary/replica failover can drop lock writes that were not yet replicated. Strong consistency needs additional mechanisms such as Redis Cluster/Redlock, which this version does not include.
- If the lock TTL does not match task duration, a long task can lose its lock while still running. Automatic Redis locks use a fixed 30 seconds with continuous renewal; manual locks need a `ttl` you set high enough.

## Notes and best practices

- When constructing `TaskPoolConfig(storage_type="redis", ...)` by hand, `lock_type` still defaults to `"memory"`; multi-node deployments must set `lock_type="redis"` explicitly or use `TaskPoolConfig.redis()`.
- A lock guarantees one holder at a time, not exactly-once execution; execution timeouts, process pauses or network partitions can still cause duplicate runs, so business code must be idempotent.
- Locks are non-reentrant: re-acquiring the same lock in one instance fails, so merge critical sections in the business layer when you need reentrancy.
- Manual locks share the namespace with automatic task locks; never use a running task's ID as a manual lock key or you will contend with the worker.
- After a process is killed its lock expires only after the TTL, and the watchdog can only renew while the process is alive; set a large enough `ttl` for manual locks.
- A fencing token can reject terminal writes from an old executor but cannot roll back side effects that already happened; a Redis primary/replica failover can drop unreplicated lock writes, so strong consistency needs extra mechanisms.
