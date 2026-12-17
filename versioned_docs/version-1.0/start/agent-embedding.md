---
title: "智能体嵌入"
description: "NeoTask 智能体嵌入总览：按需求选择等待、上下文、进度、快照、限流与运维页面。"
slug: /agent-embedding
sidebar_label: "智能体嵌入"
sidebar_position: 6
---

NeoTask 是嵌入宿主进程的执行 SDK，不是独立服务。本页只做导航：每个功能都有独立页面，避免把概念堆在一起。

## 按需求选择

| 需求 | 页面 |
| --- | --- |
| 同步线程 / async 端点等待结果 | [集成指南：Python 与 HTTP](./integration.md#python) |
| handler 内读取 task_id / parent / metadata | [任务关联与共享上下文：current_task](../concepts/task-context.md) |
| 父任务成功后继续下一步 | [任务依赖与链式提交](../concepts/task-dependencies.md) |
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

## 边界

- `rate_limit_key` 仍是进程内限流，不是 Redis 全局配额。
- process 执行器不跨进程传播 ContextVar，`current_task()` 返回 `None`。
- NeoTask 不发布官方 Docker/Compose/Helm；容器化由宿主负责。
