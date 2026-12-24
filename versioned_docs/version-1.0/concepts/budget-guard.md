---
title: "预算护栏"
description: "1.13 任务级 max_cost / max_tokens 预算护栏：严格大于触发 BUDGET_EXCEEDED、remaining_budget 与协作式边界。"
slug: /budget-guard
sidebar_label: "预算护栏"
sidebar_position: 13
---

1.13 为单个任务提供可选的成本与 Token 上限：`max_cost` / `max_tokens`。累计用量**严格超过**上限时，任务以 `BUDGET_EXCEEDED` 终结，保留已累计成本，不自动重试、不进死信。护栏是协作式的，不会中断进行中的模型调用。

## 使用场景

- 智能体调用模型或外部 API 时，为每个任务设置金额或 Token 上限，避免异常循环导致费用失控。
- 批量生成任务按预算分档，超限任务直接失败并保留已消耗成本用于对账。
- 执行器在多次模型调用之间读取 `remaining_budget()`，提前收尾并返回部分结果。

## 提交时设置上限

```python
from neotask import remaining_budget, report_cost

async def call_model(data):
    for prompt in data["prompts"]:
        result = await call_model_once(prompt)
        report_cost(
            tokens_in=result.tokens_in,
            tokens_out=result.tokens_out,
            api_calls=1,
            estimated_cost=result.cost,
            currency="USD",
        )
        budget = remaining_budget()
        if budget and budget["exceeded"]:
            return {"stopped": True, "done": False}
    return {"done": True}

with TaskPool(call_model, TaskPoolConfig.memory()) as pool:
    task_id = pool.submit(
        {"prompts": ["..."]},
        max_cost=0.5,        # 非负有限金额；None 表示不限
        max_tokens=10_000,   # tokens_in + tokens_out 上限；None 表示不限
    )
```

| 参数 | 类型 | 校验 |
| --- | --- | --- |
| `max_cost` | `float \| None` | 非负有限值；拒绝 bool、负数、NaN / Inf 与错误类型 |
| `max_tokens` | `int \| None` | 非负整数；累计口径为 `tokens_in + tokens_out` |

- 非法值抛 `InvalidTaskFieldError`，任务不会入库；缺省 `None` 表示不限。
- 可用入口：`submit()` / `submit_async()`、`submit_many()`、`submit_batch()`（批量级默认值与条目覆盖）、`submit_chain()`（首段与每段步骤）、`create_pending_task()`，以及 `TaskScheduler` 的 `submit` / `submit_delayed` / `submit_at` / `submit_many` / `submit_chain`。
- `submit_batch()` 的条目只有在为映射、`data` 为映射且包含 `max_cost` 或 `max_tokens` 时按结构化条目解析，未给出的字段继承批量默认值；原始条目保持 `data` 原样并应用批量默认值。
- 字段随任务持久化：Memory / Redis 无需迁移；SQLite 老库启动时自动补列。

## 判定与终态

判定在 `TaskLifecycleManager.apply_cost()` 单点完成：执行器内 `report_cost()`、外部 `pool.report_cost()`、Worker 成功 / 失败 / 重试 / 取消收尾落库成本都经由这里。

| 条件 | 结果 |
| --- | --- |
| `estimated_cost > max_cost` 或 `tokens_in + tokens_out > max_tokens` | 任务以 `FAILED` 终结，`error_info.code = "BUDGET_EXCEEDED"`、`retryable = false`、`failure_reason = "budget_exceeded"` |
| 等于上限 | 不触发 |
| 任务已终态后追加成本 | 只累加成本，不改写状态与错误 |

- 超限任务不进入自动重试、不投递死信（与业务失败一致），已累计的成本字段保留。
- 沿用 `task.failed` 事件，`reason="budget_exceeded"`；不新增事件类型。
- 预算终结后若 handler 仍继续执行并返回，Worker 的完成写入会被终态守卫拒绝（日志中的 `already in terminal state` 属预期竞态日志），不会改回 `success`。
- 进程执行器不透传 ContextVar：在父进程用 `pool.report_cost(task_id, ...)` 上报同样触发预算判定。

## 执行体内查询 remaining_budget()

```python
from neotask import remaining_budget

snapshot = remaining_budget()
```

- 返回只读副本，字段包含 `max_cost`、`max_tokens`、`estimated_cost`、`tokens_in`、`tokens_out`、`tokens_used`、`remaining_cost`、`remaining_tokens`、`cost_exceeded`、`tokens_exceeded`、`exceeded`。
- 快照包含已落库累计用量与本次执行已通过 `report_cost()` 登记但尚未落库的用量。
- async / thread 执行器可见；任务未配置预算上限、不在任务执行上下文或使用进程执行器时返回 `None`。
- 仅用于提前止损，不会强制取消任务；是否停止由 handler 自行决定。

## 与 explain_task 和成本聚合配合

```python
info = pool.explain_task(task_id)
print(info.get("budget"))  # 仅配置预算上限时出现
# {"max_cost": 0.5, "max_tokens": 10000, "estimated_cost": 0.52, ...}

print(pool.get_cost_summary(task_ids))
```

- `explain_task()` 仅在任务配置任一预算上限时附加可选 `budget` 段，`schema_version` 仍为 `1`；`BUDGET_EXCEEDED` 会生成确定性建议（提高上限或降低用量后手动重试）。
- 结果视图不新增预算字段；预算配置与用量通过任务记录与 `explain_task()` 查看。
- 成本聚合仍使用 `get_cost_summary()`，超限失败任务的已消耗成本照常计入。

## 边界

- **协作式而非强制中断**：预算护栏不能打断正在进行的模型调用或阻塞 IO，只在成本上报或任务收尾落库时生效；需要尽快止损时在调用之间主动 `report_cost()` 并检查 `remaining_budget()`。
- 取消不退款：取消路径已上报成本仍落库并保留；预算与取消叠加时以先落库的终态为准。
- 费用与 Token 完全由调用方上报，NeoTask 不解析模型价格；`estimated_cost` 为浮点数，不适用于财务结算。
- 终态清理删除任务时会一并删除成本明细，需要长期账单时应定期聚合后外部归档。

## 注意事项与建议

- 判定是**严格大于**：等于上限不会触发；若希望“到达上限即停”，请在业务侧按 `remaining_budget()` 判断。
- `remaining_budget()` 在无预算上限或进程执行器中返回 `None`，调用方必须判空；进程执行器改用 `pool.report_cost(task_id, ...)` 上报。
- 预算不会中断在途调用，不能当作强制取消或实时止损开关；高费用场景应在每次调用之间检查预算。
- 超限任务不重试、不进死信，但保留已累计成本；排查时用 `explain_task()` 的 `budget` 段与 `error_info.code="BUDGET_EXCEEDED"`。
- 长期账单请定期 `get_cost_summary()` 聚合归档，终态清理会一并删除成本明细。
