---
title: "智能体嵌入"
description: "NeoTask 智能体嵌入总览：按需求选择等待、上下文、进度、快照、限流与运维页面。"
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

## 注意事项与建议

- `rate_limit_key` 仍是进程内限流，不是 Redis 全局配额；多节点需要全局配额时应在业务侧另行控制。
- process 执行器不跨进程传播 ContextVar，`current_task()` 返回 `None`，需要显式传参；进度上报与 checkpoint 也不可用。
- NeoTask 不发布官方 Docker/Compose/Helm，容器化与部署由宿主负责。
- 本页只做导航，具体参数、默认值与版本差异以各功能页面与配置参考为准。
- 最小示例使用 memory 后端，进程退出即丢失状态；需要持久化或跨重启时改用 SQLite / Redis 并参考对应页面。
