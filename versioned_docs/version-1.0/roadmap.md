---
title: "版本路线图"
description: "NeoTask 1.x 版本状态：已交付能力、规划中的版本，以及维护策略和升级说明。"
slug: /roadmap
sidebar_label: "版本路线图"
sidebar_position: 5
---

NeoTask 的定位是轻量、可嵌入、可被编排的执行层。复杂任务编排不由本库承担：DAG、条件分支、动态路由与插件系统交给上层编排服务 **NeoFlow**，NeoTask 只负责可靠地执行单个任务，并提供轻量监控指标。

:::note

**与 NeoFlow 的分工**：NeoFlow 是 NeoTask 的上层 DAG 编排服务，负责工作流拆解、任务下发、事件监听与状态推进；NeoTask 负责任务的排队、执行、重试、持久化与回收。两层通过公开 API 与生命周期事件协作，可以独立部署和演进。

:::

## 状态说明

本站所有版本与能力都按下面三种状态标注，避免把规划项误当成已交付能力使用。

| 状态 | 含义 | 使用建议 |
| --- | --- | --- |
| 已交付 | 已发布到 PyPI，公开 API 与文档均可用 | 可直接用于生产，按对应版本文档查阅 |
| 规划中 | 已明确范围，尚未开始实现 | 仅用于评估方向，不构成发布承诺 |
| 后移 / 不在范围 | 延期或明确由上层服务负责 | 不要在当前 1.x 上期待这些能力 |

**当前状态**：最新稳定版为 **{{v1.version}}**（{{v1.releasedAt}}），许可证为 **Apache-2.0**，最低 Python 版本为 **3.10**（已验证 3.10–3.13）。1.8–1.14 均已交付；可选沙箱组件规划中。2.0 使用独立的文档线，请切换到 [v2.x 文档](/docs/v2.0/)；2.0.0rc1 的 core 基线为 1.13.1，1.14 的 Blackboard / Session / Evals / Analytics / 组提交 / Checkpoint 回退目前仅在 1.x 稳定线。

## 版本总览

| 版本 | 主题 | 状态 |
| --- | --- | --- |
| 1.0.x | 基础任务池、定时调度、分布式基础、可观测性基础 | 已交付 |
| 1.1.x | 本地任务能力补全（checkpoint、成本、父子任务、Blackboard） | 已交付 |
| 1.2.x | 轻量监控与性能修复 | 已交付 |
| 1.3.x | 人工介入（等待状态与信号唤醒） | 已交付 |
| 1.4.x | 单节点操作台、任务列表语义与监控导出 | 已交付 |
| 1.5.x | 周期任务 slot 去重、分组并发与限流 | 已交付 |
| 1.6.0 | 单节点可靠事件、持久化 Outbox 与终态重放 | 已交付（2026-12-08） |
| 1.7.0 | 幂等提交、结构化任务字段与查询、执行策略 | 已交付（2026-12-09） |
| 1.7.1 | 分布式锁可靠性加固（续期 / 丢失 / fencing） | 已交付（2026-12-11） |
| 1.8.0 | 执行扩展点与吞吐治理 | 已交付（2026-12-13） |
| 1.9.0 | 生产运维、调度增强与多进程部署 | 已交付（2026-12-14） |
| 1.10.0 | 智能体嵌入、本地运维与验收 | 已交付（2026-12-16） |
| 1.11.0 | 单父任务依赖与执行策略 | 已交付（2026-12-17） |
| 1.12.0 | 生产预设、等待增强与扩展配方 | 已交付（2026-12-18） |
| 1.13.0 | 流式回收、预算护栏、重试分类与智能体实践 | 已交付（2026-12-20） |
| 1.13.1 | 内嵌 Shared Contracts、1.x 兼容边界与文档链接修正 | 已交付（2026-12-27） |
| 1.14.0 | 1.x 本地数字员工底座（Blackboard 三后端、Session、Evals、Checkpoint 回退、只读 Analytics、SQLite 组提交） | 已交付（2026-12-27） |
| neotask-sandbox 1.0 / 1.1 | 可选伴随组件的沙箱资源核心与池化复用 | 规划中（按需启动） |

## 维护策略

- `releases/release_1.x` 只维护**当前最新的 1.x minor**，补丁版按 `always-bump-patch` 发布。
- 新 minor（如 1.8.0）发布后，维护线同步到该版本，上一 minor（如 1.7.x）停止补丁支持。
- 从维护线发布的 hotfix 需要回流 `main` / `dev`。1.8–1.14 同属 1.x，不单独开维护分支。

## 1.x 能力边界（当前基线 {{v1.minor}}）

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 即时任务、批量提交 | 已交付 | `TaskPool`；`submit_many()` / `submit_batch()` 批量写入 |
| 四级优先级 | 已交付 | 数值越小越优先 |
| 延时、固定间隔、Cron | 已交付 | `TaskScheduler`；1.5 起周期执行按 slot 去重 |
| Memory / SQLite / Redis | 已交付 | Redis 支持多节点共享队列 |
| 自动重试、超时、进度 | 已交付 | 1.7 支持单任务覆盖 `max_retries` / `retry_delay`；1.10 支持进度子步骤；1.11 用 `RetryPolicy` 统一退避；超时由 `task_timeout` 控制 |
| 自定义执行器（1.8） | 已交付 | `TaskExecutor.execute_with_progress()`、`neotask.executors` entry-point、`ExecutorRegistry`；`executor_options` 构造期与逐任务透传（≤ 64 KiB） |
| 系统内部优先级（1.9） | 已交付 | 保留带 `-8..-1` 仅用于 signal / timeout / recovery；用户入口只接受 `0–3`，非法值抛 `InvalidPriorityError` |
| 运维工具（1.9） | 已交付 | `diagnose`、`deadletters`、`backup/restore/migrate`、`storage compact`；`get_diagnostics()` 脱敏导出 |
| 幂等提交 | 已交付（1.7） | `idempotency_key`：同键同参数返回原 `task_id`，同键不同参数抛 `IdempotencyConflictError` |
| 结构化任务字段与查询 | 已交付（1.7） | `task_type`、`batch_id`、`tags`、`metadata`；`query_tasks()` / `count_tasks()` / `purge_tasks()` |
| 结构化错误 | 已交付（1.7） | `error_info` 包含 `code`、`exception_type`、`retryable` 与截断后的 `traceback` |
| 并行等待 `wait_all` | 已交付（1.7） | 返回与输入顺序一致的结果视图列表，共享截止时间；超时抛 `WaitAllTimeoutError` |
| 锁可靠性与 fencing | 已交付（1.7.1） | 续期失败分类、锁丢失中止执行、Redis fencing token 与终态写入 CAS |
| 断点续跑 | 已交付（1.1） | `save_checkpoint()` / `load_checkpoint()`，自动与手动重试都会注入最近 checkpoint；1.14 支持历史版本读取与 `rollback_checkpoint()` 带原因回退 |
| 业务失败上报 | 已交付（1.1） | `report_failure()`，记录 `failure_reason`，不进入自动重试 |
| 成本与耗时采集 | 已交付（1.1） | `report_cost()`、`get_cost_summary()` 与 `queue_wait_ms` / `duration_ms` |
| 父子任务与外部 ID | 已交付（1.1） | `parent_task_id`、`get_children()` / `get_parent()`；只关联不汇总 |
| 共享上下文（Blackboard） | 已交付（1.1；1.14 三后端） | `BlackboardStore` 支持 Memory / SQLite / Redis、`scope` / `ttl` / `blackboard_max_entries` LRU 与自定义注入 |
| SQLite 老库自动升级 | 已交付（1.1.1） | 启动期补列与建表；1.7 起包含结构化字段与锁 fence 列 |
| 轻量监控快照 | 已交付（1.2） | `get_metrics()` 与 `on_metrics()`，不加载任务实体 |
| 人工介入：等待与信号 | 已交付（1.3） | `wait_for_signal()` / `signal()`，`waiting` 状态释放并发槽位 |
| 单节点操作台 | 已交付（1.4，可选依赖） | `neotask[ui]` 的 `WebUIServer`：任务列表、详情、取消/重试/唤醒与监控导出 |
| 分组限流与周期去重 | 已交付（1.5） | `GroupLimit`、`strict_groups`；周期 slot ID `PRD_{id}_{slot}` |
| 节点心跳、任务回收、任务死信 | 已交付（Redis） | 任务级死信无公开查询 API；1.6 起的事件死信有独立 API |
| 可靠持久化事件 | 已交付（1.6，可选依赖） | `EventStoreConfig`：与状态同事务写入、查询/重放、消费者位点与事件死信 |
| 生命周期事件与背压 | 已交付 | EventBus 异步投递，可配置队列上限与溢出策略 |
| 终态任务自动清理 | 已交付 | 默认开启，保留期可配置；事件按自身策略独立清理 |
| `current_task` 执行上下文 | 已交付（1.10） | async/thread 可见；process 执行器返回 `None` |
| 进度子步骤 | 已交付（1.10） | `step/total_steps` 写入任务记录与 `task.progress` 事件 |
| `snapshot()` 展示快照 | 已交付（1.10） | 稳定展示契约，只读聚合计数 |
| `rate_limit_key` 别名 | 已交付（1.10） | 等价于 `group`，仍为进程内限流 |
| 本地运维入口 | 已交付（1.10） | 只读 `cluster status`、死信 UI、`purge_completed`、`storage compact` |
| 单机多进程（1.9） | 已交付 | `neotask worker` 受管启动 control + N worker，共享 Redis；`--workers > 1` 仅 Redis |
| 单父任务依赖（1.11） | 已交付 | `depends_on` / `parent_trigger="success"`；子任务先落库不入队，父成功释放，失败传播 `PARENT_*` |
| 链式提交（1.11） | 已交付 | `submit_chain()` 线性依赖链，首段幂等，可选注入 `data["__parent_result__"]` |
| 重试策略（1.11） | 已交付 | `RetryPolicy`：fixed / linear / exponential + `max_delay` 封顶，无 jitter |
| 任务解释（1.11） | 已交付 | `explain_task()` 只读 schema v1：队列、依赖阻塞、重试与建议 |
| 优先级调整（1.11） | 已交付 | `update_priority()` 仅 `pending`、用户 `0–3`；先字段 CAS 再尽力重排队列 |
| 生产预设（1.12） | 已交付 | `TaskPoolConfig.production()` / `SchedulerConfig.production()`：仅 sqlite / redis，Redis 自动 `lock_type="redis"`，可选 `durable_events` |
| 等待增强（1.12） | 已交付 | `wait_any()` 与 `WaitAnyTimeoutError`；`wait_all()` 本地完成通知快路径，Redis 保留 0.05s 回查；`TaskScheduler` 转发 |
| 扩展配方（1.12） | 已交付 | 执行器路由（`neotask.executors` + 逐任务 `executor_options`）与进程内轻量 fan-in 均为示例配方，不改核心 |
| 流式结果回收（1.13） | 已交付 | `iter_results_async()` / `as_completed()` 按完成顺序产出结果视图；超时抛 `WaitStreamTimeoutError`；内部 `get_many` 批量回查 |
| 预算护栏（1.13） | 已交付 | 任务级 `max_cost` / `max_tokens`（严格大于触发 `BUDGET_EXCEEDED`，不重试、不进死信）；`remaining_budget()` 与 `explain_task().budget` |
| 重试分类（1.13） | 已交付 | `NonRetryableError` 零重试零死信；`report_failure(..., retryable=True)` 进入既有重试 / 死信链路 |
| Checkpoint 历史与回退（1.14） | 已交付 | `load_checkpoint(version=...)` / `list_checkpoints()` / `rollback_checkpoint()`；仅终态可回退，截断高版本并记录 `__checkpoint_rollback__` |
| Session 维度（1.14） | 已交付 | 可选 `session_id`（≤128 字符）贯穿提交、结构化查询、成本聚合与评估汇总 |
| 评估上报与汇总（1.14） | 已交付 | `report_evaluation()` / `get_evaluation_summary()` 与 `task.evaluation_reported`；不解释分数、不参与调度或预算 |
| 只读质量报表（1.14） | 已交付 | `neotask analytics` 与 `build_quality_report()` 按 `task_type` / `session` / `group` 聚合成功率、重试率与 token 成本 |
| SQLite 组提交（1.14，可选） | 已交付 | `sqlite_group_commit` 默认关闭；合并并发事务提交，失败整批回滚并按序逐条重放 |
| 命令行与轻量基准 | 已交付 | `neotask --benchmark`、`--version`、`--help` 与 `neotask events` |
| DAG 工作流与条件分支 | 不在范围 | 由上层编排服务 NeoFlow 负责，NeoTask 只执行单个任务 |
| 多租户与独立管理后台 | 不在范围 | 由上层平台或编排服务提供 |

## 1.x 上的替代方案

不在库内的能力通常可以由业务代码组合现有原语实现，或交给上层编排服务 NeoFlow；状态与失败处理需要自行承担。1.x 已内置 checkpoint、业务失败、成本采集、幂等提交与轻量监控快照，但都不提供跨任务编排语义。

| 需求 | 1.x 做法 | 需要自行处理 |
| --- | --- | --- |
| 重复提交去重 | 提交时传 `idempotency_key`（1.7） | 幂等域仅限当前 NeoTask 存储；跨系统事务与业务投影仍需补偿 |
| 串联多个任务 | 用 `depends_on` 或 `submit_chain()`（1.11）表达单父线性顺序 | 仅单父、同存储、非 DAG；多分支与条件编排仍交给 NeoFlow |
| 条件分支 | 任务返回结构化结果，由业务层决定提交哪个后续任务 | 分支状态记录与失败补偿 |
| 并行子任务 | `submit_batch()` 或逐条提交并设置 `parent_task_id`，再用 `wait_all()` / `wait_any()` / 流式回收汇总 | 部分失败时的清理、重试与父子状态汇总 |
| 逐条处理完成结果 | 1.13 用 `iter_results_async()`（异步）或 `as_completed()`（同步）按完成顺序消费 | 提前退出需关闭流释放监听器；Redis 跨进程仍有约 0.05s 回查窗口 |
| 业务判定不通过 | `report_failure()` 记录 `failure_reason` 并直接终结，跳过自动重试；1.13 临时性业务失败可传 `retryable=True` 进入重试 | 原因码规范、补偿流程与人工复核 |
| 不可重试的确定性失败 | 1.13 抛出 `NonRetryableError`，直接 `FAILED`、零重试零死信 | 输入校验、内容策略拒绝等场景的失败分类与提示 |
| 控制单任务成本 / Token | 1.13 提交时设置 `max_cost` / `max_tokens`，越界以 `BUDGET_EXCEEDED` 终结 | 护栏是协作式，不中断在途调用；需要调用间主动检查 `remaining_budget()` |
| 长任务续跑 | 用 `save_checkpoint()` 保存进度，重试时读取 `data["__checkpoint__"]` | 业务步骤仍需幂等；memory 模式下 checkpoint 随进程退出丢失 |
| 人工审批 / 外部回调 | `wait_for_signal()` 挂起任务，外部 `signal()` 唤醒 | 唤醒后执行器重跑，前序步骤需幂等；等待超时需配置 |
| 定时编排 | 用 `TaskScheduler` 分别定义周期任务 | 多实例重复触发；同一周期定义只应有一个调度者 |
| 按业务限流 | `GroupLimit` 配置分组并发与速率 | 单节点口径，不跨节点汇总 |
| 按业务维度检索任务 | `task_type` / `batch_id` / `session_id` / `tags` / `metadata` 配合 `query_tasks()`（1.7 / 1.14） | `metadata` 只有登记到 `metadata_index_keys` 的键可查询；`session_id` 为等值过滤 |
| 跨任务共享临时状态 | 用 Blackboard `context_set` / `context_get`（1.14 三后端）并按 `task:` / `group:` / `session:` 设 `scope` | 无跨键事务与原子计数；设置 `ttl` 与 `blackboard_max_entries` 控制增长 |
| 按会话查看成本与质量 | 提交时传 `session_id`，用 `get_cost_summary(session_id=...)`、`get_evaluation_summary(session_id=...)` 与 `neotask analytics` 聚合 | 汇总只覆盖当前存储保留的任务与持久化事件；已清理数据不计入 |
| 评估输出质量 | 用 `report_evaluation()` 写入 `{score, labels, evaluator}`，按需汇总 | 分数含义与通过标准由业务定义，NeoTask 不解释也不自动重跑 |
| 事件审计 / 补偿 | 开启持久化事件，注册消费者或查询 `list_events()` | 至少一次投递，业务需按 `event_id` 幂等 |
| 多租户 | 不在库内；由上层平台为每个租户部署独立 TaskPool 与存储 | 资源配额、统一鉴权与跨租户统计 |
| 可视化管理 | 使用 `neotask[ui]` 操作台查看与操作任务，或消费 `get_metrics()` 自行构建 | 编排视图与运维后台交给上层服务 |

## 已交付版本

| 版本 | 日期 | 重点 |
| --- | --- | --- |
| 1.14.0 | 2026-12-27 | 1.x 本地数字员工底座：Blackboard 三后端、Session、Evals、Checkpoint 历史与回退、只读 Analytics、SQLite 组提交；含 Redis 阻塞连接池修复 |
| 1.13.1 | 2026-12-27 | 内嵌 Shared Contracts 0.4.0、1.x 明确拒绝 `PAUSED` 与跨版本兼容测试 |
| 1.7.1 | 2026-12-11 | 分布式锁可靠性加固：续期失败分类、锁丢失中止执行、fencing token 与终态写入 CAS、锁指标 |
| 1.7.0 | 2026-12-09 | 幂等提交、结构化任务字段与查询、单任务重试覆盖、结构化错误、`wait_all` 结果视图 |
| 1.6.0 | 2026-12-08 | 可靠持久化事件：原子写入、查询/重放、消费者位点、事件死信、只读 HTTP 接口与 `neotask events`；最低 Python 提升至 3.10 |
| 1.5.1 | 2026-12-06 | 生命周期缓存竞态修复；分组动态状态 LRU 上界 1024 |
| 1.5.0 | 2026-12-06 | 分组限流（`GroupLimit`）与周期任务 slot 去重 |
| 1.4.2 / 1.4.1 | 2026-12-04 | 队列暂停屏障修复；操作台收尾与可观测性完善 |
| 1.4.0 | 2026-12-03 | 单节点操作台、任务列表分页与监控导出 |
| 1.3.3 | 2026-11-30 | 单节点任务可靠性与 Web 可观测性完善 |
| 1.3.2 / 1.3.1 | 2026-11-29 | 生命周期与存储并发边界收敛，指标与统计口径修复 |
| 1.3.0 | 2026-11-26 | 人工介入：`waiting` 状态与信号唤醒；许可证采用 Apache-2.0 |
| 1.2.1 | 2026-11-22 | 全链路性能修复：预取空队列退避、内存队列批量写删、监控采样阻塞、Redis 批量读 |
| 1.2.0 | 2026-11-20 | 新增 `get_metrics()` 与 `on_metrics()`；监控、并发、Checkpoint 与进度上报基准 |
| 1.1.2 | 2026-11-18 | 修正定时调度时间精度与执行器配置生效问题 |
| 1.1.1 | 2026-11-15 | 老库并发升级、启动期 schema 就绪与指标读取竞态修复 |
| 1.1.0 | 2026-11-13 | 断点续跑、成本采集、父子任务、Blackboard 与业务失败上报 |

## v1.7：幂等、结构化任务与锁加固（已交付）

### v1.7.0：幂等提交与结构化任务

1.7.0 于 2026-12-09 发布，验收记录：单元与集成测试 1240 通过 / 21 跳过。

- **业务幂等键**：`submit(..., idempotency_key=...)` 原子保存幂等记录、原始参数摘要与 `task_id`；同键同参数返回原 `task_id`，同键不同参数抛 `IdempotencyConflictError`。记录保留期由 `idempotency_ttl` 控制（默认 86400 秒），与任务 TTL 解耦。
- **结构化任务字段**：新增 `task_type`、`batch_id`、`tags` 与任意 JSON `metadata`，三后端持久化一致，旧任务保持原行为。
- **结构化查询**：`query_tasks()`、`count_tasks()`、`purge_tasks()` 支持 `task_type`、`batch_id`、标签、状态、`task_group` 与 `metadata` 的有限 AND 组合；`metadata` 只允许 `metadata_index_keys` 中登记的键，否则抛 `UnsupportedQueryError`。
- **单任务执行策略**：任务级 `max_retries` / `retry_delay` 覆盖全局配置；超时沿用逐任务 `ttl`，不新增独立超时字段。
- **结构化错误**：`error_info` 增加 `code`、`exception_type`、`retryable` 与截断后的 `traceback`，字符串 `error` 保持兼容。
- **并行等待**：`wait_all()` 返回与输入顺序一致的结果视图列表；不存在或未结束的位置为 `None`，单项失败不影响其他任务，超过共享截止时间抛 `WaitAllTimeoutError`。

:::warning

**1.7 的不兼容项**：`wait_all()` 的返回结构从 `{task_id: result}` 字典改为按输入顺序排列的列表。依赖旧字典结构的代码需要按契约第 7.1 节迁移；其余 1.7 变更均为增量字段。

:::

详见 [API 参考](./reference/api-reference.md)、[配置参考](./start/configuration.md) 与 [任务关联与共享上下文](./concepts/task-context.md)。

### v1.7.1：分布式锁可靠性加固

1.7.1 于 2026-12-11 发布，只加固既有锁语义，不新增跨节点任务认领或控制面能力。

- **内存锁**：worker 路径按“持有至 release”处理，不再为每个任务启动 WatchDog 续期协程。
- **续期失败分类**：Redis 续期区分“键已过期 / 不存在”和“owner 不匹配”；瞬时异常在剩余 TTL 预算内退避重试。
- **锁丢失可见**：只有键已过期且无人持有时才安全重取；owner 不匹配绝不重取。Worker 在锁丢失时中止执行，并以 `lock_lost` / `lock_lost_uncertain` 写入失败原因。
- **fencing token**：Redis 锁值改为 `{owner}:{fence}`，fence 由全局 `INCR neotask:lock-fence` 生成；`Task.lock_fence` 随三后端迁移新增，终态写入按 fence 做 CAS，旧执行者的写入被丢弃并计入 `stale_fence`。
- **可观测性**：`get_metrics()` 新增 `lock_metrics`，暴露续期失败、重取、锁丢失与 `stale_fence` 计数；Prometheus 导出 `neotask_lock_*` 指标。

详见 [分布式锁](./reliability/distributed-lock.md)。验收记录：全量 `pytest tests/` 1552 通过 / 21 跳过。

## 已交付：v1.1–v1.6

### v1.1：本地任务能力补全（已交付）

1.1.0 于 2026-11-13 发布，1.1.1 于 2026-11-15 补齐老库自动升级的并发与启动期就绪问题，1.1.2 修正时间精度与配置生效。以下能力均已可用：

- Checkpoint 断点续跑：`save_checkpoint()` / `load_checkpoint()`，自动重试、手动重试与显式提交三条恢复路径；
- 成本与耗时采集：`report_cost()`、`queue_wait_ms` / `duration_ms` 与 `get_cost_summary()`；
- 父子任务关联：`parent_task_id`、`get_children()` / `get_parent()`，只关联不汇总；
- 本地上下文读写（Blackboard）与业务失败上报 `report_failure()`；
- 补充 `task.checkpointed` / `task.cost_reported` 事件，支持外部指定 `task_id`；
- SQLite 老库在启动期自动补列与建表，无需手工迁移。

具体语义见 [断点续跑](./reliability/checkpoint.md)、[成本与耗时](./reliability/cost-tracking.md)、[任务关联与共享上下文](./concepts/task-context.md) 与 [故障恢复](./reliability/failure-recovery.md)。

### v1.2：轻量监控与性能修复（已交付）

- **1.2.0**：标准化 `get_metrics()` 快照与 `on_metrics()` 定时推送；补齐监控、并发、Checkpoint 与进度上报基准。
- **1.2.1**：预取模式空队列不再叠加指数退避，稀疏任务延迟从最坏 500 ms 级降至 12–26 ms；内存队列批量写入从 O(队列总量) 降为 O(k log n)，批量移除改为惰性墓碑；psutil 采样下沉线程池，消除事件循环的周期性停顿；Redis 批量读合并请求。

监控字段与推送方式见 [监控与健康检查](./reliability/monitoring.md)，数字口径见 [性能基准](./reference/benchmarks.md)。

### v1.3：人工介入与可观测性（已交付）

1.3.0 于 2026-11-26 发布，1.3.1–1.3.3 收敛统计口径、生命周期并发与 Web 可观测性：

- `waiting` 状态与 `wait_for_signal()` / `signal()`：任务挂起释放并发槽位，外部唤醒后重新入队；
- 等待超时扫描、`cleanup_expired_waiting()` 与 `task.waiting` / `task.signal_received` / `task.signal_reverted` 事件；
- 许可证采用 Apache-2.0；
- 补齐单节点可靠性边界与 Web 侧只读观测能力。

详见 [人工介入](./concepts/human-in-the-loop.md)。

### v1.4：单节点操作台（已交付）

1.4.0 于 2026-12-03 发布，1.4.1 / 1.4.2 收尾：

- `neotask[ui]` 的 `WebUIServer`：任务列表分页、详情、取消 / 重试 / 唤醒与批量操作；
- 监控面板与指标导出，写操作可配 token；
- 队列暂停屏障修复与可观测性完善。

操作台定位与接口见 [Web 操作台](./reference/web-console.md)。

### v1.5：分组限流与周期去重（已交付）

1.5.0 于 2026-12-06 发布，1.5.1 修复生命周期缓存竞态：

- `GroupLimit`：按 `group` 限制并发与启动速率，非阻塞准入；
- `strict_groups` 与 `group_limit_default`：未登记分组可拒绝或套用默认上限；
- 周期任务执行按 slot 生成确定性 `task_id`（`PRD_{periodic_task_id}_{slot}`），重复触发不产生第二条任务；
- 动态分组状态按 LRU 限制为 1024 个空闲分组。

详见 [分组限流与周期去重](./concepts/group-limits.md)。

### v1.6：可靠持久化事件（已交付）

1.6.0 于 2026-12-08 发布，验收记录：单元与集成测试 1149 通过 / 21 跳过，崩溃重放 SQLite / Redis 各 2 例通过。

- 生命周期事件与任务状态在同一事务内原子写入（Memory 共享锁、SQLite 单事务、Redis 单条 Lua）；
- 全局 `sequence` 与稳定 `event_id`，按游标查询、重放与裁剪；
- 消费者位点持久化、指数退避重试、事件死信与背压；
- 可选持久化进度事件（`persist_progress`，1 秒节流）；
- 只读 HTTP 接口与 SSE、`neotask events` CLI、`get_metrics()` 的 `event_store` 段；
- 最低 Python 版本提升至 3.10。

性能验收（300 任务 × 3 轮交错 A/B）：Memory 1.28×、SQLite 1.87×、Redis 1.14× 完成耗时，属显式开启后的成本，默认关闭。详见 [可靠持久化事件](./reliability/event-store.md) 与 [性能基准](./reference/benchmarks.md#persistent-events)。

## 已交付：v1.8–v1.11

### v1.8：执行扩展点与吞吐治理（已交付）

1.8.0 于 2026-12-13 发布：

- 稳定执行器协议 `TaskExecutor.execute_with_progress(task_data, progress_callback, executor_options)`；
- `neotask.executors` entry-point 组与 `ExecutorRegistry`，`executor_type` 可引用注册名，未注册在工厂期抛 `ExecutorNotFoundError`；
- `executor_options`（构造期）与逐任务透传（不透明 JSON，≤ 64 KiB），核心不解释沙箱或宿主协议；
- 完成路径改为只深拷贝本次写入的可变字段，减少整对象克隆与重复 `deepcopy`；参考实现 `reference-process` 与 `examples/28_custom_executor.py`。

详见 [自定义执行器](./concepts/custom-executor.md) 与 [性能基准](./reference/benchmarks.md)。

### v1.9：生产运维、调度增强与单机多进程（已交付）

1.9.0 于 2026-12-14 发布：

- **系统内部优先级**：保留带 `-8..-1`，signal 唤醒（-3）、超时重派（-2）、回收恢复（-1）优先出队；`Task.priority` 仍是用户 `0–3`，非法用户优先级抛 `InvalidPriorityError`；
- **可观测与运维**：Prometheus 事件与内部重排指标、操作台运行时状态面板、`neotask deadletters`、`TaskPool.get_diagnostics()` / `neotask diagnose`；
- **存储运维**：`neotask backup/restore/migrate` 进入 wheel，归档排除事件与幂等记录，写操作需 `--apply`；
- **单机多进程**：`neotask worker` 与 `ProcessSupervisor` 启动 control + N worker 共享 Redis，优雅排空、崩溃重启、父进程死亡自愈、聚合指标；
- 配置新增 `maintenance_enabled`、`event_dispatcher_enabled`、`startup_recovery_enabled`、`shutdown_drain_scope`。

详见 [优先级队列](./concepts/priority-queue.md)、[运维与诊断](./reference/operations.md)、[部署指南](./start/deployment.md#multiprocess)。

### v1.10：智能体嵌入与本地运维（已交付）

1.10.0 于 2026-12-16 发布：

- `TaskContext` / `current_task()` 执行上下文，async / thread 可见，process 返回 `None`；
- 进度子步骤 `report_progress(..., step=..., total_steps=...)` 与 `rate_limit_key` 别名；
- `snapshot()` 稳定展示契约（`schema_version: 1`）；
- `purge_completed()` 终态清理与 `neotask storage compact`；
- 只读 `cluster status`、操作台 `/deadletters` 与智能体嵌入示例。

详见 [智能体嵌入](./start/agent-embedding.md)、[进度子步骤](./concepts/progress.md)、[展示快照](./reference/snapshot.md) 与 [存储维护](./reference/storage-maintenance.md)。

### v1.11：单父任务依赖与执行策略（已交付）

1.11.0 于 2026-12-17 发布：

- **单父依赖**：`depends_on=parent_id` 或 `parent_task_id` + `parent_trigger="success"`；阻塞子任务先落库不入队，父成功后释放，父失败 / 取消 / 缺失传播 `PARENT_*` 错误码；`reconcile()` 覆盖启动与崩溃窗口；不新增 `TaskStatus`；
- **链式提交**：`submit_chain()` 线性顺序提交，首段幂等，可选 `inject_parent_result=True` 注入 `data["__parent_result__"]`；
- **重试策略**：`RetryPolicy(max_retries, delay, backoff, max_delay)`，支持 fixed / linear / exponential，`max_delay` 封顶，无 jitter；worker 与回收器共用 `compute_retry_delay`；
- **诊断与调整**：`explain_task()` 只读解释 schema v1；`update_priority()` 仅调整 `pending` 任务的用户优先级 `0–3`，先字段 CAS 再尽力重排队列，不抢占 `running`；
- **边界**：单父、线性、同存储；不是 DAG；延迟 / 周期 / 批量入口拒绝依赖。

详见 [任务依赖与链式提交](./concepts/task-dependencies.md)、[重试策略 RetryPolicy](./concepts/retry-policy.md) 与 [任务解释 explain_task](./reference/task-explanation.md)。

## 已交付：v1.12–v1.13

### v1.12：生产预设、等待增强与扩展配方（已交付）

1.12.0 于 2026-12-18 发布：

- **生产预设**：`TaskPoolConfig.production()` / `SchedulerConfig.production()`，仅接受 `sqlite` / `redis`（拒绝 memory）；Redis 预设写 `lock_type="redis"`，`durable_events=True` 开启持久化事件并固定 `running_persist_delay=0`；其余字段保持既有默认，可用 `dataclasses.replace` 定制；
- **等待增强**：新增 `wait_any()` 与 `WaitAnyTimeoutError`（`WAIT_ANY_TIMEOUT`），返回首个终态任务的结果视图，超时不取消任务；`wait_all()` 本地路径改为完成通知驱动（memory / sqlite 不再整批轮询，Redis 保留 0.05s 跨进程回查），契约与返回结构不变；`TaskScheduler` 转发 `wait_all` / `wait_any`；
- **扩展配方（不改核心）**：执行器路由基于 `neotask.executors` 注册表与逐任务 `executor_options`（`examples/35_executor_routing.py`）；进程内轻量 fan-in 用 `wait_all` 后普通提交（`examples/36_local_fan_in.py`），无重启恢复，核心依赖仍为单父；
- **性能与剖析**：事件批量派发与同步回调内联（单异步订阅约 16.5k → 224k events/s）、SQLite 创建与入队合并单事务（顺序提交吞吐 +25%–50%，p50 12.7 → 8.5 ms）、预取空队列免退避、内存队列惰性删除、Redis 按状态单次 `MGET`、psutil 采样移出事件循环；SQLite 写路径剖析报告显示写路径约占墙钟 50%，本版不实现 group commit，另立计划评审。

详见 [配置参考](./start/configuration.md#production-preset)、[多任务等待与流式回收](./concepts/result-waiting.md) 与 [性能基准](./reference/benchmarks.md)。

### v1.13：流式回收、预算护栏、重试分类与智能体实践（已交付）

1.13.0 于 2026-12-20 发布：

- **流式结果回收**：`iter_results_async()`（异步生成器）与 `as_completed()`（同步迭代）按完成顺序逐条产出结果视图；输入去重保序、缺失 ID 忽略、失败 / 取消同样产出；共享截止超时抛 `WaitStreamTimeoutError`（`WAIT_STREAM_TIMEOUT`）且不取消任务；提前退出关闭流释放监听器；
- **批量读取原语**：仓储新增内部 `get_many()`（memory 直查、SQLite 分块 `IN`、Redis 分块 `MGET`，每批 500；非公开 API），供 `wait_all` / `wait_any` / 流式回查复用，自定义仓储自动回退逐条读取；
- **预算护栏（可选）**：任务级 `max_cost` / `max_tokens`（提交校验并持久化，SQLite 老库自动补列）；在 `apply_cost` 单点按**严格大于**判定，越界以 `FAILED` + `BUDGET_EXCEEDED`（`retryable=false`、`failure_reason="budget_exceeded"`）终结，保留已累计成本、不重试、不进死信；`remaining_budget()` 返回执行体内只读快照；`explain_task()` 配置预算时附加可选 `budget` 段；
- **重试分类**：新增 `NonRetryableError`（`NON_RETRYABLE_ERROR`）直接失败、零重试零死信、`retry_count` 不变；`report_failure(..., retryable=True)` 保留 `BUSINESS_FAILURE` 并进入既有重试 / 退避与死信链路，重试成功清除 `failure_reason`；默认 `retryable=False` 行为不变；
- **智能体实践**：智能体嵌入指南补充流式消费、预算护栏、重试分类、产物引用、取消边界与追踪透传六类实践；新增示例 `examples/37_streaming_results.py`、`38_budget_guard.py`、`39_retry_classification.py`；
- **边界**：跨进程共享速率限制、SQLite 写批处理 C4b、多父 fan-in / DAG、强制中断、产物存储与 LLM 网关不在本版。

详见 [多任务等待与流式回收](./concepts/result-waiting.md)、[预算护栏](./concepts/budget-guard.md)、[重试策略 RetryPolicy](./concepts/retry-policy.md) 与 [智能体嵌入](./start/agent-embedding.md)。

## 已交付：v1.14

### v1.14：1.x 本地数字员工底座（已交付）

1.14.0 于 2026-12-27 发布，聚焦在 1.x 独立 SDK 范围内补齐本地数字员工能力，不引入 `PAUSED` 或 `neotask.flow` 控制面能力，线协议只做可选增量：

- **Blackboard 端口化 + 三后端**：`BlackboardStore` 统一 Memory / SQLite / Redis；`context_set` / `context_get` / `context_delete`（及 `_async`）支持 `scope` 命名空间（`task:` / `group:` / `session:`）、`ttl` 与 `blackboard_max_entries` 跨 scope LRU 淘汰；支持 `blackboard_store=` 注入自定义实现；Redis 后端使用 `neotask[memory-redis]`；
- **Session 维度**：任务可选 `session_id`（≤ 128 字符），覆盖 `submit` / 批量 / 链式 / 调度器提交；`list_tasks`、`TaskQuery`、`get_cost_summary`、`get_evaluation_summary` 支持按会话过滤；SQLite 老库自动补列；
- **Evals 写读链路**：`report_evaluation(task_id, score, labels=None, evaluator="")` 写入最新 `{score, labels, evaluator}`（终态可写）并发布 `task.evaluation_reported`；任务 JSON、结果视图与 `explain_task` 透传，`get_evaluation_summary` 按任务/会话聚合；不解释分数、不参与调度或预算；
- **Checkpoint 历史与回退**：`load_checkpoint(version=...)`、`list_checkpoints()` 与 `rollback_checkpoint(version=None, reason=None, delay=0)`；仅终态任务可回退，目标版本成为最新并截断更高版本，原因写入 `__checkpoint_rollback__`，`task.retry` 携带 `checkpoint_version` / `rollback_reason`；
- **只读 Analytics**：`neotask.contrib.analytics.build_quality_report` 与 `neotask analytics` CLI 只读消费持久化事件，按 `task_type` / `session` / `group` 聚合成功率、重试率、token 成本与 `cold_start`（默认 20 样本）；`task.cost_reported` 自 1.14 起随成本写入同事务持久化；
- **SQLite 组提交（可选，默认关闭）**：`sqlite_group_commit`（`max_batch=16`、`window_ms=1.0`）合并并发 `run_transaction` 提交；批内失败整批回滚并按序逐条重放，保持逐事务失败隔离与可见性；交错 A/B 基准吞吐 +41.01%、p95 −80.79ms；事务体需可重放；
- **验证 / 反思配方**：新增宿主侧 `@with_verifier` 文档与示例 `examples/40_verify_reflect_recipe.py`，组合 `submit_chain`、checkpoint 回退、`NonRetryableError` 与 `report_failure(..., retryable=True)`；
- **稳定性修复**：Redis 客户端改用 `BlockingConnectionPool`（redis-py 7.x 下连接池满时等待而不是立即报 `MaxConnectionsError`）；示例 `01` / `03` / `07` / `99` 修正旧 `wait_all` 结果视图用法；
- **边界**：向量记忆、HITL 等待元数据、agent 身份元数据、会话/链级预算继承、MCP 适配、DAG / 多父 fan-in、跨进程共享限流不在本版；2.x 文档线（2.0.0rc1）暂未合并 1.14 core。

详见 [共享上下文 Blackboard](./concepts/blackboard.md)、[Session 会话维度](./concepts/session.md)、[评估上报 Evals](./concepts/evaluations.md)、[断点续跑](./reliability/checkpoint.md#checkpoint-history-rollback)、[只读质量报表](./reliability/analytics.md)、[SQLite 组提交](./reliability/sqlite-group-commit.md) 与 [验证 / 反思配方](./start/verify-reflect-recipe.md)。

## 规划中

以下版本尚未开始实现，范围仅用于评估方向，不构成发布承诺。按要求启动时才会补充设计文档与验收标准。

### neotask-sandbox 1.0 / 1.1：可选伴随组件（规划中）

- 独立版本线，不占用核心 minor；首个真实使用方出现即启动；
- 1.0 提供 Sandbox / Execution / Workspace / Lease 资源核心与可插拔 Adapter；
- 1.1 提供池化复用、Workspace 快照与公共 Execution API。

详见源码仓库 `docs/neotask-sandbox-plan.md`；该组件不在核心 1.7 的安装包内，当前不可用。

## 升级准备

- 保持任务幂等：上层编排重跑、故障恢复、等待唤醒和人工重试都会再次执行任务。
- 只依赖公开 API：不要直接读写 Redis 键或调用内部模块，存储结构可能随版本变化。
- 记录当前配置：升级前保存 `TaskPoolConfig` 与 `SchedulerConfig`，发布后逐项对照新版配置参考。
- 1.0.x → 1.7.1 无需手工迁移：启动期自动补列并创建 `task_checkpoints` 表；1.7 会补齐结构化字段与 `lock_fence` 列，开启 `event_store` 后事件表也会自动创建。
- 1.8 老库启动时自动补齐 `executor_options` 列；1.9 起单条提交非法优先级抛 `InvalidPriorityError`（此前会静默回退为 NORMAL），升级前检查调用方传入值。
- 1.10 统一 `ttl` 为结果保留期，执行超时使用 `task_timeout`；旧库自动补 `progress_step` / `progress_total_steps` 列与终态索引。
- 1.11 子任务在父成功前保持 `pending` 但不占队列；延迟 / 周期 / 批量入口不接受依赖参数，`submit_chain()` 首段幂等键只作用于第一段。
- 1.12 生产预设只接受 sqlite / redis，拒绝 memory；`durable_events=True` 在 SQLite 下写入成本明显增加，按需开启；等待 API 语义不变，无需迁移。
- 1.13 新增任务字段 `max_cost` / `max_tokens`，SQLite 老库启动时自动补列；`report_failure()` 默认行为不变（`retryable=False`）；流式与预算均为增量 API，无破坏性变更。
- 1.14 新增任务字段 `session_id` / `evaluation`，SQLite 老库启动时自动补列，旧任务读取为空串 / `None`；Blackboard 支持 Memory / SQLite / Redis 三后端与 `scope` / `ttl`，旧 `context_*` 调用不传 `scope` 时行为兼容；`sqlite_group_commit` 默认关闭；`report_evaluation` / `rollback_checkpoint` / `analytics` 均为增量 API，无破坏性变更。
- 1.14 安装 Blackboard Redis 后端使用 `pip install "neotask[memory-redis]"`；升级到 1.14 后 1.x 建议固定 `neotask>=1.14,<2`。
- 最低支持 Python 3.10（已验证 3.10–3.13，3.8 / 3.9 已 EOL），升级前确认运行环境。
- 1.6 的持久化事件默认关闭，关闭时行为与 1.5.x 一致；开启后只支持 `running_persist_delay=0`。
- 1.7 的 `wait_all()` 返回列表而非字典；升级前搜索并迁移依赖旧返回结构的调用。
- 1.2.1 改变了预取空队列与队列批量的内部实现，行为兼容；依赖内部计数或日志格式的自定义监控需要在预发复测。
- 不要把规划项写进生产依赖。

## 版本与文档路径

1.x 只做兼容的功能增强与性能优化，不引入破坏性变更。文档同时提供**版本路径**与 **latest 别名**：`/docs/latest/` 始终指向最新文档线，`/docs/v1.0/`、`/docs/v2.0/` 等版本路径保留对应版本的文档快照。

| 文档入口 | 路径 | 说明 |
| --- | --- | --- |
| 1.x 稳定版快照 | `/docs/v1.0/` | {{v1.version}} 稳定版文档，生产使用请固定此路径 |
| latest 别名 | `/docs/latest/` | 始终指向最新文档线；当前指向 `/docs/v2.0/` |
| 2.x 文档线 | `/docs/v2.0/` | 2.0 独立文档线；版本与升级说明以 2.0 文档为准 |

升级到任意 1.x 版本后，可继续使用 `/docs/latest/` 获取最新文档线，或使用 `/docs/v1.0/` 固定到稳定版；历史行为以对应版本的更新日志为准。

:::note

**版本策略**：1.0–1.14 统归于 `/docs/v1.0/` 版本线；`/docs/v2.0/` 为 2.0 独立文档线（2.0.0rc1 基于 1.13.1 core，1.14 能力待同步），`/docs/v1.0/` 保留 1.x 稳定版快照。

:::
