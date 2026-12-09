---
title: "架构概览"
description: "TaskPool、TaskScheduler 与队列、Worker、存储层的组件关系。"
slug: /architecture
sidebar_label: "架构概览"
sidebar_position: 1
---

NeoTask 采用 Facade 结构：对外只有 `TaskPool` 与 `TaskScheduler`，内部按职责拆分为分发、队列、执行、生命周期、事件与存储组件。所有节点对等，不依赖调度中心。

## 组件关系

```
TaskPool / TaskScheduler
        │
        ├── TaskDispatcher ──────► QueueScheduler
        │                              ├── PriorityQueue（4 级）
        │                              └── DelayedQueue（最小堆）
        │
        ├── WorkerPool ──────────► Executor（async / thread / process / class）
        │      ├── Prefetcher
        │      └── Supervisor
        │
        ├── TaskLifecycleManager ─► TaskRepository / QueueRepository /
        │                            CheckpointRepository
        ├── EventBus ─────────────► on_created / started / completed / failed /
        │                            cancelled / progress / reclaimed /
        │                            checkpointed / cost_reported
        ├── MemoryContextStore ───► Blackboard（仅 memory 后端）
        ├── LockManager ──────────► MemoryLock / RedisLock + WatchDog
        │
        └── Redis 模式附加组件
               ├── NodeManager
               ├── HeartbeatManager
               ├── TaskReclaimer
               ├── DeadLetterQueue
               └── Coordinator
```

| 组件 | 职责 |
| --- | --- |
| `TaskDispatcher` | 创建任务记录并写入优先队列或延时队列 |
| `QueueScheduler` | 统一入队、出队、暂停、清空；延时到期后提升到优先队列 |
| `WorkerPool` | 按 `worker_concurrency` 消费任务；预取由本地队列消费进度驱动，空闲时由入队事件唤醒 |
| `TaskLifecycleManager` | 维护状态机、结果、进度与等待者通知；周期清理过期终态任务 |
| `TaskRepository` | 任务记录持久化；Memory / SQLite / Redis 三种实现 |
| `CheckpointRepository` | 保存任务中间状态，按版本裁剪；Memory / SQLite / Redis 三种实现，供自动重试与手动重试恢复 |
| `MemoryContextStore` | 进程内 Blackboard 键值空间；仅 memory 存储后端创建 |
| `EventBus` | 异步事件队列；可选有界丢弃、慢回调告警，派发不阻塞任务主链路 |
| `TaskReclaimer` | 仅 Redis 模式：回收超时、孤儿任务与僵尸锁 |

## 任务执行路径

1. 调用 `submit()` 或 `submit_async()`，`TaskDispatcher` 创建 `PENDING` 任务并写入存储。
2. `QueueScheduler` 将任务放入优先队列；`delay > 0` 时先进入延时队列，并唤醒等待中的消费者。
3. `WorkerPool` 出队并将任务置为 `RUNNING`，获取任务锁后绑定 checkpoint、成本与失败登记上下文，再调用执行器。
4. 执行完成写入 `SUCCESS` / `FAILED`，把事件投递到 EventBus 并唤醒 `wait_for_result()`；业务失败按 `failure_reason` 定稿，执行耗时与成本写入任务记录。
5. 失败且未超过 `max_retries` 时重置为 `PENDING`，注入最近 checkpoint，按线性延迟重新入队。

:::note

**执行上下文：**checkpoint、成本与业务失败登记都通过 contextvars 绑定到单次执行。异步与线程执行器可直接使用模块级函数；进程执行器运行在独立进程中，拿不到这些上下文，需要在父进程调用 `pool.save_checkpoint()`、`pool.report_cost()` 或 `pool.report_failure()`。

:::

## 事件驱动与背压

Worker 不再按固定间隔轮询队列：本地队列见底时预取器立即补货，共享队列为空时等待入队通知。1.2.1 起预取空队列不再叠加指数退避，稀疏任务延迟为 1.1–2.2 ms（关闭预取）。EventBus 同样使用后台队列，任务线程只负责投递，不等待订阅者处理完成。

| 字段 | 行为 |
| --- | --- |
| `event_queue_max_size` | `None` 为无界；设为正整数后队列满会丢弃新事件并累加 `dropped_events` |
| `event_overflow_policy` | 当前仅支持 `"drop"`，其他值在构造时抛 `ValueError` |
| `event_slow_handler_threshold` | 单个回调耗时超过阈值时累加 `slow_handler_calls` 并输出告警 |

有界队列保护内存，但会牺牲事件完整性；需要完整审计时保持无界，并确保订阅者不在回调中执行阻塞操作。运行状态可通过 `pool.event_bus.get_stats()` 读取。

## 三种部署形态

| 形态 | 存储 | 适用场景 | 限制 |
| --- | --- | --- | --- |
| 单进程嵌入 | memory | 脚本、测试、短生命周期服务 | 进程退出即丢失 |
| 单机持久化 | SQLite | 低频、单写入者、需要本地持久化 | 写入已串行化；多 Worker 可用但吞吐随并发增加下降 |
| 多节点对等 | Redis | 水平扩展、共享队列、故障回收 | 需要 Redis，且节点 ID 必须唯一 |

## 去中心化边界

Redis 模式下所有节点消费同一个队列，没有主节点、选主或任务指派。节点通过心跳登记存活状态，任务由任意空闲节点抢占执行。因此：

- `TaskPool.is_leader()` 固定返回 `False`；
- 任务不保证在提交节点执行；
- 节点宕机后，其 `RUNNING` 任务由其他节点的回收器接手；
- 执行顺序只保证队列的出队顺序，不保证跨节点的完成顺序。

## 执行器选择

| 执行器 | 实现 | 说明 |
| --- | --- | --- |
| AsyncExecutor | 直接 `await` | 默认；同步函数会被包装为异步调用，仍运行在事件循环线程 |
| ThreadExecutor | 线程池 | 适合阻塞 IO；支持 `report_progress_sync()`、`save_checkpoint_sync()` 与成本/失败上报 |
| ProcessExecutor | 进程池 | 适合 CPU 密集任务；不支持进度上报，也拿不到 checkpoint、成本与业务失败上下文 |
| ClassExecutor | 调用对象 `execute()` | 适合带状态的服务对象 |

:::note

**相关页面：**[任务生命周期](./task-lifecycle.md) · [优先级队列](./priority-queue.md) · [分布式部署](./distributed.md) · [持久化存储](./persistence.md)

:::
