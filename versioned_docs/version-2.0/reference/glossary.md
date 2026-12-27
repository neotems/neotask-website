---
title: "术语表"
description: "任务、队列、Worker、调度、重试、回收、死信、等待、流式回收、预算护栏、结构化任务与持久化事件等核心术语的统一解释。"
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
| 等待 | Waiting | 1.3 引入的挂起状态：任务释放并发槽位，等待外部 `signal()` |
| 等待键 | Signal | `wait_for_signal("approval")` 中的业务键，用于区分同一任务的多次等待 |
| 唤醒 | Signal | 外部调用 `pool.signal(task_id, payload)` 把 `waiting` 任务转回 `pending` |
| 分组限流 | Group limits | 1.5 按 `group` 限制并发与速率，可配默认值与严格模式 |
| 周期去重 | Periodic slot | 1.5 周期任务按时间槽去重，任务 ID 形如 `PRD_{periodic_task_id}_{slot}` |
| 心跳 | Heartbeat | Redis 模式下节点存活上报，用于失联判定 |
| 回收器 | Reclaimer | Redis 模式下接管失联节点或超时任务的组件 |
| 死信 | Dead letter | 重试耗尽或回收失败的任务记录，Redis 模式提供 |
| 断点 | Checkpoint | 任务内部进度的持久化快照，用于续跑 |
| 父子任务 | Parent / child task | 通过 `parent_task_id` 建立关联，不自动汇总 |
| 任务依赖 | Task dependency | 1.11 单父、线性、同存储；父成功后才释放子任务 |
| 链式提交 | `submit_chain` | 1.11 按顺序提交依赖链，可选父结果注入与首段幂等 |
| 重试策略 | `RetryPolicy` | 1.11 fixed / linear / exponential 退避与 `max_delay` 封顶，无 jitter |
| 任务解释 | `explain_task` | 1.11 只读 schema v1：队列、依赖阻塞、重试与建议 |
| 优先级调整 | `update_priority` | 1.11 仅 `pending`、用户 0–3；先更新字段再尽力重排队列 |
| 生产预设 | `production` | 1.12 `TaskPoolConfig.production()` / `SchedulerConfig.production()`：仅 sqlite / redis，Redis 自动 `lock_type="redis"`，可选 `durable_events` |
| 任一等待 | `wait_any` | 1.12 返回首个终态任务的结果视图；超时抛 `WaitAnyTimeoutError` 且不取消任务 |
| 流式结果回收 | `iter_results_async` / `as_completed` | 1.13 按完成顺序逐条产出结果视图；超时抛 `WaitStreamTimeoutError` 且不取消任务 |
| 结果视图 | Result view | 1.7 `wait_all()`、1.12 `wait_any()`、1.13 流式等待共用的只读结果字典，包含状态、结果、错误与耗时等字段 |
| 预算护栏 | Budget guard | 1.13 任务级 `max_cost` / `max_tokens`；严格大于上限时以 `BUDGET_EXCEEDED` 非重试终结 |
| 预算快照 | `remaining_budget` | 1.13 执行体内只读预算快照；无预算、上下文外或进程执行器返回 `None` |
| 不可重试异常 | `NonRetryableError` | 1.13 执行体内抛出后直接 `FAILED`（`NON_RETRYABLE_ERROR`），零重试、零死信 |
| 可重试业务失败 | `report_failure(..., retryable=True)` | 1.13 保留 `BUSINESS_FAILURE` 并进入既有重试 / 死信链路；默认 `retryable=False` 直接终结 |
| 幂等键 | `idempotency_key` | 1.7 与 `task_id` 解耦的业务去重键；同键同参数返回原任务，不同参数抛 `IdempotencyConflictError` |
| 结构化任务字段 | `task_type` / `batch_id` / `tags` / `metadata` | 1.7 新增的可选业务维度，用于查询、统计与批量清理 |
| 结构化查询 | `TaskQuery` | 1.7 的有限 AND 查询模型，`metadata` 只允许白名单键 |
| 结构化错误 | `error_info` | 1.7 失败任务的错误码、异常类型、可重试标记与截断堆栈 |
| 锁 fence | `lock_fence` | 1.7.1 Redis 锁的单调令牌，用于拒绝旧执行者的终态写入 |
| Blackboard | Memory context store | 仅 Memory 后端的进程内共享上下文 |
| 事件总线 | EventBus | 把生命周期事件异步投递给订阅者的组件 |
| 持久化事件 | Durable event / Outbox | 1.6 与任务状态同事务写入的事件记录，可查询、可重放 |
| 事件序号 | `sequence` | 单节点事件存储内全局单调递增的游标，事件 ID 为 `evt_{sequence}` |
| 游标 | `after_sequence` | 只返回序号更大的事件；落入已清理区间时抛 `EventCursorExpiredError` |
| 消费者 | Event consumer | 按名称注册、按位点续读持久化事件的处理者 |
| 消费者位点 | Consumer offset | 消费者已确认的最大序号，重启后从此继续，保证至少一次 |
| 事件死信 | Event dead letter | 投递重试耗尽的事件快照，可查询、重放或清理 |
| 轻量快照 | Metrics snapshot | `get_metrics()` 返回的计数与聚合视图，不加载任务实体 |

## 容易混淆的概念

| 对比 | 区别 |
| --- | --- |
| `ttl` vs `task_timeout` | `ttl` 是任务生命周期与回收阈值；`task_timeout` 是单次执行的强制中断时长。只设一个都会留下盲区。 |
| `cancel()` vs `delete()` | 取消移除队列项并置为 `cancelled`，不撤销已发生的副作用；删除只移除记录，不中断执行。 |
| `report_failure()` vs 抛异常 | 默认业务失败用 `report_failure()` 直接终结不重试；1.13 临时性业务失败用 `report_failure(..., retryable=True)` 进入重试，确定性失败抛 `NonRetryableError` 零重试。 |
| `wait_all()` vs `wait_any()` vs 流式回收 | `wait_all()` 返回全量结果并按输入顺序对齐；`wait_any()` 只取首个终态；`iter_results_async()` / `as_completed()` 按完成顺序逐条产出。 |
| 预算上限 vs 强制取消 | 1.13 预算护栏是协作式的，只在成本上报或收尾落库时判定，不中断在途调用；取消才终止任务但同样不退还已上报成本。 |
| `task_id` vs `idempotency_key` | `task_id` 防止同一 ID 被重复创建；`idempotency_key` 防止同一业务请求被重复提交，二者作用域都仅限当前存储。 |

## 进阶概念对照

| 对比 | 区别 |
| --- | --- |
| `waiting` vs `pending` | `waiting` 已开始执行但主动挂起，不占 Worker；`pending` 尚未执行，占队列位置。 |
| 任务死信 vs 事件死信 | 任务死信是 Redis 中重试耗尽的任务；事件死信是持久化事件投递失败后的快照，两套结构互不相通。 |
| EventBus vs 持久化事件 | 前者进程内、尽力而为、可丢弃；后者与状态同事务、跨重启保留、至少一次。 |
| 锁 vs fencing token | 锁只保证同一时刻一个持有者；fencing token 进一步拒绝旧持有者的迟到写入，但不回滚已发生的副作用。 |

## 2.0 执行面接入术语（{{v2.version}}） {#flow-terms}

| 术语 | 英文 / 标识 | 定义 |
| --- | --- | --- |
| 执行面接入 | Flow integration | 2.0 将 NeoTask 作为 NeoFlow 执行面接入的能力，入口为 `neotask.flow.FlowIntegration` |
| 四端口 | TaskSource / EventSink / EventSource / InstanceRegistry / ExecutionChannel | 传输无关的入站、出站、注册与执行协调协议；提供 Redis Streams 与 HTTPS Webhook 适配器，可混合使用 |
| TaskSource | TaskSource | 入站端口：接收任务与控制消息，提供 `ack` / `retry` / `dead_letter` 与死信重放 |
| EventSink | EventSink | 出站端口：批量发布事件并返回 `PublishResult` |
| EventSource | EventSource | 可合并的事件源：核心 EventStore 或沙箱独立事件流（D5） |
| InstanceRegistry | InstanceRegistry | 注册端口：上报实例能力、资源、用量与心跳 |
| ExecutionChannel | ExecutionChannel | 执行协调主动端口：上报 Lease 续期、Checkpoint 与 Inventory，并接收响应 |
| 投递状态 | Delivery State | 按 `(target_id, event_id)` 独立记录的出站投递状态：`PENDING` / `INFLIGHT` / `ACKED` / `DEAD` |
| 多目标出站 | Multi-target outbound | 通过 `FlowConfig.extra_outbounds` 追加目标；每个目标独立 Delivery State、重试与死信空间 |
| 转发租约 | Relay lease | 多进程转发时领取事件记录的租约，默认 30 秒（D7），过期后可被接管 |
| 执行面信封 | `data.__helpenx__` | 平台写入任务 `data` 的执行上下文（`execution_id`、`assignment_id`、`assignment_generation`、`fencing_token`、租约与工作流字段等） |
| 代次字段 | assignment_id / assignment_generation | D11 约定的成对字段；出站事件与结果视图回传，控制面拒绝旧代次 |
| 入站死信 | Inbound dead letter | 无法交付给执行面的消息快照（`SCHEMA_INVALID`、`CAPACITY_REJECTED`、`CONTROL_UNKNOWN_TASK` 等），可查询重放 |
| 任务级暂停 / 恢复 | Task pause / resume | 携带 `task_id` 的 `pause` / `resume`：任务进入非终态 `PAUSED`，保存/复用检查点并中断执行；恢复后回到 `PENDING` 从检查点继续 |
| 实例级暂停 / 恢复 | Instance pause / resume | 省略 `task_id` 的 `pause` / `resume`：仅影响本地拉取与准入，不针对单个任务 |
| 实例注册心跳 | Runtime heartbeat | `RegistryReporter` 周期上报，配合注册 TTL 让控制面判定实例可用性 |
| 执行协调上报 | Execution report | `ExecutionReporter` 发送 Lease 续期、`execution.checkpoint.persisted` 与 `execution.inventory.reported` |

## 继续阅读

- 整体结构与数据流见 [架构概览](../concepts/architecture.md)；
- 状态迁移与事件见 [任务生命周期](../concepts/task-lifecycle.md)；
- 父任务依赖与链式提交见 [任务依赖与链式提交](../concepts/task-dependencies.md)；
- 重试退避与失败分类见 [重试策略](../concepts/retry-policy.md)；
- 多任务等待与流式回收见 [多任务等待与流式回收](../concepts/result-waiting.md)；
- 预算护栏见 [预算护栏](../concepts/budget-guard.md)；
- 阻塞与重试解释见 [任务解释](./task-explanation.md)；
- 等待与信号见 [人工介入](../concepts/human-in-the-loop.md)；
- 事件重放与游标见 [可靠持久化事件](../reliability/event-store.md)；
- 监控字段见 [监控与健康检查](../reliability/monitoring.md)；
- 性能口径见 [性能基准](./benchmarks.md)；
- 2.0 执行面接入见 [2.0 升级指南](../flow/upgrade-guide.md)、[NeoFlow 执行面接入](../flow/neoflow-integration.md)、[投递语义与三端口模型](../flow/delivery-semantics.md)、[执行面配置参考](../flow/configuration.md) 与 [端口协议与错误码](../flow/ports-and-errors.md)。

:::note

**文档版本**：本页对应 NeoTask 2.x 文档线（{{v2.basedOn}} 基线 + {{v2.version}} 执行面接入，{{v2.releasedAt}}）；1.14 新增术语见 [v1.x 术语表](/docs/v1.0/glossary/)。除标注 2.0 的术语外沿用 1.x 公开 API；规划中的概念会在 [版本路线图](../roadmap.md) 中明确标注。

:::
