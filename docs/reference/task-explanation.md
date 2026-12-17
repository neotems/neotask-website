---
title: "任务解释 explain_task"
description: "v1.11 只读解释 schema v1：队列、依赖阻塞、重试与确定性建议。"
slug: /task-explanation
sidebar_label: "任务解释 explain_task"
sidebar_position: 5
---

`explain_task()` 汇总任务当前的排队、依赖与重试状态，用于排障和宿主展示。输出是稳定的只读 schema，不包含任务 `data` 与 `result`。

## 调用

```python
info = pool.explain_task(task_id)              # 同步
info = await pool.explain_task_async(task_id)  # 异步
```

任务不存在返回 `None`。`TaskScheduler` 提供同名委托方法。

## 输出

```python
{
    "schema_version": 1,
    "task_id": "TSK...",
    "status": "pending",
    "priority": 2,
    "node_id": "",
    "queue": {"queued": False, "delayed": False},
    "dependency": {
        "parent_task_id": "TSK...",
        "parent_trigger": "success",
        "parent_status": "running",
        "blocked": True,
    },
    "retry": {
        "retry_count": 0,
        "max_retries": 3,
        "retry_delay": 1.0,
        "backoff": "linear",
        "max_delay": None,
        "next_delay": 1.0,
    },
    "last_error": {"code": None, "retryable": False},
    "suggestions": ["parent is still running; child will be released after parent SUCCESS"],
}
```

| 字段 | 说明 |
| --- | --- |
| `queue` | `queued` 为即时队列，`delayed` 为延迟队列；都为 `false` 表示未排队 |
| `dependency` | 父任务、触发方式、父状态与是否阻塞 |
| `retry` | 生效的重试参数；`next_delay` 为下一次重试延迟，预算耗尽为 `null` |
| `last_error` | 取自 `error_info` 的稳定错误码与可重试标记 |
| `suggestions` | 按确定性规则生成的原因与操作建议 |

## 使用场景

- 判断子任务是否因父任务尚未成功而阻塞。
- 查看任务在即时队列还是延迟队列，以及下一次重试延迟。
- 在 Web 任务详情与运维脚本中输出统一诊断。

```python
info = pool.explain_task(task_id)
for line in info["suggestions"]:
    print(line)
```

## 边界

- 只读；不加载、不返回 `data` / `result`，也不触发状态变化。
- schema 只做增量字段扩展；不兼容调整会提升 `schema_version`。
- 建议文案是确定性规则，不做概率诊断。
- 相关页面：[任务依赖](../concepts/task-dependencies.md) · [重试策略](../concepts/retry-policy.md) · [优先级队列](../concepts/priority-queue.md)

## 注意事项与建议

- 只读接口：不加载也不返回 `data` / `result`，调用不会改变任务状态，可以放心用于排障与宿主展示。
- schema 只做增量字段扩展，不兼容调整会提升 `schema_version`；解析方应按 `schema_version` 判断兼容性。
- 建议文案由确定性规则生成，不做概率诊断，适合展示与脚本辅助，不要当作业务决策的唯一依据。
- 任务不存在时返回 `None`，调用方需自行判空；`TaskScheduler` 提供同名委托方法。
- 判断子任务是否被阻塞看 `dependency.blocked`；`queue.queued` 与 `queue.delayed` 均为 `false` 表示未排队，重试预算耗尽时 `retry.next_delay` 为 `null`。