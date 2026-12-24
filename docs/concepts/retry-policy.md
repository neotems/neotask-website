---
title: "重试策略 RetryPolicy"
description: "v1.11 RetryPolicy：fixed / linear / exponential 退避、延迟上限与提交冲突校验；v1.13 失败分类与可重试业务失败。"
slug: /retry-policy
sidebar_label: "重试策略 RetryPolicy"
sidebar_position: 8
---

1.11 新增任务级重试策略，用统一的 `RetryPolicy` 表达退避方式与延迟上限。1.13 进一步区分失败类别：普通异常自动重试、`NonRetryableError` 零重试、`report_failure(..., retryable=True)` 进入重试链路。默认行为仍是线性退避，兼容旧版本。

## 使用场景

- 依赖方临时扰动时的退避重试：用 `exponential` 加 `max_delay` 控制重试压力。
- 固定节奏重试用 `fixed`，默认线性 `linear` 用于温和递增。
- 只想给单个任务定制退避而不改池配置：`submit(..., retry_policy=...)`。
- 按失败类别决定是否重试：输入校验 / 内容策略拒绝用 `NonRetryableError`，上游 429 / 5xx 用 `report_failure(..., retryable=True)`。

## 用法

```python
from neotask import RetryPolicy

policy = RetryPolicy(
    max_retries=5,
    delay=2.0,
    backoff="exponential",
    max_delay=30.0,
)

pool.submit(data, retry_policy=policy)
```

`retry_policy` 接受 `RetryPolicy` 或字典，例如 `{"max_retries": 3, "backoff": "fixed"}`。可作用于即时提交、`create_pending_task`、`submit_chain` 的每一段，以及 `TaskScheduler.submit` / `TaskEngine.submit`。

## 延迟公式

第 `attempt` 次重试从 1 开始：

| `backoff` | 延迟 |
| --- | --- |
| `fixed` | `delay` |
| `linear`（默认） | `delay × attempt` |
| `exponential` | `delay × 2^(attempt-1)` |

所有模式都受 `max_delay` 封顶；不引入 jitter，保证时序确定、可测试。

## 冲突与默认

- 同时传入 `retry_policy` 与 `max_retries` / `retry_delay` 且值不一致时，抛 `InvalidTaskFieldError`。
- 未提供 `retry_policy` 时沿用任务级 `max_retries` / `retry_delay`，缺省继承池配置。
- 延迟与周期入口暂不接受 `retry_policy`；需要时在任务内部自行控制重试。
- `max_retries=0` 表示不自动重试。

## 查看结果

```python
task = pool.get_task(task_id)
print(task["retry_backoff"], task["retry_max_delay"], task["retry_count"])

info = pool.explain_task(task_id)
print(info["retry"])  # backoff / max_delay / next_delay
```

`explain_task().retry.next_delay` 给出下一次重试延迟；重试预算耗尽时为 `null`。完整说明见 [任务解释](../reference/task-explanation.md)。

## 失败分类与重试（1.13） {#failure-classification}

| 失败类别 | 触发方式 | `error_info` | 重试 / 死信 | 典型场景 |
| --- | --- | --- | --- | --- |
| 普通异常 | handler 抛出非 `NonRetryableError` 的 `Exception` | `HANDLER_ERROR`，`retryable=true` | 按 `max_retries` / 退避重试；耗尽后 `FAILED` 并进死信（Redis） | 网络抖动、临时依赖不可用、代码异常 |
| 不可重试异常 | `raise NonRetryableError(...)` | `NON_RETRYABLE_ERROR`，`retryable=false` | 零重试、零死信、`retry_count` 不变；`failure_reason=null` | 输入 / 提示词校验失败、内容策略拒绝、无权限资源 |
| 可重试业务失败 | `report_failure(reason, detail, retryable=True)` | `BUSINESS_FAILURE`，`retryable=true`，保留 `failure_reason` | 走既有重试 / 退避；耗尽后进死信；重试成功清除 `failure_reason` | 上游限流 429、5xx 等临时性业务失败 |
| 默认业务拒绝 | `report_failure(reason, detail)`（默认 `retryable=False`） | `BUSINESS_FAILURE`，`retryable=false`，`failure_reason=reason` | 直接 `FAILED`，零重试、零死信 | 审核不通过、风控拒绝、业务规则不允许 |

```python
from neotask import NonRetryableError, report_failure

async def call_model(data):
    if not data.get("prompt"):
        raise NonRetryableError("invalid prompt")               # 零重试、零死信
    if data.get("upstream_busy"):
        report_failure("upstream_busy", "429", retryable=True)  # 进入重试 / 死信链路
        return {"retried": True}
    return {"ok": True}
```

- 选择原则：重试只对“同一输入再执行一次可能成功”的失败有意义；输入校验失败、内容策略拒绝用 `NonRetryableError`，避免浪费 `max_retries` 与成本。
- `NonRetryableError` 从 `neotask` 顶层导出，类属性 `code="NON_RETRYABLE_ERROR"`；Worker 直接 `fail_task`，不计入 `retry_count` 消耗、不投递死信，沿用 `task.failed` 事件。
- `report_failure(..., retryable=True)` 仅在执行体内有效；`TaskPool.report_failure[_async]` / `TaskScheduler.report_failure[_async]` 不提供 `retryable` 参数，父进程仍只能直接终结任务。
- async / thread 执行器可在 handler 内使用 `NonRetryableError` 与 `report_failure(retryable=True)`；process 执行器不透传 ContextVar，父进程用 `pool.report_failure(task_id, reason)`。
- `max_retries=0` 关闭普通异常与可重试业务失败的自动重试，但不改变 `NonRetryableError` 的零重试语义。
- `explain_task()` 对 `NON_RETRYABLE_ERROR` 给出“修复输入或原因后重新提交”的确定性建议；`BUDGET_EXCEEDED` 给出提高上限或降低用量的建议。详见 [任务解释](../reference/task-explanation.md)。

## 注意事项与建议

- 同时传 `retry_policy` 与冲突的 `max_retries` / `retry_delay` 会抛 `InvalidTaskFieldError`。
- 所有模式都受 `max_delay` 封顶且不引入 jitter；需要抖动时在业务内自行处理。
- 延时与周期入口暂不接受 `retry_policy`，需要时在任务内部自行控制重试。
- `max_retries=0` 关闭自动重试；用 `explain_task()` 读取生效参数与下一次延迟 `next_delay`。
- 输入校验失败、内容策略拒绝等确定性失败用 `NonRetryableError`（零重试、零死信、`retry_count` 不变）；上游 429 / 5xx 等临时性业务失败用 `report_failure(..., retryable=True)` 进入既有重试 / 死信链路。
- `pool.report_failure[_async]` 不提供 `retryable` 参数；只有执行体内（async / thread）可用 `NonRetryableError` 与 `report_failure(retryable=True)`，进程执行器由父进程调用 `pool.report_failure(task_id, reason)` 直接终结。