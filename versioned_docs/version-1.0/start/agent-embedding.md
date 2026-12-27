---
title: "智能体嵌入"
description: "NeoTask 智能体嵌入总览：按需求选择等待、流式回收、预算护栏、重试分类、Blackboard、Session、Evals、Analytics、Checkpoint 回退、验证配方与运维页面。"
slug: /agent-embedding
sidebar_label: "智能体嵌入"
sidebar_position: 6
---

NeoTask 是嵌入宿主进程的执行 SDK，不是独立服务。本页只做导航：每个功能都有独立页面，避免把概念堆在一起。

## 使用场景

- 在宿主进程（Web 服务、CLI 或智能体运行时）中嵌入 NeoTask 时，按需求快速定位对应功能页面。
- 需要同步等待结果、读取 `current_task()`、展示多阶段进度或向 UI 暴露 `snapshot()` 时按表格选取入口。
- 需要按用户 / API Key 限流、控制结果 TTL 或使用 cluster status / 死信 / compact 运维视图时查找对应文档。
- 想先看一个最小可运行示例确认嵌入方式。

## 按需求选择

| 需求 | 页面 |
| --- | --- |
| 同步线程 / async 端点等待结果 | [集成指南：Python 与 HTTP](./integration.md#python) |
| 多任务等待、`wait_any` 与流式回收 | [多任务等待与流式回收](../concepts/result-waiting.md) |
| 限制单任务成本 / Token 消耗 | [预算护栏](../concepts/budget-guard.md) |
| 区分可重试与不可重试失败 | [重试策略 RetryPolicy：失败分类](../concepts/retry-policy.md#failure-classification) |
| 生产环境起始配置 | [生产配置预设](./configuration.md#production-preset) |
| 按任务路由执行器 / 多父汇合配方 | [自定义执行器](../concepts/custom-executor.md#executor-routing) · [任务依赖](../concepts/task-dependencies.md#local-fan-in) |
| handler 内读取 task_id / parent / metadata | [任务关联与上下文：current_task](../concepts/task-context.md) |
| 按会话共享上下文或关联任务 | [共享上下文 Blackboard](../concepts/blackboard.md) · [Session 会话维度](../concepts/session.md) |
| 上报评估、按会话聚合质量与成本 | [评估上报 Evals](../concepts/evaluations.md) · [只读质量报表 Analytics](../reliability/analytics.md) |
| 验证不通过时重写（反思循环） | [验证 / 反思配方](./verify-reflect-recipe.md) |
| 父任务成功后继续下一步 | [任务依赖与链式提交](../concepts/task-dependencies.md) · [断点续跑与回退](../reliability/checkpoint.md#checkpoint-history-rollback) |
| 多阶段进度 `2/3 · inference` | [进度子步骤](../concepts/progress.md) |
| 给智能体/UI 展示运行态 | [展示快照 snapshot](../reference/snapshot.md) |
| 按用户 / API Key 限流 | [分组限流：rate_limit_key](../concepts/group-limits.md) |
| 结果 TTL、手动清理 | [持久化与清理](../concepts/persistence.md) |
| cluster status / 死信 / compact | [运维与诊断](../reference/operations.md) |
| FastAPI / LangGraph 示例 | [GitHub examples](https://github.com/neopen/neotask/tree/main/examples) |

## 最短示例

```python
from neotask import TaskPool, TaskPoolConfig, current_task, report_progress

async def handler(data):
    task = current_task()
    await report_progress(0.5, "inference", step=2, total_steps=3)
    return {"task_id": task.task_id, "text": data["prompt"]}

async def main():
    with TaskPool(handler, TaskPoolConfig.memory()) as pool:
        task_id = pool.submit({"prompt": "hello"}, rate_limit_key="user:42")
        result = await pool.wait_for_result_async(task_id, timeout=30)
        print(result, pool.snapshot())
```

## 智能体实践（1.13–1.14）

| 实践 | 要点 | 示例 / 相关页面 |
| --- | --- | --- |
| 流式消费 | 每完成一条即处理用 `iter_results_async()` / `as_completed()`；只取首个终态用 `wait_any()`；全量且按输入顺序用 `wait_all()` | `examples/37_streaming_results.py` · [多任务等待与流式回收](../concepts/result-waiting.md) |
| 预算护栏 | 提交时设 `max_cost` / `max_tokens`；调用之间 `report_cost()` 并检查 `remaining_budget()` 提前止损 | `examples/38_budget_guard.py` · [预算护栏](../concepts/budget-guard.md) |
| 重试分类 | 输入校验 / 策略拒绝抛 `NonRetryableError`；上游 429 / 5xx 用 `report_failure(..., retryable=True)` | `examples/39_retry_classification.py` · [重试策略](../concepts/retry-policy.md) |
| 产物引用 | 大结果外置到对象存储，任务只保留 `uri`、`sha256`、`bytes` 等小型引用 | [成本与耗时](../reliability/cost-tracking.md) |
| 取消边界 | 取消不退款，已上报成本保留；async 任务可注入取消，thread / process 无法强制中断 | [故障恢复](../reliability/failure-recovery.md) |
| 追踪透传 | 用 `metadata` 放 `trace_id` / `run_id`，用 `parent_task_id` 与 `submit_chain` 表达血缘 | [任务关联与上下文](../concepts/task-context.md) |
| 验证 / 反思配方（1.14） | 生产者保存 checkpoint、验证者区分临时故障与 `NonRetryableError`；质量拒绝后用 `rollback_checkpoint(reason=...)` 回退生产者进入下一轮 | `examples/40_verify_reflect_recipe.py` · [验证 / 反思配方](./verify-reflect-recipe.md) |
| 会话与质量复盘（1.14） | 提交时传 `session_id`；用 `report_evaluation` 记录评分，并用 `neotask analytics` 按会话聚合成功率、重试与成本 | [Session 会话维度](../concepts/session.md) · [评估上报](../concepts/evaluations.md) · [质量报表](../reliability/analytics.md) |

- 流式迭代提前退出必须关闭流（同步 `with` / `close()`，异步 `await stream.aclose()`）；同步 `as_completed()` 不可在 `TaskPool` 事件循环线程内调用。
- 预算是协作式的，不中断在途模型调用；进程执行器不透传 ContextVar，`remaining_budget()` 返回 `None`，改用 `pool.report_cost(task_id, ...)`。
- 1.14 的 Blackboard 外部后端（SQLite / Redis）在 handler 内必须使用 `pool.context_*_async`；评估分数不被解释，也不影响调度或预算。

## 边界

- `rate_limit_key` 仍是进程内限流，不是 Redis 全局配额。
- process 执行器不跨进程传播 ContextVar，`current_task()` 返回 `None`。
- NeoTask 不内置产物存储、引用解析、模型网关或追踪 SDK；这些由宿主或伴随组件负责。
- NeoTask 不发布官方 Docker/Compose/Helm；容器化由宿主负责。

## 注意事项与建议

- `rate_limit_key` 仍是进程内限流，不是 Redis 全局配额；多节点需要全局配额时应在业务侧另行控制。
- process 执行器不跨进程传播 ContextVar，`current_task()` 返回 `None`，需要显式传参；进度上报与 checkpoint 也不可用。
- NeoTask 不发布官方 Docker/Compose/Helm，容器化与部署由宿主负责。
- 本页只做导航，具体参数、默认值与版本差异以各功能页面与配置参考为准。
- 最小示例使用 memory 后端，进程退出即丢失状态；需要持久化或跨重启时改用 SQLite / Redis 并参考对应页面。
