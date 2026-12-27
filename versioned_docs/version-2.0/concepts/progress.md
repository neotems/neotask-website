---
title: "进度子步骤"
description: "report_progress 的 step/total_steps 阶段、事件负载、落库与 UI 展示。"
slug: /progress
sidebar_label: "进度子步骤"
sidebar_position: 10
---

1.10 在百分比进度之外增加可选阶段，让长任务可以显示 `2/3 · inference`。`progress` 仍是唯一权威值；`step/total_steps` 只用于展示。

## 使用场景

- 长任务展示多阶段进度：用 `step` / `total_steps` 显示 `2/3 · inference` 这样的阶段与百分比。
- 让任务详情页、操作台或宿主 UI 展示百分比与当前阶段。
- 配合 `task.progress` 事件把进度推给看板或订阅方。

## API

```python
from neotask import report_progress

async def handler(data):
    for step, label in enumerate(("load", "infer", "post"), start=1):
        await report_progress(
            step / 3,
            label,
            step=step,
            total_steps=3,
        )
    return {"ok": True}
```

线程执行器使用 `report_progress_sync()`；签名相同。

| 参数 | 说明 |
| --- | --- |
| `progress` | 0.0–1.0，唯一权威进度 |
| `message` | 可选阶段描述 |
| `step` | 阶段序号，从 1 开始 |
| `total_steps` | 阶段总数 |

`step` 与 `total_steps` 必须同时提供，且 `1 <= step <= total_steps`；否则抛 `InvalidTaskFieldError`。

## 落库与事件

- 任务记录字段：`progress_step`、`progress_total_steps`；未上报为 `null`。
- `task.progress` 事件：`{progress, message, step, total_steps, timestamp}`。
- 旧任务缺少字段时按 `null` 读取；进度写入节流与旧版本一致。
- 任务列表与详情显示 `2/3 · inference`；没有阶段时保持百分比 + message。

## 边界

- 阶段只是展示元数据，不参与完成判定、优先级或重试决策。
- 进程执行器拿不到 ContextVar，`report_progress()` 在其中不可用。
- 相关页面：[任务上下文](../concepts/task-context.md) · [监控与健康检查](../reliability/monitoring.md)

## 注意事项与建议

- `step` 与 `total_steps` 必须同时提供并满足 `1 <= step <= total_steps`，否则抛 `InvalidTaskFieldError`。
- `progress` 仍是唯一权威值，任务成功后自动置 1.0；阶段只是展示元数据，不参与重试或优先级决策。
- 进程执行器拿不到 ContextVar，`report_progress()` 不可用，改用异步或线程执行器。
- 进度写入有节流，阶段字段未上报时为 `null`，不要依赖它做时序控制。
