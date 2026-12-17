---
title: "分布式部署"
description: "多节点共享队列、节点心跳、任务回收与 Redis 部署要求。"
slug: /distributed
sidebar_label: "分布式部署"
sidebar_position: 8
---

多节点部署使用 Redis 作为共享存储。所有节点消费同一个队列，没有主节点、选主或任务指派；任意节点都可以提交和执行任务。

## 使用场景

- 任务量超出单进程能力、需要水平扩展时，用共享的 Redis 队列让多节点对等消费。
- 需要节点宕机后任务被其他节点回收的容错能力，依赖心跳与回收器。
- 依赖 Redis 原子操作保证跨节点的唯一性（例如同一 `task_id` 只创建一次）。
- 只需要单机持久化、无跨节点需求时，用 SQLite 即可，无需引入 Redis。

## 前置条件

- 所有节点连接同一个 Redis 数据库，并设置唯一 `node_id`；
- 安装 `neotask[redis]`；
- 各节点代码与任务数据格式一致；
- 业务任务可安全重复执行。

```bash
pip install "neotask[redis]"
```

## 节点配置

```python
from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig(
    storage_type="redis",
    redis_url="redis://10.0.0.10:6379/0",
    node_id="worker-1",          # 每个节点必须唯一
    lock_type="redis",           # 跨节点互斥必须显式开启
    worker_concurrency=20,
    heartbeat_interval=5,
    heartbeat_timeout=20,
    reclaimer_interval=30,
)
pool = TaskPool(executor=handle, config=config)
pool.start()
```

:::warning

**手工配置默认仍是内存锁：**`TaskPoolConfig.redis()` 在 1.0.8 中会自动把 `lock_type` 设为 `"redis"`；但直接构造 `TaskPoolConfig(storage_type="redis", ...)` 时，`lock_type` 仍默认为 `"memory"`，任务锁只在进程内有效，无法阻止跨节点重复执行。

:::

## 运行方式

在每台机器启动相同进程即可。提交到任意节点的任务都会进入共享队列，由最先取到任务的节点执行。

```mermaid
flowchart TB
    R["Redis（共享状态）<br/>queue:priority · task:*<br/>neotask:nodes · lock:*"]
    W1["worker-1 · TaskPool"]
    W2["worker-2 · TaskPool"]
    R <--> W1
    R <--> W2
```

## 节点发现

| 能力 | 说明 |
| --- | --- |
| 注册 | 启动时写入 `neotask:node:{node_id}` 并加入 `neotask:nodes` |
| 心跳 | 默认每 5 秒刷新，键的过期时间为心跳超时的 2 倍 |
| 存活判定 | 超过 `heartbeat_timeout`（默认 20 秒）未刷新视为失联 |
| 查询 | `pool.get_active_nodes()` 返回节点 ID、主机名与进程号 |

```python
pool.get_active_nodes()
# [{"node_id": "worker-1", "hostname": "host-a", "pid": 1234}, ...]
```

## 无主架构

- `pool.is_leader()` 始终返回 `False`，不存在领导者；
- 任务不绑定提交节点，可能在任意节点执行；
- 节点宕机后，其运行中的任务由存活节点回收并重新入队；
- 队列只保证出队顺序，不保证跨节点完成顺序。

## 定时任务的多节点限制

`TaskScheduler` 没有选主或分布式去重。多个调度器实例注册相同周期任务时，每个实例都会按自己的时钟触发，导致重复执行。

- 周期任务只在一个调度器实例上注册；
- 或让周期任务本身具备幂等性，并在业务侧加分布式互斥；
- 仅需即时任务的节点使用 `TaskPool` 即可，不要启动 `TaskScheduler`。

## 分组限流的多节点口径

1.5 的分组并发与速率在**单节点**内统计：多节点共享 Redis 时，`max_concurrency` 与 `rate` 不会跨节点汇总，N 个节点相当于放大了 N 倍配额。需要全局配额时，在业务侧用 Redis 计数或分布式锁另行控制。

## 持久化事件与多节点（1.6）

Redis 后端下事件、消费者位点与死信都在共享键空间，因此：

- 任一节点都能查询其他节点写入的事件（`neotask events --storage redis` 同样直接读共享存储）；
- 消费者注册在每个进程内，**不跨节点分摊**：同一消费者名同时在两个进程运行会导致重复投递，必须为每个进程使用唯一名称；
- 进程重启后可用同一消费者名续读已提交位点，但不要同时启动两个同名消费者；
- 1.6 不提供消费者组、租约或自动故障转移；节点宕机后其消费者停止推进，需要由新进程接管该消费者名。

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

## 扩缩容

| 操作 | 步骤 |
| --- | --- |
| 扩容 | 启动新节点并设置新的 `node_id`；自动开始消费共享队列 |
| 缩容 | 调用 `shutdown(graceful=True)`，等待队列清空后退出 |
| 强制下线 | 直接终止进程；心跳超时后其他节点回收其任务 |

:::note

**相关页面：**[故障恢复](../reliability/failure-recovery.md) · [分布式锁](../reliability/distributed-lock.md) · [持久化存储](./persistence.md)

:::

## 注意事项与建议

- 手工构造 `TaskPoolConfig(storage_type="redis", ...)` 时 `lock_type` 默认仍为 `"memory"`，跨节点互斥必须显式设为 `"redis"`，否则任务锁只在进程内有效。
- 所有节点必须连接同一个 Redis 数据库并使用唯一 `node_id`，且各节点代码与任务数据格式保持一致。
- 业务任务需可安全重复执行：无主架构下任务不在提交节点执行，节点宕机后由其他节点回收重跑，只保证至少一次语义。
- `TaskScheduler` 没有选主或分布式去重：周期任务只在一个调度器实例注册，或保证幂等并加分布式互斥；只需即时任务的节点不要启动 `TaskScheduler`。
- 分组并发与速率是单节点口径，N 个节点相当于放大了 N 倍配额；需要全局配额时在业务侧用 Redis 计数或分布式锁另行控制。
- 持久化事件的消费者按进程注册、不跨节点分摊：每个进程需使用唯一消费者名，进程重启后可续读已提交位点，但不要同时启动两个同名消费者。
