---
title: "成本与耗时"
description: "上报 token、API 调用与预估费用，读取排队/执行耗时，聚合跨任务成本，并用 1.13 预算护栏限制单任务消耗。"
slug: /cost-tracking
sidebar_label: "成本与耗时"
sidebar_position: 4
---

1.1 起，任务记录会保存执行耗时与业务成本。耗时由 NeoTask 自动计算；成本需要执行器主动上报 token、API 调用次数与预估费用。NeoTask 只做累加与查询，不负责定价、计费或对账。

## 使用场景

- LLM 或外部 API 任务：在执行器内用 `report_cost()` 累加 token、API 调用次数与预估费用。
- 按任务或父子批次聚合消耗：用 `get_cost_summary(task_ids)` 在存储层直接完成聚合，无需逐个读入任务记录。
- 排查排队与执行耗时：读取任务记录中的 `queue_wait_ms` 与 `duration_ms`。
- 订阅 `task.cost_reported` 事件，把用量推送到监控或计费系统。
- 1.13 为单任务设置 `max_cost` / `max_tokens` 预算上限，超限时自动以 `BUDGET_EXCEEDED` 终结。

## 自动耗时字段

| 字段 | 计算方式 | 何时写入 |
| --- | --- | --- |
| `queue_wait_ms` | `started_at - created_at` | 任务开始执行时 |
| `duration_ms` | `completed_at - started_at` | 进入终态时 |

两个字段出现在 `get_result()` 与 `get_task()` 的返回中。任务重试时计时会重新开始，旧一轮的数值被覆盖；成本则相反，历次执行的消耗都会累加。

## 上报成本

```python
from neotask import report_cost

async def llm_task(data):
    response = await call_model(data["prompt"])
    report_cost(
        tokens_in=120,
        tokens_out=48,
        api_calls=1,
        estimated_cost=0.0012,
        currency="USD",
    )
    return {"text": response}
```

`report_cost()` 是同步函数，在异步任务与线程执行的同步任务中都可直接调用，不需要 `await`。进程执行器拿不到该上下文，改为在父进程调用 `pool.report_cost(task_id, ...)`。

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `tokens_in` / `tokens_out` | `0` | 输入与输出 token 数，累加 |
| `api_calls` | `0` | 外部 API 调用次数，累加 |
| `estimated_cost` | `None` | 本次费用金额；`None` 时只累加其它字段 |
| `currency` | `None` | 币种标识，如 `USD` |

- 多次上报按字段累加，任务记录中的 `estimated_cost` 是总额，`cost_tracking` 保存明细与币种。
- 币种以首次上报为准；同一任务内出现不同币种时标记为 `MIXED`，避免把不同币种金额静默相加。
- 终态任务仍接受追加成本，适合父进程在子任务结束后才拿到用量数据的场景。
- 执行器内上报返回 `bool`；不在任务上下文中（如进程执行器）返回 `False`。

## 预算护栏（1.13）

提交任务时可设置 `max_cost`（非负有限金额）与 `max_tokens`（非负整数，累计 `tokens_in + tokens_out`）：

```python
task_id = pool.submit(
    {"prompt": "..."},
    max_cost=0.5,
    max_tokens=10_000,
)
```

- 在 `apply_cost()` 落库成本后单点判定，**严格大于**上限才触发（等于上限不触发）。
- 越界任务以 `FAILED` 终结，`error_info.code = "BUDGET_EXCEEDED"`、`retryable = false`、`failure_reason = "budget_exceeded"`，保留已累计成本，不自动重试、不进死信（沿用 `task.failed` 事件，`reason="budget_exceeded"`）。
- 终态任务追加成本只累加，不改写状态与错误。
- 执行体内可用 `remaining_budget()` 读取只读预算快照（`remaining_cost` / `remaining_tokens` / `exceeded` 等），在调用间主动止损；无预算上限、上下文外或进程执行器返回 `None`。
- 预算是协作式的，不中断在途模型调用；进程执行器改用 `pool.report_cost(task_id, ...)` 上报，同样触发判定。
- `explain_task()` 在配置预算时附带可选 `budget` 段；SQLite 老库自动补 `max_cost` / `max_tokens` 列。

完整语义与示例见 [预算护栏](../concepts/budget-guard.md)。

## 聚合查询

```python
summary = pool.get_cost_summary(child_ids)
print(summary)
# {
#   "task_count": 20, "tasks_with_cost": 18,
#   "tokens_in": 2400, "tokens_out": 960,
#   "api_calls": 20, "estimated_cost": 0.024, "currency": "USD"
# }

total = pool.get_cost_summary()   # task_ids=None 时聚合全部任务
```

| 字段 | 说明 |
| --- | --- |
| `task_count` | 参与聚合的任务数 |
| `tasks_with_cost` | 至少有一条成本记录的任务数 |
| `tokens_in` / `tokens_out` / `api_calls` | 明细累加值 |
| `estimated_cost` | 金额累加值；浮点数，不适用于财务结算 |
| `currency` | 唯一币种、空字符串或 `MIXED` |

聚合在存储层完成，不需要把任务记录逐个读入进程。`task_ids` 中不存在的 ID 会被忽略，不会报错。

## 成本事件

```python
async def on_cost(event):
    print(event.task_id, event.data)
    # {"tokens_in": 120, "tokens_out": 48, "api_calls": 1,
    #  "estimated_cost": 0.0012, "currency": "USD"}

pool.event_bus.subscribe("task.cost_reported", on_cost)
```

`task.cost_reported` 的负载是**本次上报**的明细，不是累计值。`event.data` 中只有本次传入的字段，未传 `currency` 时不含该键。该事件没有专用便捷方法，使用 `event_bus.subscribe()` 订阅。

## 边界

- 费用完全由调用方提供，NeoTask 不解析模型价格，也不校验金额单位。
- 重试与人工重试产生的成本都会保留并累加；任务最终失败也不影响已记录的消耗。
- 终态清理删除任务时会一并删除成本明细，需要长期成本报表时应定期聚合后外部归档。
- 事件可能因有界队列丢弃而缺失，成本汇总请以 `get_cost_summary()` 的存储结果为准。

:::note

**相关页面：**[API 参考](../reference/api-reference.md) · [任务关联与共享上下文](../concepts/task-context.md) · [监控与健康检查](./monitoring.md) · [任务生命周期](../concepts/task-lifecycle.md)

:::

## 注意事项与建议

- 费用完全由调用方提供，NeoTask 不解析模型价格也不校验金额单位；`estimated_cost` 为浮点数，不适用于财务结算。
- 耗时字段在任务重试时重新计时、旧值被覆盖；成本则保留历次消耗并累加，任务最终失败也不影响已记录的数据。
- 进程执行器拿不到上报上下文，需在父进程调用 `pool.report_cost(task_id, ...)`；执行器内上报返回 `bool`，不在任务上下文中返回 `False`。
- 币种以首次上报为准，同一任务内出现不同币种时标记为 `MIXED`，避免把不同币种金额静默相加。
- `task.cost_reported` 的负载是本次上报的明细而非累计值，且可能因有界队列丢弃而缺失；成本汇总以 `get_cost_summary()` 的存储结果为准。
- 终态清理删除任务时会一并删除成本明细，需要长期成本报表时应定期聚合后外部归档。
- 预算护栏（1.13）是协作式的：不中断在途调用，只在成本上报或任务收尾落库时判定；严格大于上限才触发 `BUDGET_EXCEEDED`，超限任务不重试、不进死信但保留已累计成本。
- 执行体内用 `remaining_budget()` 判空后读取预算快照；进程执行器返回 `None`，改用 `pool.report_cost(task_id, ...)` 上报，同样会触发预算判定。
