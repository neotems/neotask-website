---
title: "API 参考"
description: "TaskPool 与 TaskScheduler 的公开方法、1.12–1.14 等待/流式/预算/重试分类/Blackboard/Session/Evals/Checkpoint 回退/Analytics API、参数默认值与返回语义。"
slug: /api-reference
sidebar_label: "API 参考"
sidebar_position: 1
---

公开入口为 `TaskPool` 与 `TaskScheduler`。除特别标注外，每个同步方法都有一个同名的 `_async` 版本，参数与返回值一致。当前文档基线为 {{v1.version}}；表格中的版本标注表示该能力从哪个版本开始提供。

```python
from neotask import TaskPool, TaskScheduler, TaskPoolConfig, SchedulerConfig, TaskQuery
```

## 使用场景

- 查阅 `TaskPool` 与 `TaskScheduler` 的公开方法、参数默认值与返回语义。
- 需要 1.11 的依赖、重试策略、任务解释与优先级调整，1.12–1.13 的等待、流式、预算与重试分类，以及 1.14 的 Blackboard / Session / Evals / Analytics / Checkpoint 回退 API 时作为速查。
- 对照异常表与错误码定位调用失败原因。
- 编写宿主或运维脚本前确认导出项与导入路径。

## TaskPool

```python
TaskPool(executor=None, config=None, checkpoint_repo=None, *, blackboard_store=None)
```

`executor` 可以是普通函数、协程函数或 `TaskExecutor` 实例；为 `None` 时使用返回固定结果的默认执行器。`blackboard_store`（1.14）可注入自定义 `BlackboardStore`，省略时按存储类型自动创建 Memory / SQLite / Redis 后端；`TaskScheduler` 支持同样的 `checkpoint_repo` 与 `blackboard_store` 关键字参数。

### 生命周期与提交

| 方法 | 说明 |
| --- | --- |
| `start()` | 显式启动；首次提交也会自动启动 |
| `shutdown(graceful=True, timeout=30)` | 停止接收新任务，等待队列清空后关闭 |
| `submit(data, task_id=None, priority=NORMAL, delay=0, ttl=3600, parent_task_id=None, resume_from_checkpoint=False, group=None, ...)` | 提交任务，返回任务 ID；`resume_from_checkpoint` 需配合显式 `task_id`；`group`（1.5）参与分组限流；1.7 新增结构化字段、重试覆盖与幂等参数，见下方[提交参数（1.7）](#submit-params) |
| `submit_many(tasks, priority=NORMAL, ttl=3600, group=None, *, session_id=None)` | 1.1 批量提交，创建与入队各一次批量写入；返回 ID 列表；1.14 支持批次 `session_id` |
| `submit_batch(tasks, priority=NORMAL, ttl=3600, partial_on_error=False, group=None, *, session_id=None)` | 全有或全无的批量提交；`partial_on_error=True` 返回 `BatchSubmitResult`；条目可传 `session_id` 覆盖批次默认 |
| `create_pending_task(data, task_id=None, priority=NORMAL, ttl=3600, resume_from_checkpoint=False, group=None)` | 只创建记录，不入队 |
| `enqueue_task(task_id)` | 把 `pending` 任务入队；非 `pending` 返回 `False` |

`submit_many` 与 `submit_batch` 的区别在错误语义：前者逐条提交、失败即中断；后者默认整批回滚。批量场景优先用两者替代循环 `submit()`。

### 提交参数（1.7） {#submit-params}

`submit()` / `submit_async()` 在原有参数之后新增以下可选参数，`TaskScheduler` 的同名提交入口使用相同校验：

| 参数 | 说明 |
| --- | --- |
| `task_type` | 业务任务类型，用于等值查询与统计 |
| `batch_id` | 批次标识，用于按批检索与清理 |
| `tags` | 字符串标签集合，查询时为“全部包含”语义 |
| `metadata` | 任意 JSON 对象；只有登记在 `metadata_index_keys` 的键可用于查询 |
| `max_retries` | 覆盖全局 `max_retries`；`None` 表示继承 |
| `retry_delay` | 覆盖全局 `retry_delay`；`None` 表示继承 |
| `idempotency_key` | 业务幂等键（1–255 字符）；同键同参数返回原 `task_id`，同键不同参数抛 `IdempotencyConflictError` |
| `idempotency_ttl` | 幂等记录保留秒数；缺省使用 `TaskPoolConfig.idempotency_ttl`（默认 86400） |
| `executor_options` | 1.8 逐任务透传选项，不透明 JSON（≤ 64 KiB），随任务落库并交给自定义执行器 |
| `max_cost` | 1.13 成本上限（非负有限金额）；严格大于时以 `BUDGET_EXCEEDED` 非重试终结 |
| `max_tokens` | 1.13 Token 上限（非负整数，累计 `tokens_in + tokens_out`）；严格大于时以 `BUDGET_EXCEEDED` 非重试终结 |
| `session_id` | 1.14 可选会话维度（≤ 128 字符，`None` 归一化为 `""`）；任务 JSON / 结果视图返回，支持按会话查询、成本与评估聚合；不传时幂等摘要保持不变 |

超时仍使用逐任务 `ttl`，1.7 没有新增独立的超时字段。幂等记录与任务 TTL 解耦，过期后同一键可按新请求重新提交；1.14 起非空 `session_id` 参与幂等摘要。

### 依赖与执行策略（1.11）

| 方法 / 参数 | 说明 |
| --- | --- |
| `submit(..., depends_on=parent_id)` | 父任务成功后执行子任务；等价于 `parent_task_id + parent_trigger="success"` |
| `submit(..., parent_trigger="none" \| "success")` | 默认 `none` 仅关联；`success` 建立执行依赖 |
| `submit(..., retry_policy=RetryPolicy(...))` | 任务级退避策略；与显式 `max_retries` / `retry_delay` 冲突时抛 `InvalidTaskFieldError` |
| `submit_chain(steps, parent_task_id=None, inject_parent_result=False, idempotency_key=None)` | 顺序提交依赖链；可选注入 `data["__parent_result__"]`，幂等键只作用于首段 |
| `explain_task(task_id)` / `explain_task_async(task_id)` | 只读解释 schema v1；任务不存在返回 `None` |
| `update_priority(task_id, priority)` / `update_priority_async(...)` | 仅 `pending` 任务与用户优先级 `0–3`；非法值抛 `InvalidPriorityError` |

`submit_chain` 的每一步支持 `data`、`priority`、`ttl`、`max_retries`、`retry_delay`、`retry_policy`、`tags`、`metadata`、`executor_options`、`max_cost`、`max_tokens` 与 `session_id`（1.14，步骤未提供时继承链级值）。依赖、链与阻塞错误码见 [任务依赖与链式提交](../concepts/task-dependencies.md)；退避公式见 [重试策略](../concepts/retry-policy.md)；解释字段见 [任务解释](./task-explanation.md)。

### 等待与查询

| 方法 | 说明 |
| --- | --- |
| `wait_for_result(task_id, timeout=300)` | 等待并返回结果；失败、取消或超时抛异常 |
| `wait_all(task_ids, timeout=None)` | 1.7 起等待全部任务，返回与输入顺序一致的结果视图列表；不存在或未结束为 `None`，单项失败不抛异常，超过共享截止抛 `WaitAllTimeoutError`；1.12 起本地走完成通知快路径，Redis 保留 0.05s 跨进程回查 |
| `wait_any(task_ids, timeout=None)` / `wait_any_async(...)` | 1.12 等待任一任务，返回首个终态任务的结果视图；失败 / 取消同样返回视图，缺失 ID 忽略，空输入或全部缺失返回 `None`；超过共享截止抛 `WaitAnyTimeoutError` 且不取消任务 |
| `iter_results_async(task_ids, timeout=None)` | 1.13 异步生成器，按完成顺序逐条产出结果视图；已终态任务先按输入顺序产出，失败 / 取消同样产出；共享截止超时抛 `WaitStreamTimeoutError` 且不取消任务；提前退出请关闭生成器 |
| `as_completed(task_ids, timeout=None)` | 1.13 同步迭代版本，语义同 `iter_results_async()`；`TaskPool` 与 `TaskScheduler` 提供，在 `TaskPool` 事件循环线程内调用抛 `RuntimeError`；提前退出请 `close()` 或使用 `with` |
| `get_status(task_id)` | 状态字符串或 `None` |
| `get_result(task_id)` | 结果摘要字典或 `None` |
| `get_task(task_id)` | 完整任务字典或 `None` |
| `task_exists(task_id)` | 任务是否存在 |
| `list_tasks(status=None, limit=100, offset=0, *, session_id=None)` | 按状态分页列出任务；`status` 可传 `TaskStatus` 或小写状态名，传 `"waiting"` 可查等待中任务；1.14 起 `session_id` 非空时只返回该会话任务 |

### 结构化查询与幂等记录（1.7）

`TaskQuery` 提供有限 AND 组合条件，字段为 `task_type`、`batch_id`、`session_id`（1.14）、`tags`、`status`、`task_group` 与 `metadata`；单次查询上限 1000 条，排序复用 1.4 的稳定顺序契约。

| 方法 | 说明 |
| --- | --- |
| `query_tasks(query, limit=100, offset=0)` | 按条件分页查询，返回任务字典列表 |
| `count_tasks(query)` | 返回匹配总数，忽略分页 |
| `purge_tasks(query, max_tasks=1000)` | 只删除终态任务，返回 `{matched, deleted, skipped_non_terminal}` |
| `get_idempotency_record(idempotency_key)` | 读取幂等记录；不存在返回 `None` |
| `purge_idempotency_records(before=None)` | 清理幂等记录；`before` 为 Unix 时间戳，省略时只清理已过期记录 |

`metadata` 查询只允许 `metadata_index_keys` 中登记的键；未登记会抛 `UnsupportedQueryError`，不会退化为全表扫描。

```python
from neotask import TaskQuery

query = TaskQuery(task_type="etl", batch_id="b-2026-12", tags=["sync"])
tasks = pool.query_tasks(query, limit=50)
total = pool.count_tasks(query)
result = pool.purge_tasks(TaskQuery(batch_id="b-2026-11"))
print(result)  # {'matched': 120, 'deleted': 120, 'skipped_non_terminal': 0}
```

### 任务管理

| 方法 | 说明 |
| --- | --- |
| `cancel(task_id)` | 移除队列项并置为 `cancelled`；仅 `pending` / `running` / `waiting` 有效 |
| `retry(task_id, delay=0)` | 重置终态任务并重新入队 |
| `delete(task_id)` | 删除任务记录 |
| `cleanup_terminal_tasks()` / `cleanup_terminal_tasks_async()` | 立即清理已过保留期的终态任务，返回删除数量 |
| `purge_completed(before=None, statuses=("success", "failed", "cancelled"))` | 1.10 按完成时间批量清理终态任务，返回删除数量；`before=None` 沿用保留策略，非终态不受影响 |
| `cleanup_expired_waiting()` | 1.3 立即处理已超时的等待任务，返回转为 `failed` 的数量 |
| `pause()` / `resume()` | 暂停 / 恢复出队，仍可继续入队 |
| `clear_queue()` | 清空队列；不修改已创建的任务记录 |

### 断点续跑（1.1）

| 方法 | 说明 |
| --- | --- |
| `save_checkpoint(task_id, state)` | 保存完整状态快照，返回新版本号；任务不存在或未启用时返回 `0` |
| `load_checkpoint(task_id, version=None)` | 1.14 `version=None` 读取最新，指定正整数读取对应版本；没有、版本不存在或未启用时返回 `None` |
| `list_checkpoints(task_id)` | 1.14 按版本升序返回历史摘要 `[{"version": n, "created_at": ...}]` |
| `rollback_checkpoint(task_id, version=None, reason=None, delay=0)` | 1.14 将终态任务回退到指定 checkpoint 版本（`None` 为最新），截断更高版本、注入状态并在 `data["__checkpoint_rollback__"]` 记录 `{version, reason}` 后重新入队；目标不存在/非法版本/非终态/未启用返回 `False`；`reason` 最长 1024 字符，非法抛 `InvalidTaskFieldError` |

执行器内部使用模块级函数：异步任务用 `await save_checkpoint(state)` / `await load_checkpoint(version=None)`，线程任务用 `save_checkpoint_sync()` / `load_checkpoint_sync(timeout=5.0, version=None)`；进程执行器由父进程调用上表方法。回退重跑会发布带 `checkpoint_version` / `rollback_reason` 的 `task.retry`。详见 [断点续跑](../reliability/checkpoint.md#checkpoint-history-rollback)。

### 成本、失败与关联（1.1）

| 方法 | 说明 |
| --- | --- |
| `get_children(task_id)` | 按 `parent_task_id` 返回子任务 ID 列表，创建时间升序 |
| `get_parent(task_id)` | 返回父任务 ID，没有时返回 `None` |
| `report_failure(task_id, reason, detail="")` | 外部终结业务失败任务；仅 `running` 状态生效，不进入自动重试；1.13 起不提供 `retryable` 参数（父进程无法保证执行器状态与锁语义） |
| `report_cost(task_id, tokens_in=0, tokens_out=0, api_calls=0, estimated_cost=None, currency=None)` | 累加任务成本；终态任务也可追加 |
| `get_cost_summary(task_ids=None, *, session_id=None)` | 聚合成本，返回任务数、token、API 次数、金额与币种；`task_ids=None` 表示全部任务；1.14 起 `session_id` 仅统计该会话（与 `task_ids` 同时给出取交集） |

执行器内部使用 `report_failure(reason, detail="", *, retryable=False)` 与 `report_cost(...)`，两者都是同步函数。详见 [故障恢复](../reliability/failure-recovery.md) 与 [成本与耗时](../reliability/cost-tracking.md)。

### 预算护栏与重试分类（1.13）

| 方法 / 函数 | 说明 |
| --- | --- |
| `submit(..., max_cost=..., max_tokens=...)` | 任务级成本 / Token 上限；`submit_many` / `submit_batch`（批量默认与条目覆盖）/ `submit_chain`（首段与每段）/ `create_pending_task` 与 `TaskScheduler` 对应入口同样支持；非法值抛 `InvalidTaskFieldError` |
| `remaining_budget()` | 模块级函数，执行体内返回只读预算快照（`max_cost` / `max_tokens` / `estimated_cost` / `tokens_in` / `tokens_out` / `tokens_used` / `remaining_cost` / `remaining_tokens` / `cost_exceeded` / `tokens_exceeded` / `exceeded`）；无预算上限、上下文外或进程执行器返回 `None` |
| `NonRetryableError` | 执行体内抛出后直接 `FAILED`（`error_info.code="NON_RETRYABLE_ERROR"`、`retryable=false`），零重试、零死信、`retry_count` 不变；从 `neotask` 顶层导出 |
| `report_failure(reason, detail="", *, retryable=False)` | 执行体内登记业务失败；默认 `retryable=False` 直接终结，`retryable=True` 保留 `BUSINESS_FAILURE` 并进入既有重试 / 退避与死信链路，重试成功清除 `failure_reason` |

预算越界以 `FAILED` + `error_info.code="BUDGET_EXCEEDED"`、`failure_reason="budget_exceeded"`、`retryable=false` 终结，保留已累计成本，不自动重试、不进死信；终态任务追加成本不改写状态 / 错误。`explain_task()` 仅在配置预算上限时附加可选 `budget` 段（`schema_version` 仍为 1）。完整语义见 [预算护栏](../concepts/budget-guard.md) 与 [重试策略 RetryPolicy](../concepts/retry-policy.md)。

### 人工介入（1.3）

| 方法 / 函数 | 说明 |
| --- | --- |
| `signal(task_id, payload=None)` | 唤醒 `waiting` 任务：写入 payload、转 `pending`、重新入队并发布 `task.signal_received`；非 `waiting` 或重复唤醒返回 `False` |
| `wait_for_signal(signal, timeout=None)` | 模块级异步函数，在执行器内挂起任务；返回 `signal()` 传入的 payload |
| `wait_for_signal_sync(signal, timeout=None)` | 线程执行器使用的同步版本；在事件循环线程调用会报错 |
| `cleanup_expired_waiting()` | 立即扫描并把超时等待任务置为 `failed`，返回数量 |

`wait_for_signal` 与 `report_failure` 一样是模块级函数，从 `neotask` 直接导入，不是 `TaskPool` 方法。超时默认取自 `waiting_timeout`，`timeout` 参数优先；唤醒后执行器从头重跑，副作用需要幂等。详见 [人工介入](../concepts/human-in-the-loop.md)。

### Blackboard 共享上下文（1.1；1.14 三后端）

| 方法 | 说明 |
| --- | --- |
| `context_set(key, value, ttl=None, *, scope=None)` | 写入或覆盖共享上下文；`ttl` 为秒，`None` 表示不过期；`scope` 为 `None` 或非空字符串；同步返回 `None` |
| `context_get(key, *, scope=None)` | 读取；不存在或已过期返回 `None` |
| `context_delete(key, *, scope=None)` | 删除；命中返回 `True`，否则 `False` |
| `context_set_async` / `context_get_async` / `context_delete_async` | 异步版本；任务执行体内必须使用异步版本 |

1.14 起 Memory / SQLite / Redis 三后端统一可用：Memory 支持任意可深拷贝值与任务内同步调用；SQLite / Redis 要求 JSON 可序列化值，且外部后端的同步 API 不能在池事件循环线程内调用。空 `key` / 空 `scope` 抛 `ValueError`；全局容量由 `blackboard_max_entries` 控制（跨 scope 的 LRU 淘汰）。可注入自定义 `BlackboardStore`；Redis 后端需要 `neotask[memory-redis]`。详见 [共享上下文 Blackboard](../concepts/blackboard.md)。

### 评估上报与汇总（1.14）

| 方法 | 说明 |
| --- | --- |
| `report_evaluation(task_id, score, labels=None, evaluator="")` | 写入最新评估 `{score, labels, evaluator}`，成功返回 `True`，任务不存在返回 `False`；`score` 为有限数字（拒绝 `bool` / `NaN` / `Inf`），`labels` ≤16 个且单个 ≤64 字符、去空白去重保首次顺序，`evaluator` ≤128 字符；终态任务同样接受；非法值抛 `InvalidTaskFieldError` 且不写入；提供 `_async` 版本 |
| `get_evaluation_summary(task_ids=None, *, session_id=None)` | 聚合评估结果：`{task_count, evaluated_count, average_score, min_score, max_score, label_counts, evaluator_counts}`；无评估时分数为 `None`；支持 `task_ids` 与 `session_id`（交集）过滤；提供 `_async` 版本 |

评估写入不改任务状态、重试、死信或预算，成功后发布 `task.evaluation_reported` 事件；任务 JSON、结果视图与 `explain_task()` 的 `evaluation` 字段同步最新值。详见 [评估上报 Evals](../concepts/evaluations.md)。

### 统计与健康

| 方法 | 说明 |
| --- | --- |
| `get_stats()` | 队列、任务计数、指标、回收与预取摘要 |
| `get_metrics()` | 1.2 轻量监控快照：计数、各优先级队列深度、最老待处理任务年龄、重试队列、存储健康与断点数量，不加载任务实体；开启持久化事件后附带 `event_store` 段（1.6） |
| `on_metrics(handler, interval=60)` | 1.2 周期推送 `get_metrics()` 快照；返回取消订阅的函数 |
| `get_worker_stats()` | 各 Worker 的忙碌状态与计数 |
| `get_health_status()` | 存储、队列、系统健康检查；缓存 5 秒 |
| `snapshot()` / `snapshot_async()` | 1.10 只读展示快照（`schema_version: 1`）：计数、按优先级队列深度、Worker 利用率与存储健康，不加载任务实体 |
| `get_diagnostics(recent_error_limit=10)` / `get_diagnostics_async(...)` | 1.9 脱敏诊断包：版本、配置白名单、指标、健康与近期失败摘要，不含业务 `data` |
| `get_queue_size()` | 优先队列与延时队列总数 |

`get_metrics()` 只读取计数与聚合查询，适合探针与高频上报；需要完整任务明细时仍使用 `get_stats()` 或 `get_task()`。详见 [监控与健康检查](../reliability/monitoring.md)。

### 锁与节点

| 方法 | 说明 |
| --- | --- |
| `acquire_lock(task_id, ttl=30)` | 获取 `task:{task_id}` 锁 |
| `release_lock(task_id)` | 释放本实例持有的锁 |
| `get_active_nodes()` | Redis 模式下的活跃节点列表 |
| `is_leader()` | 始终返回 `False` |

### 事件

| 方法 / 属性 | 说明 |
| --- | --- |
| `event_bus` | 只读属性，返回内部 `EventBus`；调用 `get_stats()` 查看队列与丢弃计数 |
| `on_created(handler)` | `task.created` |
| `on_started(handler)` | `task.started` |
| `on_completed(handler)` | `task.completed` |
| `on_failed(handler)` | `task.failed` |
| `on_cancelled(handler)` | `task.cancelled` |
| `on_progress(handler)` | `task.progress` |
| `on_reclaimed(handler)` | `task.reclaimed` |
| `event_bus.subscribe("task.checkpointed", handler)` | `task.checkpointed`（1.1），`data` 为 `{"version": n}` |
| `event_bus.subscribe("task.cost_reported", handler)` | `task.cost_reported`（1.1），`data` 为本次上报明细；1.14 起随成本写入同事务持久化（启用 `event_store` 时） |
| `event_bus.subscribe("task.evaluation_reported", handler)` | `task.evaluation_reported`（1.14），`data` 为 `{score, labels, evaluator}`；仅走 EventBus |

1.1 新增的 `task.checkpointed` / `task.cost_reported` 与 1.14 的 `task.evaluation_reported` 没有 `on_*` 便捷方法，只能通过 `event_bus.subscribe()` 订阅。

### 持久化事件（1.6）

以下方法在 `event_store.enabled=True` 时可用；未启用时抛 `UnsupportedFeatureError`。查询方法返回 `EventRecord`（`event_id`、`sequence`、`event_type`、`task_id`、`timestamp`、`node_id`、`schema_version`、`data`）或其列表。

| 方法 | 说明 |
| --- | --- |
| `list_task_events(task_id, after_sequence=0, limit=100, event_types=None)` | 按任务查询，`sequence` 升序 |
| `list_events(after_sequence=0, limit=100, event_types=None)` | 跨任务查询，用于重放 |
| `get_event(event_id)` | 按 ID 读取单条，不存在返回 `None` |
| `latest_event_sequence()` | 已分配的最大序号 |
| `purge_task_events(task_id)` | 删除某任务的全部事件，返回条数 |
| `register_event_consumer(name, handler, start_from="latest")` | 注册消费者；`start_from` 为 `latest` / `earliest`，已有位点时以位点为准 |
| `unregister_event_consumer(name)` | 注销并保留位点 |
| `reset_event_consumer(name, sequence)` | 回退 / 前跳位点；越过最新序号抛 `ValueError` |
| `list_dead_letters(consumer=None, limit=100, offset=0)` | 查询事件死信，按创建时间升序 |
| `replay_dead_letter(event_id, consumer=None)` | 把死信放回投递队列，返回是否命中 |
| `purge_dead_letters(consumer=None)` | 删除死信，返回条数 |

投递语义为按消费者至少一次、单消费者内按 `sequence` 有序；`after_sequence` 落在已清理区间时抛 `EventCursorExpiredError`。配置字段与崩溃矩阵见 [可靠持久化事件](../reliability/event-store.md)。

## TaskScheduler

```python
TaskScheduler(executor=None, config=None)
```

内部创建一个 `TaskPool`，并增加延时、周期与 Cron 调度。以下方法除 `get_periodic_*` 等同步专用项外，同样存在 `_async` 版本。

### 延时任务

| 方法 | 说明 |
| --- | --- |
| `submit_delayed(data, delay_seconds, task_id=None, priority=NORMAL, ttl=3600)` | 延迟执行一次 |
| `submit_at(data, execute_at, task_id=None, priority=NORMAL, ttl=3600)` | 在指定时间执行一次 |

### 周期任务

| 方法 | 说明 |
| --- | --- |
| `submit_interval(data, interval_seconds, task_id=None, priority=NORMAL, run_immediately=True, max_runs=None, name="", missed_policy=None)` | 固定间隔执行 |
| `submit_cron(data, cron_expr, task_id=None, priority=NORMAL, max_runs=None, name="", missed_policy=None)` | Cron 表达式执行 |
| `get_periodic_tasks()` | 列出周期任务 |
| `get_periodic_task(task_id)` | 查询单个周期任务 |
| `pause_periodic(task_id)` | 暂停周期任务 |
| `resume_periodic(task_id)` | 恢复周期任务 |
| `cancel_periodic(task_id)` | 删除周期任务 |

### 委托给 TaskPool 的方法

| 方法 | 说明 |
| --- | --- |
| `submit(...)` / `submit_async(...)` | 同 TaskPool；1.7 结构化字段、1.11 依赖/重试参数、1.13 `max_cost` / `max_tokens` 与 1.14 `session_id` 同样可用 |
| `submit_chain(...)` / `explain_task(...)` / `update_priority(...)` | 同 TaskPool（1.11）；`submit_chain` 1.13 支持 `max_cost` / `max_tokens`，1.14 支持 `session_id` |
| `submit_delayed(...)` / `submit_at(...)` | 1.13 支持 `max_cost` / `max_tokens`；1.14 支持 `session_id` |
| `snapshot(...)` / `purge_completed(...)` | 同 TaskPool（1.10） |
| `submit_many(...)` | 同 TaskPool；1.13 支持 `max_cost` / `max_tokens`，1.14 支持 `session_id`；批量入口不支持 1.7 的单任务字段与幂等键，需要时逐条 `submit()` |
| `wait_for_result(...)` | 同 TaskPool |
| `wait_all(...)` / `wait_any(...)` | 同 TaskPool（1.7 / 1.12）；1.12 起转发完成通知快路径 |
| `iter_results_async(...)` / `as_completed(...)` | 同 TaskPool（1.13） |
| `get_status` / `get_result` / `get_task` / `task_exists` / `list_tasks` | 同 TaskPool；`list_tasks` 1.14 支持 `session_id` 过滤 |
| `cancel` / `delete` / `retry` | 先尝试周期任务，再操作普通任务 |
| `signal` / `cleanup_expired_waiting` | 同 TaskPool（1.3） |
| `list_task_events` / `list_events` / `get_event` / `latest_event_sequence` / `purge_task_events` | 同 TaskPool（1.6） |
| `register_event_consumer` / `unregister_event_consumer` / `reset_event_consumer` | 同 TaskPool（1.6） |
| `get_stats` / `get_metrics` / `on_metrics` / `get_queue_size` / `get_health_status` | 汇总周期与时间轮统计 |
| `event_bus` | 返回内部 TaskPool 的 EventBus |
| `pause` / `resume` / `clear_queue` | 同 TaskPool |
| `get_children` / `get_parent` | 同 TaskPool |
| `report_failure` / `report_cost` / `get_cost_summary` | 同 TaskPool；`get_cost_summary` 1.14 支持 `session_id` |
| `report_evaluation` / `get_evaluation_summary` | 同 TaskPool（1.14） |
| `save_checkpoint` / `load_checkpoint` / `list_checkpoints` / `rollback_checkpoint` | 同 TaskPool（1.1 / 1.14） |
| `context_set` / `context_get` / `context_delete` | 同 TaskPool（1.14 起 Memory / SQLite / Redis 三后端可用，支持 `scope` / `ttl` / `_async`） |
| `on_created` 等 6 个回调 | 同 TaskPool；无 `on_reclaimed` |

事件死信管理（`list_dead_letters` / `replay_dead_letter` / `purge_dead_letters`）未在 `TaskScheduler` 上委托，需要时使用 `TaskPool` 实例操作。结构化查询（`query_tasks` / `count_tasks` / `purge_tasks`）与幂等记录 API（`get_idempotency_record` / `purge_idempotency_records`）也只在 `TaskPool` 上提供。

## 返回值语义

| 方法 | 成功 | 失败 / 不存在 |
| --- | --- | --- |
| `submit*` | 任务 ID 字符串 | 队列满抛 `QueueFullError`；ID 重复抛 `TaskAlreadyExistsError`；幂等冲突抛 `IdempotencyConflictError`；依赖父不存在/非成功终态抛 `ParentTaskNotFoundError` / `ParentTaskNotSuccessError` |
| `submit_chain` | 链上 task_id 列表 | 非法 step 抛 `InvalidTaskFieldError`；依赖父错误同上 |
| `explain_task` | schema v1 字典 | 任务不存在返回 `None` |
| `update_priority` | `True` | `False`（不存在或非 `pending`）；非法优先级抛 `InvalidPriorityError` |
| `purge_completed` | 删除数量 | 参数非法抛 `InvalidTaskFieldError`；只处理终态任务 |
| `snapshot` | 只读展示字典 | 字段语义见 [展示快照](./snapshot.md) |
| `wait_for_result` | 执行器返回值 | 抛异常；超时抛 `TimeoutError` |
| `wait_all` | 结果视图列表，顺序与输入一致 | 共享截止超时抛 `WaitAllTimeoutError`；缺失项为 `None` |
| `wait_any` | 首个终态任务的结果视图 | 空输入或全部缺失返回 `None`；共享截止超时抛 `WaitAnyTimeoutError` |
| `iter_results_async` / `as_completed` | 结果视图异步生成器 / 同步迭代器 | 共享截止超时抛 `WaitStreamTimeoutError`；同步版本在事件循环线程内调用抛 `RuntimeError` |
| `remaining_budget` | 只读预算快照字典 | 无预算上限、上下文外或进程执行器返回 `None` |
| `NonRetryableError` | — | 执行体内抛出后直接 `FAILED`（`NON_RETRYABLE_ERROR`），零重试零死信 |
| `query_tasks` | 任务字典列表 | `metadata` 未登记索引抛 `UnsupportedQueryError` |
| `count_tasks` | 匹配数量 | `metadata` 未登记索引抛 `UnsupportedQueryError` |
| `purge_tasks` | `{matched, deleted, skipped_non_terminal}` | 只删除终态任务，非终态计入跳过 |
| `get_idempotency_record` | 幂等记录字典 | `None` |
| `purge_idempotency_records` | 删除条数 | 无匹配返回 `0` |
| `get_status` / `get_result` / `get_task` | 对应数据 | `None` |
| `cancel` / `retry` / `delete` | `True` | `False` |
| `save_checkpoint` | 新版本号 | `0`（任务不存在或未启用） |
| `load_checkpoint` / `list_checkpoints` | 状态字典 / 摘要列表 | `None` / 空列表 |
| `rollback_checkpoint` | `True` | `False`（任务不存在、非终态、目标版本不存在/非法或未启用）；`reason` 非法抛 `InvalidTaskFieldError` |
| `report_evaluation` | `True` | `False`（任务不存在）；非法字段抛 `InvalidTaskFieldError` |
| `get_evaluation_summary` | 聚合字典（含 `task_count` / `evaluated_count` / 分数统计 / 标签与评估器计数） | 无评估任务时分数为 `None`，计数为空 |
| `context_set` / `context_get` / `context_delete` | `None` / 值或 `None` / `True` | 空键或空 scope 抛 `ValueError`；外部后端同步 API 在池循环线程内抛 `RuntimeError` |
| `report_failure` / `report_cost` | `True` | `False`（状态不符或任务不存在） |
| `get_children` / `get_parent` | ID 列表 / 父 ID | 空列表 / `None` |
| `get_cost_summary` | 聚合字典 | 零值字典（未知 ID 被忽略） |
| `signal` | `True` | `False`（非 `waiting`、重复唤醒或入队失败回滚） |
| `list_events` / `list_task_events` | `EventRecord` 列表 | 游标过期抛 `EventCursorExpiredError` |
| `replay_dead_letter` | `True` | `False`（未命中） |

## 异常

| 异常 | 触发场景 |
| --- | --- |
| `TaskSchedulerError` | 所有异常的基类 |
| `TaskNotFoundError` | 等待不存在的任务 |
| `TaskAlreadyExistsError` | 使用已存在的 `task_id` 提交，包括任务已进入终态 |
| `QueueFullError` | 队列达到 `queue_max_size` |
| `BatchSubmitError` | 批量提交中存在失败项且已回滚；读取 `index` 与 `cause` 定位失败项 |
| `TimeoutError` | `wait_for_result` 超时 |
| `WaitAllTimeoutError` | 1.7 `wait_all` 超过共享截止时间；携带部分 `results` 与 `timed_out` |
| `WaitAnyTimeoutError` | 1.12 `wait_any` 超过共享截止时间；携带 `timed_out` 与 `timeout`，不取消任务 |
| `WaitStreamTimeoutError` | 1.13 流式结果回收超过共享截止时间；携带 `completed`、`timed_out` 与 `timeout`，不取消任务 |
| `NonRetryableError` | 1.13 执行体内抛出的不可重试异常；直接 `FAILED`（`NON_RETRYABLE_ERROR`），不进入重试与死信 |
| `InvalidTaskFieldError` | 1.7 结构化字段或幂等键不合法；继承自 `ValueError` |
| `IdempotencyConflictError` | 1.7 同一 `idempotency_key` 使用了不同提交参数；携带 `idempotency_key` |
| `UnsupportedQueryError` | 1.7 `metadata` 查询使用了未登记在 `metadata_index_keys` 的键 |
| `UnsupportedFeatureError` | 当前配置不支持该能力，例如未启用持久化事件；1.14 起 Blackboard 已支持 Memory / SQLite / Redis 三后端（自定义注入组件除外） |
| `ParentTaskNotFoundError` | 1.11 依赖父任务不存在 |
| `ParentTaskNotSuccessError` | 1.11 依赖父任务已失败或取消 |
| `InvalidPriorityError` | 1.11 `update_priority` 收到 `0–3` 以外的优先级 |
| `UnknownGroupError` | 1.5 `strict_groups=True` 时提交了未声明的分组；继承自 `ValueError` |
| `EventStoreFullError` | 事件总量、单任务或死信容量超限；`reason` 为 `total` / `task` / `dead_letter` |
| `EventCursorExpiredError` | 事件游标早于清理水位；携带 `cursor`、`oldest_sequence`、`last_pruned_sequence` |
| `TaskError` | 已定义但当前版本未使用 |

## 命令行与轻量基准

1.0.8 起安装包提供 `neotask` 入口，等价于 `python -m neotask`：

```bash
neotask --version
neotask --help
neotask --benchmark --tasks 2000 --concurrency 10 --json
```

| 参数 | 说明 |
| --- | --- |
| `--executor MODULE:FUNC` | 执行器，也支持 `./bench.py:func` 文件路径形式 |
| `--tasks` / `--concurrency` | 任务数与 Worker 并发，默认 200 / 10 |
| `--warmup` / `--timeout` | 预热任务数与等待超时 |
| `--payload` | JSON 任务数据模板，默认 `{"index": i}` |
| `--no-prefetch` | 关闭 Worker 预取 |
| `--json` | 输出 JSON，便于 CI 或脚本消费 |

代码内可调用 `run_benchmark()` / `run_benchmark_async()`，返回 `BenchmarkResult`；基准默认关闭健康检查、指标与 Reporter。

### 事件巡检（1.6）

`neotask events` 直接读取 SQLite / Redis 事件存储，不启动任务池，适合排障与审计：

```bash
neotask events --storage sqlite --sqlite-path /var/lib/neotask.db --limit 20
neotask events --storage redis --redis-url redis://127.0.0.1:6379/0 \
  --task-id ORDER-1001 --event-type task.completed --json
```

| 参数 | 说明 |
| --- | --- |
| `--storage sqlite\|redis` | 事件存储后端，默认 `sqlite` |
| `--sqlite-path` | SQLite 数据库路径；`--storage sqlite` 时必填 |
| `--redis-url` | Redis 连接 URL；`--storage redis` 时必填 |
| `--task-id` | 只看某个任务的事件 |
| `--after` | 只返回 `sequence > N` 的事件，用于增量拉取 |
| `--event-type` | 按类型过滤，可重复传入 |
| `--limit` | 最多返回条数，默认 100 |
| `--json` | 输出 JSON |

### 只读质量报表（1.14）

`neotask analytics` 与 `neotask.contrib.analytics.build_quality_report()` 只读消费持久化事件，按 `task_type` / `session` / `group` 聚合成功率、重试率与 token 成本；需要先开启 `event_store`。完整字段与窗口语义见 [只读质量报表](../reliability/analytics.md)。

```bash
neotask analytics --storage sqlite --sqlite-path tasks.db --min-samples 20
neotask analytics --storage sqlite --sqlite-path tasks.db --min-samples 20 --json
neotask analytics --storage redis --redis-url redis://127.0.0.1:6379/0 --after 100
```

| 参数 | 说明 |
| --- | --- |
| `--storage sqlite\|redis` | 事件存储后端，默认 `sqlite` |
| `--sqlite-path` / `--redis-url` | 对应后端的连接参数；必填 |
| `--min-samples N` | 冷启动阈值（终态任务数），默认 20；≥ 1 |
| `--after N` | 只统计 `sequence > N` 的事件；默认从最旧保留事件开始；≥ 0 |
| `--json` | 输出 JSON 报表 |

退出码：`0` 成功；`2` 参数错误；`3` 显式游标已过期（`EventCursorExpiredError`）；`1` 其他失败。Python 入口：`build_quality_report(repository, *, min_samples=20, after_sequence=None, batch_size=500)`。

## 其他导出

`neotask` 还导出执行器、存储、队列、锁、监控与分布式组件：`AsyncExecutor`、`ThreadExecutor`、`ProcessExecutor`、`MemoryTaskRepository`、`SQLiteTaskRepository`、`RedisTaskRepository`、`MemoryCheckpointRepository`、`SQLiteCheckpointRepository`、`RedisCheckpointRepository`、`PriorityQueue`、`DelayedQueue`、`MemoryLock`、`RedisLock`、`WatchDog`、`MetricsCollector`、`HealthChecker`、`NodeManager`、`Coordinator` 等。

1.1 新增的执行器内函数 `report_failure`、`report_cost`、`save_checkpoint`、`load_checkpoint` 与同步版本 `save_checkpoint_sync`、`load_checkpoint_sync` 也直接导出。

1.3–1.7 新增的导出：`wait_for_signal` / `wait_for_signal_sync`、`GroupLimit`、`EventStoreConfig`、`EventRecord`、`TaskQuery`，以及异常 `UnknownGroupError`、`EventStoreFullError`、`EventCursorExpiredError`、`WaitAllTimeoutError`、`InvalidTaskFieldError`、`IdempotencyConflictError`、`UnsupportedQueryError`。1.8 新增执行器扩展接口 `neotask.executor.TaskExecutor`、`get_registry` 与 `ExecutorNotFoundError`（注册名通过 `config.executor_type` 引用）；1.11 新增 `RetryPolicy`、`ParentTaskNotFoundError`、`ParentTaskNotSuccessError` 与 `InvalidPriorityError`；1.13 新增 `remaining_budget`、`NonRetryableError`、`WaitAnyTimeoutError` 与 `WaitStreamTimeoutError`；1.14 新增 `BlackboardStore`、`MemoryBlackboardStore`、`SQLiteBlackboardStore`、`RedisBlackboardStore` 与 `EventType.EVALUATION_REPORTED`，并从 `neotask.contrib.analytics` 导出 `build_quality_report`（不属于一级导出）。操作台 `WebUIServer` 不在一级导出，需从 `neotask.web.server` 导入。完整列表见 `neotask.__all__`。

## 注意事项与建议

- 除特别标注外每个同步方法都有同名 `_async` 版本；在事件循环内应调用 `_async` 版本，避免阻塞。
- 批量提交优先用 `submit_many` / `submit_batch` 替代循环 `submit()`：前者逐条提交、失败即中断，后者默认整批回滚。
- `resume_from_checkpoint` 需配合显式 `task_id`；`metadata` 查询只允许 `metadata_index_keys` 中登记的键，未登记会抛 `UnsupportedQueryError`。
- `wait_all()` 单项失败不抛异常、缺失项为 `None`，只有超过共享截止才抛 `WaitAllTimeoutError`；`wait_for_result()` 在失败、取消或超时都会抛异常；`wait_any()` 空输入或全部缺失返回 `None`，超时抛 `WaitAnyTimeoutError` 且不取消任务。
- 流式 `iter_results_async()` / `as_completed()` 提前退出时务必关闭流释放完成监听器；同步 `as_completed()` 不能在 `TaskPool` 事件循环线程（handler 内）调用，否则抛 `RuntimeError`。
- 预算判定是严格大于上限，等于上限不触发；`remaining_budget()` 在无预算或进程执行器中返回 `None`，进程执行器改用 `pool.report_cost(task_id, ...)`。
- `report_failure(reason, detail)` 与 `TaskPool.report_failure(task_id, ...)` 参数不同：执行体内 1.13 支持 `retryable=True` 进入重试，公开 `pool.report_failure` 不提供 `retryable` 参数；`NonRetryableError` 直接失败、零重试零死信。
- 1.14 的 `context_set` / `context_get` / `context_delete` 在 Memory / SQLite / Redis 三后端可用；外部后端在 handler 内请使用 `_async` 版本，同步版本在池事件循环线程内会抛 `RuntimeError`。
- 1.14 的 `rollback_checkpoint` 仅接受终态任务，非法 `version`（非正整数 / bool）或不存在目标返回 `False`；`reason` 非字符串或超过 1024 字符抛 `InvalidTaskFieldError`。
- `report_evaluation` 只保存有限数字分数，不解释范围、不参与调度 / 重试 / 预算；`task.evaluation_reported` 仅走 EventBus，不进入持久化事件集合。
- `wait_for_signal` / `wait_for_signal_sync` 是模块级函数而非 `TaskPool` 方法。
- `get_health_status()` 缓存 5 秒；`get_metrics()` 只读取计数与聚合查询，需要任务明细时改用 `get_stats()` 或 `get_task()`。
