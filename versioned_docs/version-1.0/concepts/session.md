---
title: "Session 会话维度"
description: "1.14 Session 维度：可选 session_id 贯穿提交、查询、成本聚合与评估汇总，并与 Blackboard scope 联动。"
slug: /session
sidebar_label: "Session 会话维度"
sidebar_position: 15
---

1.14 为任务增加可选的会话维度 `session_id`。同一个智能体会话、聊天线程或业务流程产生的多个任务可以共享一个 `session_id`，用于按会话查询、清理、汇总成本与评估结果；它与 [Blackboard](./blackboard.md) 的 `scope="session:<id>"` 配合，形成同一会话的任务与共享上下文视图。

## 使用场景

- 一个对话/工作流拆成多个任务，需要按会话查看全部任务、成本与评估结果。
- 外部系统用自己的会话标识关联任务，但不想把该标识塞进 `metadata` 或 `tags`。
- 同一会话共享草稿或临时状态：任务上报 `session_id`，Blackboard 使用 `scope=f"session:{session_id}"`。

## 快速示例

```python
from neotask import TaskPool, TaskPoolConfig, TaskQuery

with TaskPool(handler, TaskPoolConfig.sqlite("tasks.db")) as pool:
    task_id = pool.submit(
        {"prompt": "整理本周会议纪要"},
        task_type="chat",
        session_id="chat-7",
    )
    pool.wait_for_result(task_id)

    # 按会话列出任务
    tasks = pool.list_tasks(session_id="chat-7")

    # 结构化查询 / 成本聚合 / 评估汇总都支持 session_id
    matched = pool.query_tasks(TaskQuery(session_id="chat-7", task_type="chat"))
    cost = pool.get_cost_summary(session_id="chat-7")
    evals = pool.get_evaluation_summary(session_id="chat-7")

    # 共享上下文按 session 命名
    pool.context_set("draft", {"step": 1}, scope="session:chat-7")
```

批量、链式与调度入口同样支持 `session_id`：

```python
pool.submit_many([{"n": 1}, {"n": 2}], session_id="chat-7")
pool.submit_batch(
    [{"data": {"n": 1}, "session_id": "chat-7"}, {"data": {"n": 2}}],
    session_id="chat-7",
)
pool.submit_chain(
    [
        {"data": {"step": "draft"}, "session_id": "chat-7"},
        {"data": {"step": "review"}, "session_id": "chat-7"},
    ]
)
scheduler.submit_delayed({"n": 1}, 10, session_id="chat-7")
```

## 字段与校验

| 项 | 说明 |
| --- | --- |
| 字段名 | `session_id` |
| 类型 | 字符串或 `None`；`None` 归一化为 `""` |
| 长度上限 | 128 字符；超过抛 `InvalidTaskFieldError` |
| 默认值 | `""`；旧任务、未设置或从老数据读取时为 `""` |
| 持久化 | Memory / SQLite / Redis 任务记录均包含 `session_id`；SQLite 老库启动时自动补列 |
| 输出位置 | `get_task()`、结果视图（`get_result` / `wait_all` / `wait_any` / 流式视图）、`query_tasks()` 结果 |

`session_id` 不做去首尾空白或格式推断，按原样保存与比较；请自行约定一致的格式（例如 `chat-7`、`run-20261227-01`）。

## 支持的入口

| 入口 | 说明 |
| --- | --- |
| `TaskPool.submit` / `submit_async` | 直接传 `session_id=` |
| `submit_many` | 批次默认 `session_id`，应用到全部任务 |
| `submit_batch` | 批次默认 `session_id`；条目内可显式传 `session_id` 覆盖批次默认 |
| `submit_chain` | 链级默认 `session_id`；每个 step 可传 `session_id` 覆盖 |
| `TaskScheduler` 对应提交入口 | `submit*` / 延迟 / 周期 / Cron 入口支持 `session_id`（周期每次执行继承定义值） |
| 查询与聚合 | `list_tasks(session_id=...)`、`TaskQuery(session_id=...)`、`get_cost_summary(session_id=...)`、`get_evaluation_summary(session_id=...)` |

- `list_tasks(status=None, limit=100, offset=0, *, session_id=None)`：`session_id` 为关键字参数；排序与分页语义不变。
- `TaskQuery(session_id=...)`：与其他条件（`task_type` / `tags` / `status` / `task_group` / `metadata`）按 AND 组合。
- `get_cost_summary(task_ids=None, *, session_id=...)` 与 `get_evaluation_summary(task_ids=None, *, session_id=...)`：只统计该会话；与 `task_ids` 同时给出时取交集。

## 幂等与兼容

- 不传 `session_id` 或传空串时，幂等提交摘要与旧版本保持一致，不会改变既有 `idempotency_key` 的行为。
- `session_id` 非空时参与幂等摘要：同一幂等键但 `session_id` 不同会被视为参数冲突并抛 `IdempotencyConflictError`。
- SQLite 老库自动补 `session_id` 列，旧任务读取为 `""`；Memory / Redis 旧任务缺少字段时同样按 `""` 读取。
- 无破坏性变更：不传 `session_id` 时所有既有 API 的返回结构仅在任务/结果视图中多出 `session_id: ""` 字段，排序、分页、成本合计不变。

## 与 Blackboard 的配合

`session_id` 是任务字段，Blackboard 的 `scope` 是上下文命名空间，两者不会自动绑定。推荐宿主统一约定：

```python
async def handler(data):
    session_id = data["session_id"]
    await pool.context_set_async(
        "draft", data["draft"], scope=f"session:{session_id}"
    )
    return {"ok": True}
```

- 若需要同一会话内的任务自动共享上下文，由宿主在提交时把 `session_id` 传入任务 `data` 或通过 `current_task()` 读取后拼 scope。
- 一个会话的 Blackboard 条目共享 [Blackboard 容量上限](./blackboard.md#ttl-capacity)；需要自动清理时设置 `ttl`。
- 删除任务或终态清理不会删除 Blackboard 条目，需要自行 `context_delete` 或依赖 TTL。

## 失败与错误语义

| 场景 | 行为 |
| --- | --- |
| `session_id` 非字符串且非 `None` | `InvalidTaskFieldError` |
| `session_id` 超过 128 字符 | `InvalidTaskFieldError` |
| 同一 `idempotency_key` 使用不同 `session_id` | `IdempotencyConflictError` |
| `list_tasks(session_id="")` | 精确匹配空串会话（含旧任务）；不传 `session_id` 才是不按会话过滤 |

## 边界与注意事项

- `session_id` 只是一维标签/索引，不提供会话级调度、优先级、配额、重试策略或预算继承。
- 不自动删除会话相关任务；清理复用 `purge_tasks(TaskQuery(session_id=...))` 或 `purge_completed()`。
- 会话级成本 / 评估汇总只读取当前存储中的任务记录，已清理任务不计入。
- 不要用 `session_id` 承载敏感信息（如 token 或个人信息），它可能出现在任务查询结果与日志中。

:::note

**相关页面：**[共享上下文 Blackboard](./blackboard.md) · [评估上报](./evaluations.md) · [只读质量报表](../reliability/analytics.md) · [任务关联与上下文](./task-context.md)

:::

## 注意事项与建议

- 在提交入口统一传入 `session_id`，避免逐个任务依赖 `metadata` 传递。
- 批量与链式入口优先使用批次/链级默认值，只有个别 step 需要不同会话时再在条目内覆盖。
- 幂等场景下保持 `session_id` 稳定，避免同键重试因会话变化触发冲突。
- 会话内共享上下文使用 `scope=f"session:{session_id}"`，并为短期状态设置 `ttl`。
