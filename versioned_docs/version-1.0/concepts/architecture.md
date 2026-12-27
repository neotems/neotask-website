---
title: "架构概览"
description: "TaskPool、TaskScheduler 与队列、Worker、存储层的组件关系，含 1.12–1.14 等待、流式回收、预算护栏、重试分类与本地数字员工底座。"
slug: /architecture
sidebar_label: "架构概览"
sidebar_position: 1
---

NeoTask 采用 Facade 结构：对外只有 `TaskPool` 与 `TaskScheduler`，内部按职责拆分为分发、队列、执行、生命周期、事件与存储组件。所有节点对等，不依赖调度中心。

## 使用场景

- 在选型或评审阶段快速了解组件边界与数据流，确认一次提交到完成会经过哪些组件。
- 选择存储后端、执行器类型或部署形态时，对照组件职责与能力表做取舍。
- 排查任务卡住、事件未送达或节点回收等问题时，定位问题落在分发、队列、Worker、生命周期还是存储层。
- 扩展执行方式（自定义执行器）或向智能体宿主暴露只读视图前，了解扩展点与版本边界。

## 组件关系

```mermaid
flowchart LR
    TP["TaskPool / TaskScheduler"]
    TD["TaskDispatcher"]
    QS["QueueScheduler<br/>PriorityQueue · DelayedQueue<br/>4 级优先级 · 最小堆"]
    WP["WorkerPool<br/>Executor · Prefetcher · Supervisor<br/>async / thread / process / class"]
    LM["TaskLifecycleManager<br/>Task / Queue / Checkpoint<br/>Repository"]
    EB["EventBus<br/>on_created · started · completed<br/>failed · cancelled · progress<br/>reclaimed · checkpointed · cost_reported<br/>evaluation_reported（1.14）"]
    DE["EventRepository + DurableEventDispatcher<br/>sequence · 消费者位点 · 死信（1.6）"]
    CO["事件消费者<br/>handler(record) · 至少一次"]
    BB["BlackboardStore（1.14）<br/>Memory / SQLite / Redis<br/>scope · TTL · max_entries LRU"]
    AN["contrib.analytics<br/>只读质量报表（1.14）"]
    LK["LockManager<br/>MemoryLock / RedisLock<br/>+ WatchDog"]
    RD["Redis 模式附加组件<br/>NodeManager · HeartbeatManager<br/>TaskReclaimer · DeadLetterQueue<br/>Coordinator"]
    TP --> TD
    TD --> QS
    TP --> WP
    WP --> LM
    LM -. "同事务写入" .-> DE
    LM --> EB
    DE --> CO
    DE -. "只读消费" .-> AN
    TP --> EB
    TP --> DE
    TP --> BB
    TP --> LK
    TP --> RD
```

| 组件 | 职责 |
| --- | --- |
| `TaskDispatcher` | 创建任务记录并写入优先队列或延时队列 |
| `QueueScheduler` | 统一入队、出队、暂停、清空；延时到期后提升到优先队列 |
| `WorkerPool` | 按 `worker_concurrency` 消费任务；预取由本地队列消费进度驱动，空闲时由入队事件唤醒 |
| `TaskLifecycleManager` | 维护状态机、结果、进度与等待者通知；周期清理过期终态任务 |
| `TaskRepository` | 任务记录持久化；Memory / SQLite / Redis 三种实现 |
| `CheckpointRepository` | 保存任务中间状态，按版本裁剪并支持历史读取 / 截断（1.14 回退）；Memory / SQLite / Redis 三种实现，供自动重试、手动重试与回退恢复 |
| `EventRepository` | 1.6 持久化事件仓储：分配 `sequence`、查询、裁剪与死信；可选的第四类存储组件；1.14 起 `task.cost_reported` 随成本写入同事务持久化 |
| `DurableEventDispatcher` | 1.6 按消费者位点拉取并投递事件，失败重试后进入事件死信 |
| `BlackboardStore` | 1.14 统一共享上下文端口：Memory / SQLite / Redis 三实现；支持 scope、TTL、`max_entries` LRU 与自定义注入 |
| `contrib.analytics` | 1.14 只读质量报表：消费持久化事件，按 `task_type` / `session` / `group` 聚合成功率、重试率与成本；不写事件、不推进位点 |
| `EventBus` | 异步事件队列；可选有界丢弃、慢回调告警，派发不阻塞任务主链路；1.14 新增 `task.evaluation_reported` |
| `TaskReclaimer` | 仅 Redis 模式：回收超时、孤儿任务与僵尸锁 |

## 1.8–1.9 执行扩展与单机多进程

1.8 起执行器可替换，1.9 增加单机多进程运行形态：

| 能力 | 说明 |
| --- | --- |
| 自定义执行器（1.8） | 实现 `TaskExecutor.execute_with_progress()`，通过 `neotask.executors` entry-point 或注册表接入；详见 [自定义执行器](./custom-executor.md) |
| `executor_options`（1.8） | 构造期与逐任务不透明 JSON（≤ 64 KiB），经三后端与 Worker 原样透传 |
| 系统内部优先级（1.9） | 保留带 `-8..-1` 只影响队列顺序，公开优先级仍为 `0–3`；详见 [优先级队列](./priority-queue.md) |
| `neotask worker`（1.9） | 单机一个 control + N 个 worker 共享 Redis；仅单机多进程，详见 [部署指南](../start/deployment.md#multiprocess) |
| 运维入口（1.9） | `diagnose`、`deadletters`、`backup/restore/migrate`、`storage compact`；详见 [运维与诊断](../reference/operations.md) |

## v1.10 嵌入与运维视角

在原有执行链路上，1.10 增加了面向智能体宿主的只读视图与上下文：

| 能力 | 说明 |
| --- | --- |
| `TaskContext` / `current_task()` | `WorkerPool` 在 handler 前后绑定 ContextVar；async/thread 可见，process 不跨进程 |
| 进度子步骤 | `report_progress(..., step, total_steps)` 写入任务记录并随 `task.progress` 发布 |
| `snapshot()` | 只读聚合计数，供智能体/UI 展示；不加载任务实体 |
| `rate_limit_key` | `group` 的 API 别名，仍使用进程内 `GroupLimit` |
| `cluster status` / `/deadletters` | 只读节点摘要与事件死信视图；不做跨节点控制面 |

## v1.11 依赖与执行策略

| 能力 | 说明 |
| --- | --- |
| 单父依赖 | `parent_trigger="success"` 的子任务先落库不入队；父成功由 `DependencyManager` 释放 |
| 失败传播 | 父失败 / 取消 / 缺失写入 `PARENT_FAILED` / `PARENT_CANCELLED` / `PARENT_MISSING` |
| 启动补偿 | `reconcile()` 处理父已终态未释放、缺失父与崩溃窗口；终态清理跳过未收口父任务 |
| 链式提交 | `submit_chain()` 复用同一机制；可选注入 `data["__parent_result__"]` |
| 重试策略 | `RetryPolicy` 统一 fixed / linear / exponential 与 `max_delay`，worker 与 reclaimer 共用 |
| 解释与重排 | `explain_task()` 生成只读诊断；`update_priority()` 先字段 CAS，再重排即时/延迟队列 |

依赖释放与传播通过共享存储完成，单机多进程 Redis 下自然生效；不提供跨主机依赖。

## v1.12–v1.13 等待、预算与失败分类

| 能力 | 说明 |
| --- | --- |
| 生产预设（1.12） | `TaskPoolConfig.production()` / `SchedulerConfig.production()` 仅接受 sqlite / redis，Redis 写 `lock_type="redis"`，可选 `durable_events` |
| 等待核心（1.12） | `core/wait.py` 共享 `wait_all` / `wait_any`；本地由 `FutureManager` 完成通知唤醒，Redis 保留 0.05s 跨进程回查 |
| 流式回收（1.13） | `iter_results_async()` / `as_completed()` 按完成顺序产出结果视图，复用同一等待核心与完成监听器 |
| 批量读取（1.13） | 仓储内部 `get_many()`：memory 直查、SQLite 分块 `IN`、Redis 分块 `MGET`（每批 500），供等待回查复用 |
| 预算护栏（1.13） | 任务级 `max_cost` / `max_tokens` 在 `TaskLifecycleManager.apply_cost()` 单点判定，越界以 `BUDGET_EXCEEDED` 非重试终结 |
| 重试分类（1.13） | `NonRetryableError` 零重试零死信；`report_failure(..., retryable=True)` 走既有重试 / 死信链路 |

等待与流式回收只观察终态，不改变任务状态；预算护栏是协作式的，只在成本上报或任务收尾落库时生效，不中断在途执行。

## v1.14 本地数字员工底座

| 能力 | 说明 |
| --- | --- |
| Blackboard 三后端 | `BlackboardStore` 端口统一 Memory / SQLite / Redis 实现；`context_*` 支持 `scope` / `ttl` / `blackboard_max_entries`，可注入自定义 store |
| Session 维度 | 任务可选 `session_id`，贯穿提交、结构化查询、成本与评估聚合；不自动绑定 Blackboard，约定用 `scope=f"session:{session_id}"` 配合 |
| Evals | `report_evaluation` 写入最新 `{score, labels, evaluator}` 并发布 `task.evaluation_reported`；`get_evaluation_summary` 聚合；不解释分数、不改调度 |
| 只读 Analytics | `neotask.contrib.analytics.build_quality_report` 与 `neotask analytics` 只读消费持久化事件，输出 `cold_start` 标记与多维质量指标 |
| Checkpoint 历史与回退 | `load_checkpoint(version=...)` / `list_checkpoints()` / `rollback_checkpoint()`：终态回退、截断高版本并记录回退原因 |
| SQLite 组提交 | 可选的 `run_transaction` 合并提交（默认关闭）；批内失败整批回滚并按序逐条重放，不改变语义与单写入者边界 |

上述能力均为 1.x 兼容增量，不新增核心任务状态或错误码；Blackboard / Session / Evals / Analytics / 组提交的完整语义见对应专题页。

## 任务执行路径

1. 调用 `submit()` 或 `submit_async()`，`TaskDispatcher` 创建 `PENDING` 任务并写入存储。
2. `QueueScheduler` 将任务放入优先队列；`delay > 0` 时先进入延时队列，并唤醒等待中的消费者。
3. `WorkerPool` 出队并将任务置为 `RUNNING`，获取任务锁后绑定 checkpoint、成本与失败登记上下文，再调用执行器。
4. 任务调用 `wait_for_signal()` 时转 `waiting`：释放并发槽位并中止本次执行，等待 `signal()` 重新入队。
5. 执行完成写入 `SUCCESS` / `FAILED`：启用持久化事件时，状态与事件在同一事务内提交；随后把事件投递到 EventBus 并唤醒 `wait_for_result()`。业务失败按 `failure_reason` 定稿，执行耗时与成本写入任务记录。
6. 失败且未超过 `max_retries` 时重置为 `PENDING`，注入最近 checkpoint，按 `RetryPolicy`（默认线性）计算延迟后重新入队。

:::note

**执行上下文**：checkpoint、成本与业务失败登记都通过 contextvars 绑定到单次执行。异步与线程执行器可直接使用模块级函数；进程执行器运行在独立进程中，拿不到这些上下文，需要在父进程调用 `pool.save_checkpoint()`、`pool.report_cost()` 或 `pool.report_failure()`。

:::

## 事件驱动与背压

Worker 不再按固定间隔轮询队列：本地队列见底时预取器立即补货，共享队列为空时等待入队通知。1.2.1 起预取空队列不再叠加指数退避，稀疏任务延迟为 1.1–2.2 ms（关闭预取）。EventBus 同样使用后台队列，任务线程只负责投递，不等待订阅者处理完成。

| 字段 | 行为 |
| --- | --- |
| `event_queue_max_size` | `None` 为无界；设为正整数后队列满会丢弃新事件并累加 `dropped_events` |
| `event_overflow_policy` | 当前仅支持 `"drop"`，其他值在构造时抛 `ValueError` |
| `event_slow_handler_threshold` | 单个回调耗时超过阈值时累加 `slow_handler_calls` 并输出告警 |

有界队列保护内存，但会牺牲事件完整性；需要完整审计时保持无界，并确保订阅者不在回调中执行阻塞操作。运行状态可通过 `pool.event_bus.get_stats()` 读取。

## 持久化事件层（1.6）

启用 `event_store` 后，生命周期组件在提交状态时同时写入事件记录：Memory 共享同一把锁，SQLite 走同一 `run_transaction`，Redis 内嵌在同一条 Lua 脚本中。因此状态与事件要么都成功，要么都回滚。

- `EventRepository` 负责序号分配、查询、裁剪与死信；序号在单节点内全局单调。
- `DurableEventDispatcher` 为每个注册消费者维护位点，轮询拉取并按 `sequence` 串行投递；失败按指数退避重试，超限转入死信。
- 持久化事件与 EventBus 并行存在，互不转发：EventBus 管实时通知，EventRepository 管重放与审计。
- 事件是节点本地的：不做跨节点转发，多进程共享 SQLite / Redis 时必须使用不同消费者名。

详见 [可靠持久化事件](../reliability/event-store.md)。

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
| 自定义执行器（1.8） | 实现 `execute_with_progress()` 并注册 | 适合接入宿主运行时或沙箱协议，见 [自定义执行器](./custom-executor.md) |

:::note

**相关页面：**[任务生命周期](./task-lifecycle.md) · [优先级队列](./priority-queue.md) · [分布式部署](./distributed.md) · [持久化存储](./persistence.md) · [共享上下文 Blackboard](./blackboard.md) · [只读质量报表](../reliability/analytics.md)

:::

## 注意事项与建议

- 所有节点对等，没有主节点或选主：不要依赖 `TaskPool.is_leader()` 做调度决策，排序只保证出队顺序，不保证跨节点完成顺序。
- 执行上下文通过 contextvars 绑定到单次执行；进程执行器拿不到 checkpoint、成本、预算快照与业务失败上下文，需由父进程代为上报（`pool.report_cost` / `pool.report_failure`）。
- 1.13 预算护栏是协作式的，只在成本上报或任务收尾落库时判定，不中断在途调用；等待与流式回收只观察终态，超时不会取消任务。
- 需要完整事件审计时保持 `event_queue_max_size=None`，并避免在订阅者回调中阻塞；有界队列会丢弃新事件。
- 持久化事件是节点本地的：多进程共享 SQLite / Redis 时各进程使用不同消费者名，不做跨节点转发。
- 依赖释放与传播依赖共享存储，只在同存储内生效，不提供跨主机依赖。
- 选型时留意三种部署形态的限制：memory 退出即丢，SQLite 单写入者，Redis 需要唯一 `node_id`。
