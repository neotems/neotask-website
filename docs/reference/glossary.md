---
title: "术语表"
description: "任务、队列、Worker、调度、重试、回收、死信等核心术语的统一解释。"
slug: /glossary
sidebar_label: "术语表"
sidebar_position: 4
---

本页统一文档中反复出现的任务、队列、调度与可靠性术语。遇到陌生概念时先查这里，再进入对应章节。

| 术语 | 英文 / 标识 | 定义 |
| --- | --- | --- |
| 任务 | Task | 一次待执行的计算，包含数据、状态、优先级、结果与时间戳 |
| 任务池 | TaskPool | 即时任务的公共入口，管理提交、队列、Worker 与结果 |
| 调度器 | TaskScheduler | 在任务池之上提供延时、指定时刻、固定间隔与 Cron 调度 |
| 执行器 | TaskExecutor / Executor | 真正执行任务的组件，分为异步、线程与进程三类 |
| Worker | Worker | 并发取任务并调用执行器的工作单元 |
| 队列 | Queue | 按优先级组织的待执行任务集合，含容量上限 |
| 预取 | Prefetch | Worker 提前批量取任务到本地，降低取任务开销 |
| 优先级 | Priority | 0–3 四级，数值越小越优先，同级 FIFO |
| 生命周期 | Lifecycle | 任务从创建到终态的状态迁移与事件序列 |
| 终态 | Terminal state | `success` / `failed` / `cancelled`，不可再迁移 |
| 重试 | Retry | 执行异常后按线性延迟重新入队 |
| 超时 | Timeout | `task_timeout` 限制单次执行；`ttl` 限制任务生命周期 |
| 心跳 | Heartbeat | Redis 模式下节点存活上报，用于失联判定 |
| 回收器 | Reclaimer | Redis 模式下接管失联节点或超时任务的组件 |
| 死信 | Dead letter | 重试耗尽或回收失败的任务记录，Redis 模式提供 |
| 断点 | Checkpoint | 任务内部进度的持久化快照，用于续跑 |
| 父子任务 | Parent / child task | 通过 `parent_task_id` 建立关联，不自动汇总 |
| Blackboard | Memory context store | 仅 Memory 后端的进程内共享上下文 |
| 事件总线 | EventBus | 把生命周期事件异步投递给订阅者的组件 |
| 轻量快照 | Metrics snapshot | `get_metrics()` 返回的计数与聚合视图，不加载任务实体 |

## 容易混淆的三组概念

| 对比 | 区别 |
| --- | --- |
| `ttl` vs `task_timeout` | `ttl` 是任务生命周期与回收阈值；`task_timeout` 是单次执行的强制中断时长。只设一个都会留下盲区。 |
| `cancel()` vs `delete()` | 取消移除队列项并置为 `cancelled`，不撤销已发生的副作用；删除只移除记录，不中断执行。 |
| `report_failure()` vs 抛异常 | 业务判定失败用 `report_failure()`，直接终结且不重试；执行异常走自动重试。 |

## 继续阅读

- 整体结构与数据流见 [架构概览](../concepts/architecture.md)；
- 状态迁移与事件见 [任务生命周期](../concepts/task-lifecycle.md)；
- 监控字段见 [监控与健康检查](../reliability/monitoring.md)；
- 性能口径见 [性能基准](./benchmarks.md)。

:::note

**文档版本：**本页对应 NeoTask 1.2.1（2026-11-22）。术语以 1.x 公开 API 为准，规划中的概念会在 [版本路线图](../roadmap.md) 中明确标注。

:::
