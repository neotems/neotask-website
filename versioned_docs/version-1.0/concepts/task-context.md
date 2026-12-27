---
title: "任务关联与上下文"
description: "父子任务关联、外部指定 task_id 的唯一性语义、结构化任务字段与 current_task 执行上下文。"
slug: /task-context
sidebar_label: "任务关联与上下文"
sidebar_position: 4
---

1.1 补齐了任务之间的关联能力：父子任务关联、外部指定 `task_id` 与结构化字段。默认父子关联只负责记录与查询；1.11 起可用 `parent_trigger="success"` 建立单父执行依赖，见 [任务依赖与链式提交](./task-dependencies.md)。共享上下文 Blackboard 与 Session 维度已拆分为独立页面：[共享上下文 Blackboard](./blackboard.md) · [Session 会话维度](./session.md)。

## 使用场景

- 追踪父子任务：用 `parent_task_id` 建立关联，`get_children` / `get_parent` 查询。
- 把业务主键映射到任务 ID：用外部 `task_id` 防止同一 ID 被重复创建。
- 按业务维度检索、统计、清理：`task_type` / `batch_id` / `session_id` / `tags` / `metadata`。
- handler 内读取只读快照：`current_task()`。

## 父子任务关联

提交时传入 `parent_task_id`，即可把子任务挂在父任务下。默认仍只建立关联：不校验父任务是否存在，也不会改变执行顺序或触发父任务等待。1.11 需要“父成功后再执行”时，改用 `depends_on=parent_id` 或显式 `parent_trigger="success"`，见 [任务依赖与链式提交](./task-dependencies.md)。

```python
parent_id = pool.submit({"batch": "2026-11"}, task_id="batch-2026-11")
child_ids = [
    pool.submit({"doc": doc}, parent_task_id=parent_id)
    for doc in documents
]
```

| 方法 | 返回 | 说明 |
| --- | --- | --- |
| `get_children(task_id)` | `List[str]` | 按 `parent_task_id` 查询，创建时间升序；父任务不存在时返回空列表 |
| `get_parent(task_id)` | `str \| None` | 任务不存在或没有父任务时返回 `None` |
| `get_result(task_id)` | `dict` | 包含 `parent_task_id` |

:::note

**不做自动汇总**：父任务按自己的执行器返回值结束，子任务的成功或失败不会改变父任务状态。`get_children()` 只返回 ID，需要汇总时由业务代码或上层编排服务（NeoFlow）调用 `wait_all()`、`get_result()` 自行判断。

:::

`submit_batch()` 与 `create_pending_task()` 当前没有 `parent_task_id` 参数；需要父子关联时逐条调用 `submit()`。Redis 与 SQLite 会为父任务维护查询索引，单个父任务下大量子任务时仍建议分页消费。

## 外部指定 task_id

`submit()`、`submit_async()`、`create_pending_task()` 都接受调用方提供的 `task_id`，便于把业务主键映射到任务 ID。

```python
pool.submit({"order_id": 42}, task_id="order-42")

# 同一 ID 已存在（包括已进入终态）时再次提交
pool.submit({"order_id": 42}, task_id="order-42")
# TaskAlreadyExistsError
```

- 唯一性由存储层原子创建保证：多节点同时提交同一 ID 时只有一个成功，其余抛 `TaskAlreadyExistsError`。
- 它只防止重复**创建**，不代表任务只执行一次；重试、回收和人工 `retry()` 仍会再次执行，业务需保持幂等。
- 要重新执行已有 ID 的任务，调用 `retry(task_id)`；删除记录后可以重新创建，但该任务的 checkpoint 也会被删除。

## 结构化任务字段（1.7）

`submit()` 支持传入 `task_type`、`batch_id`、`tags` 与 `metadata`，用于按业务维度检索、统计和批量清理。字段均为可选，三后端持久化一致，旧任务不受影响。

```python
task_id = pool.submit(
    {"order_id": 42},
    task_type="settlement",
    batch_id="2026-12",
    tags=["finance", "daily"],
    metadata={"region": "cn", "priority": "normal"},
)

from neotask import TaskQuery

tasks = pool.query_tasks(TaskQuery(task_type="settlement", tags=["finance"]))
```

| 字段 | 查询语义 |
| --- | --- |
| `task_type` / `batch_id` | 等值匹配 |
| `tags` | 查询标签必须全部包含 |
| `metadata` | 只支持 `metadata_index_keys` 白名单内的键做等值匹配 |
| `status` / `task_group` | 状态集合与分组等值匹配 |

`metadata` 未登记索引的键会抛 `UnsupportedQueryError`，不会静默全表扫描。任意 JSON 仅保证存储与读取，不承诺任意路径都可索引。

:::note

**与幂等键的区别**：`task_id` 防止同一 ID 被重复创建，`idempotency_key` 防止同一业务请求被重复提交。幂等记录与任务 TTL 解耦，过期后同键可按新请求重新提交；二者的作用域都仅限当前 NeoTask 存储。

:::

:::note

**1.14 新增会话与共享上下文**：`session_id` 是任务字段，用于按会话查询、成本与评估聚合；Blackboard 是三后端（Memory / SQLite / Redis）共享键值空间，支持 `scope` / `ttl` / `blackboard_max_entries`。两者通过 `scope=f"session:{session_id}"` 约定配合，详见 [Session 会话维度](./session.md) 与 [共享上下文 Blackboard](./blackboard.md)。

:::

## current_task 执行上下文（1.10）

handler 内可读取当前任务的只读快照，不需要把参数逐层传递：

```python
from neotask import current_task

async def handler(data):
    task = current_task()
    print(task.task_id, task.parent_task_id, task.task_type)
    print(task.metadata, task.group, task.retry_count)
    return {"ok": True}
```

| 字段 | 说明 |
| --- | --- |
| `task_id` / `parent_task_id` | 当前任务与父任务 ID |
| `task_type` / `group` | 业务类型与分组 |
| `metadata` | 提交时传入的元数据快照 |
| `retry_count` | 本次执行前的重试次数 |
| `trace_id` / `span_id` | 执行链路标识 |

`WorkerPool` 在 handler 前后绑定/重置 ContextVar：async 直接可见；thread 使用 `copy_context()` 传递；process 执行器不跨进程，返回 `None`，需要显式传参。任务结束后上下文自动清理。

## 共享上下文（1.14 拆分为独立页面）

1.1 的 Memory Blackboard 在 1.14 扩展为 Memory / SQLite / Redis 三后端、scope 命名空间、TTL 与 `max_entries` LRU 淘汰，并支持自定义 `BlackboardStore` 注入；详细的字段、错误语义与并发边界见 [共享上下文 Blackboard](./blackboard.md)。

- 任务会话字段 `session_id`（查询 / 成本 / 评估聚合）见 [Session 会话维度](./session.md)；
- 共享上下文统一使用 `pool.context_set / context_get / context_delete`（及 `_async`），详见 [Blackboard API](./blackboard.md#api)。

:::note

**相关页面：**[API 参考](../reference/api-reference.md) · [断点续跑](../reliability/checkpoint.md) · [成本与耗时](../reliability/cost-tracking.md) · [持久化存储](./persistence.md) · [共享上下文 Blackboard](./blackboard.md)

:::

## 注意事项与建议

- 默认的 `parent_task_id` 只建立关联，不校验父任务存在，也不改变执行顺序；需要父成功后再执行时改用 `depends_on` 或 `parent_trigger="success"`。
- 父任务不做自动汇总，`get_children()` 只返回 ID；需要汇总时由业务代码调用 `wait_all()`、`get_result()` 自行判断。
- `submit_batch()` 与 `create_pending_task()` 没有 `parent_task_id` 参数，需要父子关联时逐条 `submit()`；单个父任务下大量子任务建议分页消费。
- 外部 `task_id` 的唯一性只防止重复创建，不代表只执行一次；重新执行已有 ID 用 `retry(task_id)`，删除记录也会一并删除其 checkpoint。
- `metadata` 中未登记到 `metadata_index_keys` 白名单的键无法查询，会抛 `UnsupportedQueryError`；`task_id` 防重复创建、`idempotency_key` 防重复提交，作用域都仅限当前 NeoTask 存储。
- `current_task()` 在进程执行器中返回 `None`，需显式传参；共享上下文的能力与边界见 [共享上下文 Blackboard](./blackboard.md)。
