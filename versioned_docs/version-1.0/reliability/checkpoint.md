---
title: "断点续跑"
description: "保存任务中间状态，并在自动重试、手动重试或显式提交时从最近 checkpoint 恢复。"
slug: /checkpoint
sidebar_label: "断点续跑"
sidebar_position: 3
---

1.1 起 NeoTask 支持断点续跑：任务在执行过程中把中间状态写入 checkpoint 仓储，任务被重试或重新提交时，最近一次状态会注入 `data["__checkpoint__"]`，业务代码不必从头开始。它适合分页导入、批量处理、长链路调用等可以按进度切分的任务。

## 功能简介

断点续跑把“任务进度”从执行器内存提升为可持久化的任务数据。每次保存生成一个新版本快照，恢复时总是读取最新版本；它不改变任务的执行模型，仍需要业务代码主动定期保存进度。

| 能力 | 说明 |
| --- | --- |
| 异步/线程执行器直接读写 | `save_checkpoint()` / `load_checkpoint()`（异步）与 `_sync` 版本 |
| 进程执行器或外部读写 | `pool.save_checkpoint(task_id, state)` / `pool.load_checkpoint(task_id)` |
| 三条恢复路径 | 自动重试、手动 `retry()`、显式 `submit(..., resume_from_checkpoint=True)` |
| 自动注入 | 恢复时把最新状态写入 `data["__checkpoint__"]`，Handler 直接读取或调用 `load_checkpoint()` |
| 版本保留 | 每个任务默认保留最近 5 个版本，恢复始终取最新版本 |

关键边界：checkpoint 是**完整快照**而非增量日志，也**不是事务**；它是“帮业务省掉重复工作”的优化，不是恰好一次执行的保证。

## 使用场景

- 分页导入、批量处理、长链路调用等可按进度切分的任务：定期保存中间状态，重试或重新提交时从最近 checkpoint 恢复。
- 任务自动重试或 `retry()` 手动重试时，希望从上次进度继续而不是从头开始。
- 进程执行器的父进程或外部调度组件需要在任务之外读写进度时，使用 `pool.save_checkpoint()` / `pool.load_checkpoint()` 任务级 API。

## 启用与配置

```python
from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig(
    enable_checkpoint=True,        # 默认开启
    checkpoint_keep_versions=5,    # 每个任务保留最近 5 个版本
)
pool = TaskPool(executor=handle, config=config)
```

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `enable_checkpoint` | `True` | 关闭后不创建 checkpoint 仓储；`save_checkpoint()` 返回 0 / `False`，不抛异常 |
| `checkpoint_keep_versions` | `5` | 单个任务保留的版本数；每次保存后裁剪更旧的版本，0 表示不保留 |

`SchedulerConfig` 提供同名字段，并传递给内部 `TaskPool`。三种存储后端都实现了 checkpoint 仓储：memory 保存在进程内，SQLite 写入 `task_checkpoints` 表，Redis 写入 `neotask:ckpt:{task_id}` 哈希。

## 保存与读取

执行器内部使用模块级函数，按执行器类型选择异步或同步版本：

```python
from neotask import load_checkpoint, save_checkpoint
from neotask import load_checkpoint_sync, save_checkpoint_sync

async def async_job(data):
    state = await load_checkpoint() or {"cursor": 0}
    for index in range(state["cursor"], data["total"]):
        await handle_row(index)
        if index % 100 == 0:
            await save_checkpoint({"cursor": index + 1})
    return {"rows": data["total"]}

def thread_job(data):
    state = load_checkpoint_sync() or {"cursor": 0}
    for index in range(state["cursor"], data["total"]):
        handle_row(index)
        if index % 100 == 0:
            save_checkpoint_sync({"cursor": index + 1})
    return {"rows": data["total"]}
```

拿不到执行上下文时（进程执行器的父进程、外部调度组件），使用任务级 API：

```python
version = pool.save_checkpoint(task_id, {"cursor": 42})
state = pool.load_checkpoint(task_id)
```

| 调用位置 | 方法 | 返回值 |
| --- | --- | --- |
| 异步执行器 | `await save_checkpoint(state)` / `await load_checkpoint()` | `bool` / `dict \| None` |
| 线程执行器 | `save_checkpoint_sync(state, timeout=5.0)` / `load_checkpoint_sync(timeout=5.0)` | `bool` / `dict \| None` |
| 进程执行器父进程 / 外部调用 | `pool.save_checkpoint(task_id, state)` / `pool.load_checkpoint(task_id)` | 新版本号，失败为 0 / `dict \| None` |

恢复执行时，除了调用 `load_checkpoint()`，也可以直接读取注入的 `data["__checkpoint__"]`：

```python
async def async_job(data):
    state = data.get("__checkpoint__") or await load_checkpoint() or {"cursor": 0}
    for index in range(state["cursor"], data["total"]):
        await handle_row(index)
        if index % 100 == 0:
            await save_checkpoint({"cursor": index + 1})
    return {"rows": data["total"]}
```

:::note

**返回 False 的含义**：执行器内的函数在任务上下文外被调用、任务已结束或 checkpoint 未启用时返回 `False` / `None`，不抛异常。业务代码应把保存失败视为“这次没有进度可续”，而不是任务失败。

:::

## 工作原理

### 保存链路

每次 `save_checkpoint(state)` 会生成一个新版本，并把“最新状态”和“历史版本”分别维护：

1. **校验上下文**：执行器内通过 ContextVar 找到当前任务的 `CheckpointContext`；上下文不存在、未启用或任务已结束时返回 `False` / `None`。
2. **序列化**：状态被序列化为 JSON 可表示的完整快照；不可序列化会失败，不产生新版本。
3. **写入新版本**：仓储递增版本号，保存状态与时间戳，并把任务记录的 `checkpoint_version` 更新为新版本。
4. **裁剪旧版本**：只保留最近 `checkpoint_keep_versions` 个版本（默认 5，0 表示不保留）。
5. **发布事件**：写入成功后发布 `task.checkpointed` 事件，负载为 `{"version": n}`。

| 存储 | 保存位置 | 跨进程/重启 |
| --- | --- | --- |
| memory | 进程内 checkpoint 仓储 | 进程退出即丢失 |
| SQLite | `task_checkpoints` 表 | 保留 |
| Redis | `neotask:ckpt:{task_id}` 哈希 | 保留，且所有节点共享 |

### 恢复链路

```mermaid
flowchart LR
    A["异常失败 / 手动 retry / 显式 resume 提交"] --> B{"存在 checkpoint？"}
    B -- 否 --> C["使用原始 data 执行"]
    B -- 是 --> D["读取最新版本"]
    D --> E["注入 data['__checkpoint__'] 并写入 checkpoint_version"]
    E --> F["入队，Worker 重新执行 Handler"]
    F --> G["Handler 读取状态，从上次进度继续"]
```

- **自动重试**：任务失败且还有重试预算时，Worker 在把任务置回 `pending` 前注入最新 checkpoint 并随状态一同落库。
- **手动重试**：`pool.retry(task_id)` 重置终态任务时走同一注入逻辑，`retry_count` 保留。
- **显式提交**：`submit(data, task_id="job-1", resume_from_checkpoint=True)` 先创建任务记录并注入 checkpoint，再入队，避免 Worker 抢在注入前执行。
- 恢复只负责“把进度交给 Handler”，Handler 仍从头开始执行函数体，需要自己根据状态跳到续跑位置。

### 为什么仍要求幂等

checkpoint 保存成功只代表“那一刻的进度已落库”。如果进程在**上一次保存之后、下一次保存之前**崩溃，这部分工作会在恢复时重新执行；因此每个可重试步骤仍必须幂等。业务失败（`report_failure`）不触发自动重试，也不会自动续跑，需要显式调用 `retry()`。

## 三种恢复路径

| 路径 | 触发方式 | 行为 |
| --- | --- | --- |
| 自动重试 | 执行抛异常且 `retry_count < max_retries` | 写回最近 checkpoint 到 `task.data`，按 `retry_delay × n` 重新入队 |
| 手动重试 | `pool.retry(task_id)` | 终态任务重置为 `pending`，注入最近 checkpoint 后重新入队；`retry_count` 保留 |
| 显式提交 | `submit(data, task_id="job-1", resume_from_checkpoint=True)` | 先创建任务记录并注入 checkpoint，再入队，避免 Worker 抢先执行 |

显式提交必须同时提供 `task_id`，否则 `resume_from_checkpoint` 不生效，任务按普通提交执行。没有找到 checkpoint 时也不会报错，任务使用原始 `data` 运行。

:::warning

**同一个 `task_id` 不能重复提交**：只要任务记录仍存在（包括已经成功或失败），`submit()` 都会抛 `TaskAlreadyExistsError`。要复用已有记录从断点继续，应调用 `retry(task_id)`；只有记录被删除、或在另一个进程中首次创建时，才使用 `resume_from_checkpoint=True` 的提交方式。

:::

## 版本、事件与查询

每次保存都会生成递增版本号，并把任务记录的 `checkpoint_version` 更新为新版本。超过 `checkpoint_keep_versions` 的旧版本会被裁剪；恢复时总是读取最新版本。

```python
task = pool.get_task(task_id)
print(task["checkpoint_version"])

async def on_checkpointed(event):
    print(event.task_id, event.data)   # {"version": 3}

pool.event_bus.subscribe("task.checkpointed", on_checkpointed)
```

1.1 新增 `task.checkpointed` 事件，`event.data` 形如 `{"version": 3}`。它没有 `on_checkpointed()` 便捷方法，通过 `event_bus.subscribe()` 订阅。

## 生命周期与清理

- 删除任务（`delete()`）会同时删除该任务的 checkpoint。
- 终态清理删除过期任务记录时，一并删除对应 checkpoint；需要跨清理周期恢复时，先调大 `terminal_retention_seconds`。
- memory 后端的 checkpoint 随进程退出丢失；SQLite 与 Redis 的 checkpoint 跨重启保留。
- Redis 模式下 checkpoint 由所有节点共享，任务被其他节点接管后仍能读取最近版本。

## 边界

- `state` 必须可 JSON 序列化，保存的是完整快照而不是增量日志。状态应保持精简，避免把大结果反复写入存储；只保存续跑必需的游标、批次号或幂等键。
- checkpoint 不是事务。保存成功代表业务进度已落库，保存之后、下一次保存之前的工作在恢复时仍会重复执行，因此每个步骤仍需幂等。
- 保留键 `__checkpoint__` 会覆盖 `data` 中的同名业务字段，业务数据不要使用该键。
- 业务失败（`report_failure`）不会触发自动重试，因此不会自动续跑；需要续跑时显式调用 `retry()`。

:::note

**相关页面：**[故障恢复](./failure-recovery.md) · [持久化存储](../concepts/persistence.md) · [API 参考](../reference/api-reference.md) · [任务生命周期](../concepts/task-lifecycle.md)

:::

## 注意事项与建议

- `state` 必须可 JSON 序列化，保存的是完整快照而非增量日志；状态应保持精简，避免把大结果反复写入存储。
- checkpoint 不是事务：保存之后、下一次保存之前的工作在恢复时仍会重复执行，因此每一步仍需幂等。
- 保留键 `__checkpoint__` 会覆盖 `data` 中的同名业务字段，业务数据不要使用该键。
- 业务失败（`report_failure`）不会触发自动重试，也不会自动续跑；需要续跑时显式调用 `retry()`。
- 执行器内的保存函数在任务上下文外、任务已结束或未启用时返回 `False` / `None` 而不抛异常，应视为「这次没有进度可续」而不是任务失败。
- 同一 `task_id` 记录仍存在时重复 `submit()` 会抛 `TaskAlreadyExistsError`；复用已有记录续跑用 `retry(task_id)`，删除记录或在另一进程首次创建时才用 `resume_from_checkpoint=True`，且必须显式提供 `task_id`。
