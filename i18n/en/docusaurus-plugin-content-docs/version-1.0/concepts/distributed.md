---
title: "Distributed deployment"
description: "Shared queues, node heartbeats, task reclaim, and Redis requirements."
slug: /distributed
sidebar_label: "Distributed deployment"
sidebar_position: 8
---

Multi-node deployments use Redis as shared storage. All nodes consume the same queue, with no primary node, leader election or task assignment; any node can submit and execute tasks.

## Use cases

- Scale out when one process cannot keep up, via a shared Redis queue consumed by peer nodes.
- Reclaim tasks from a crashed node through heartbeats and the reclaimer.
- Rely on Redis atomic operations for cross-node guarantees such as creating one `task_id` once.
- Stay on SQLite for single-host persistence when there is no cross-node requirement.

## Prerequisites

- All nodes connect to the same Redis database and set a unique `node_id`;
- install `neotask[redis]`;
- the code and task data format are identical on every node;
- business tasks can be safely executed more than once.

```bash
pip install "neotask[redis]"
```

## Node configuration

```python
from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig(
    storage_type="redis",
    redis_url="redis://10.0.0.10:6379/0",
    node_id="worker-1",          # must be unique per node
    lock_type="redis",           # cross-node mutual exclusion must be enabled explicitly
    worker_concurrency=20,
    heartbeat_interval=5,
    heartbeat_timeout=20,
    reclaimer_interval=30,
)
pool = TaskPool(executor=handle, config=config)
pool.start()
```

:::warning

**Hand-built configs still default to the in-memory lock:** `TaskPoolConfig.redis()` sets `lock_type` to `"redis"` automatically in 1.0.8, but when you construct `TaskPoolConfig(storage_type="redis", ...)` directly, `lock_type` still defaults to `"memory"` and the task lock is valid only inside the process, so it cannot prevent duplicate execution across nodes.

:::

## How it runs

Start the same process on every machine. A task submitted to any node enters the shared queue and is executed by whichever node picks it up first.

```mermaid
flowchart TB
    R["Redis (shared state)<br/>queue:priority · task:*<br/>neotask:nodes · lock:*"]
    W1["worker-1 · TaskPool"]
    W2["worker-2 · TaskPool"]
    R <--> W1
    R <--> W2
```

## Node discovery

| Capability | Description |
| --- | --- |
| Registration | Writes `neotask:node:{node_id}` at startup and joins `neotask:nodes` |
| Heartbeat | Refreshed every 5 seconds by default; the key expires at twice the heartbeat timeout |
| Liveness | No refresh for longer than `heartbeat_timeout` (20 seconds by default) marks the node as unreachable |
| Query | `pool.get_active_nodes()` returns node ID, hostname and process ID |

```python
pool.get_active_nodes()
# [{"node_id": "worker-1", "hostname": "host-a", "pid": 1234}, ...]
```

## Leaderless architecture

- `pool.is_leader()` always returns `False`; there is no leader;
- tasks are not bound to the submitting node and may execute on any node;
- when a node goes down, its running tasks are reclaimed by surviving nodes and re-enqueued;
- the queue guarantees dequeue order only, not completion order across nodes.

## Multi-node limits for scheduled tasks

`TaskScheduler` has no leader election or distributed deduplication. When several scheduler instances register the same periodic task, each instance fires it on its own clock, producing duplicate executions.

- Register periodic tasks on a single scheduler instance;
- or make the periodic task itself idempotent and add distributed mutual exclusion on the application side;
- nodes that only need immediate tasks can use `TaskPool` alone and should not start `TaskScheduler`.

## Multi-node group limits

The group concurrency and rate limits added in 1.5 are counted **per node**: when multiple nodes share Redis, `max_concurrency` and `rate` are not aggregated across nodes, so N nodes multiply the quota by N. When you need a global quota, control it separately on the application side with Redis counters or distributed locks.

## Durable events and multiple nodes (1.6)

On the Redis backend, events, consumer offsets and dead letters all live in the shared key space, therefore:

- any node can query events written by other nodes (`neotask events --storage redis` likewise reads the shared storage directly);
- consumers are registered inside each process and are **not sharded across nodes**: running the same consumer name in two processes at once causes duplicate delivery, so every process must use a unique name;
- after a restart a process can resume reading from the committed offset under the same consumer name, but two consumers with the same name must not run at the same time;
- 1.6 provides no consumer groups, leases or automatic failover; when a node goes down its consumers stop advancing, and a new process must take over that consumer name.

```python
import os
from neotask import EventStoreConfig, TaskPoolConfig

config = TaskPoolConfig.redis("redis://10.0.0.10:6379/0", node_id="worker-1")
config.event_store = EventStoreConfig(enabled=True)

pool = TaskPool(executor=handle, config=config)
pool.register_event_consumer(
    f"billing-{os.getpid()}", billing_handler, start_from="earliest"
)
```

## Scaling

| Operation | Steps |
| --- | --- |
| Scale out | Start a new node with a new `node_id`; it begins consuming the shared queue automatically |
| Scale in | Call `shutdown(graceful=True)` and exit after the queue drains |
| Forced removal | Terminate the process directly; other nodes reclaim its tasks once the heartbeat times out |

:::note

**Related pages:** [Failure recovery](../reliability/failure-recovery.md) · [Distributed locks](../reliability/distributed-lock.md) · [Persistence](./persistence.md)

:::

## Notes and best practices

- When constructing `TaskPoolConfig(storage_type="redis", ...)` by hand, `lock_type` still defaults to `"memory"`; set it to `"redis"` explicitly for cross-node mutual exclusion, otherwise task locks are process-local only.
- All nodes must connect to the same Redis database and use a unique `node_id`, and must run matching code and task data formats.
- Business tasks must be safe to run more than once: in the leaderless architecture a task may run on any node, and after a node crashes other nodes reclaim and re-run its tasks, with at-least-once semantics only.
- `TaskScheduler` has no leader election or distributed deduplication: register periodic tasks on one scheduler instance, or make them idempotent with a distributed mutex; nodes that only need immediate tasks should not start `TaskScheduler`.
- Group concurrency and rate limits are per-node: N nodes multiply the quota by N; use Redis counters or a distributed lock in the business layer when you need a global quota.
- Durable event consumers are registered per process and are not sharded across nodes: give each process a unique consumer name, and after a restart resume with the same name but never run two consumers with that name at once.
