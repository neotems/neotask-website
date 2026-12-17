---
title: "重试策略 RetryPolicy"
description: "v1.11 RetryPolicy：fixed / linear / exponential 退避、延迟上限与提交冲突校验。"
slug: /retry-policy
sidebar_label: "重试策略 RetryPolicy"
sidebar_position: 8
---

1.11 新增任务级重试策略，用统一的 `RetryPolicy` 表达退避方式与延迟上限。默认行为仍是线性退避，兼容旧版本。

## 使用场景

- 依赖方临时扰动时的退避重试：用 `exponential` 加 `max_delay` 控制重试压力。
- 固定节奏重试用 `fixed`，默认线性 `linear` 用于温和递增。
- 只想给单个任务定制退避而不改池配置：`submit(..., retry_policy=...)`。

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

## 注意事项与建议

- 同时传 `retry_policy` 与冲突的 `max_retries` / `retry_delay` 会抛 `InvalidTaskFieldError`。
- 所有模式都受 `max_delay` 封顶且不引入 jitter；需要抖动时在业务内自行处理。
- 延时与周期入口暂不接受 `retry_policy`，需要时在任务内部自行控制重试。
- `max_retries=0` 关闭自动重试；用 `explain_task()` 读取生效参数与下一次延迟 `next_delay`。