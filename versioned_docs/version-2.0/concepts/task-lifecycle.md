---
title: "任务生命周期"
description: "任务从提交到终态的状态流转、事件回调与结果获取方式。"
slug: /task-lifecycle
sidebar_label: "任务生命周期"
sidebar_position: 2
---

每个任务从提交到结束只经历有限几个状态。状态保存在存储层，事件通过事件总线发布；同步 API 与异步 API 查询的是同一份记录。

## 使用场景

- 理解任务从 `pending` 到终态（`success` / `failed` / `cancelled`）的流转与触发条件。
- 了解 2.0 任务级暂停/恢复（`paused`）与 `task.paused` / `task.resumed` 事件。
- 用 `wait_for_result` / `wait_all` 同步等待结果，用 `on_*` 回调订阅状态事件。
- 用 `terminal_retention_seconds` 与终态清理控制历史任务规模。

## 状态

| 状态 | 含义 | 是否终态 |
| --- | --- | --- |
| `pending` | 已创建，等待 Worker 出队 | 否 |
| `running` | 已被某个节点取走并开始执行 | 否 |
| `waiting` | 1.3 执行中主动挂起，等待外部 `signal()`；不占 Worker 槽位 | 否 |
| `paused` | 2.0 任务级暂停：保存/复用检查点并中断当前执行；不占队列、不占 Worker 槽位，计入执行面 Inventory 与 Lease 续期 | 否 |
| `success` | 执行完成且返回值已保存 | 是 |
| `failed` | 执行失败且重试已耗尽、被回收器判定失败、等待超时，或执行器上报业务失败 | 是 |
| `cancelled` | 被显式取消 | 是 |
| `scheduled` | 枚举中预留；1.x 的延时任务在等待期间仍为 `pending` | 否 |

## 正常流转

```mermaid
stateDiagram-v2
    [*] --> pending: submit()
    pending --> running
    running --> waiting: wait_for_signal()
    waiting --> pending: signal(payload)
    waiting --> failed: 等待超时
    running --> success
    running --> failed: 执行失败 / 超时 / 回收
    failed --> pending: 自动重试
    failed --> [*]: 重试耗尽
    pending --> cancelled: 未开始取消
    running --> cancelled: 运行中取消
    waiting --> cancelled: 等待中取消
    pending --> paused: pause_task() (2.0)
    running --> paused: pause_task() (2.0)
    waiting --> paused: pause_task() (2.0)
    paused --> pending: resume_task() 注入检查点重新入队 (2.0)
    paused --> cancelled: 取消暂停任务 (2.0)
    success --> [*]
    cancelled --> [*]
```

## 查询与等待

| 方法 | 返回 |
| --- | --- |
| `get_status(task_id)` | 状态字符串；任务不存在返回 `None` |
| `get_task(task_id)` | 完整记录，包含数据、优先级、进度、节点、重试次数、时间戳 |
| `get_result(task_id)` | `task_id`、`status`、`result`、`error`、`error_info`、`failure_reason`、`task_type`、`batch_id`、`tags`、`metadata`、`parent_task_id`、`estimated_cost`、`cost_tracking`、`queue_wait_ms`、`duration_ms`、创建与完成时间 |
| `wait_for_result(task_id, timeout=300)` | 成功返回结果；失败、取消或超时抛出异常 |
| `wait_all(task_ids, timeout=None)` | 1.7 起返回与输入顺序一致的结果视图列表；不存在或未结束为 `None`，单项失败不抛异常，超过共享截止抛 `WaitAllTimeoutError`；1.12 起本地由完成通知唤醒 |
| `wait_any(task_ids, timeout=None)` | 1.12 返回首个终态任务的结果视图；空输入或全部缺失返回 `None`，超过共享截止抛 `WaitAnyTimeoutError` 且不取消任务 |
| `iter_results_async` / `as_completed` | 1.13 按完成顺序逐条产出结果视图；共享截止超时抛 `WaitStreamTimeoutError` 且不取消任务 |

:::note

**跨节点等待：**`wait_for_result()` 除了监听本节点事件，还会按 0.2 秒间隔回查存储，因此任务在其他节点执行时也能及时返回。

:::

## 事件

回调必须是异步函数，签名为 `async def handler(event: TaskEvent)`。事件先进入后台队列，再由 EventBus 的消费任务依次分发给订阅者；回调抛出的异常会被记录并吞掉，不会影响任务执行。

| 注册方法 | 事件 | `event.data` |
| --- | --- | --- |
| `on_created` | `task.created` | 任务的完整字典 |
| `on_started` | `task.started` | `{"node_id": "..."}` |
| `on_completed` | `task.completed` | 执行器的原始返回值 |
| `on_failed` | `task.failed` | `{"error": "..."}` |
| `on_cancelled` | `task.cancelled` | `None` |
| `on_progress` | `task.progress` | `{"progress": 0.5, "message": "...", "timestamp": ...}` |
| `on_reclaimed` | `task.reclaimed` | 回收原因等信息 |
| `event_bus.subscribe("task.waiting", handler)` | `task.waiting`（1.3） | 等待键与到期时间 |
| `event_bus.subscribe("task.signal_received", handler)` | `task.signal_received`（1.3） | 唤醒 payload |
| `event_bus.subscribe("task.signal_reverted", handler)` | `task.signal_reverted`（1.3） | 唤醒后入队失败的回滚原因 |
| `event_bus.subscribe("task.paused", handler)` | `task.paused`（2.0） | `{"old_status": "running"}` |
| `event_bus.subscribe("task.resumed", handler)` | `task.resumed`（2.0） | `{"old_status": "paused"}` |
| `event_bus.subscribe("task.checkpointed", handler)` | `task.checkpointed` | `{"version": 3}` |
| `event_bus.subscribe("task.cost_reported", handler)` | `task.cost_reported` | 本次上报的成本明细 |

:::note

**1.1 / 1.3 / 2.0 新增事件没有便捷方法：**`task.checkpointed`、`task.cost_reported`、`task.waiting`、`task.signal_received`、`task.signal_reverted`、`task.paused`、`task.resumed` 只能通过 `pool.event_bus.subscribe("事件名", handler)` 订阅。

:::

启用 [持久化事件](../reliability/event-store.md) 后，上表中的状态迁移事件会与任务状态同事务写入事件存储：`created`、`started`、`waiting`、`signal_received`、`signal_reverted`、`completed`、`failed`、`cancelled`、`retry`、`deleted` 以及 2.0 的 `paused` / `resumed` / `reclaimed` 可查询与重放；`progress`（默认）、`checkpointed`、`cost_reported` 不在持久化范围内。

```python
import asyncio
from neotask import TaskPool, TaskPoolConfig

async def on_completed(event):
    print("done", event.task_id, event.data)

pool = TaskPool(executor=handle)
pool.on_completed(on_completed)
```

## 事件总线背压

默认事件队列无界，生产速度只受内存限制。设置 `event_queue_max_size` 后，队列满时新事件会被丢弃并计数；单个回调超过 `event_slow_handler_threshold` 秒时会累加慢回调计数。丢弃事件不会改变任务状态，但会让依赖该事件的监控或后续流程漏掉一次通知。

```python
config = TaskPoolConfig(
    event_queue_max_size=1000,        # None 表示无界
    event_overflow_policy="drop",    # 当前仅支持 drop
    event_slow_handler_threshold=0.5,
)
pool = TaskPool(executor=handle, config=config)

print(pool.event_bus.get_stats())
# queue_size / max_queue_size / processed_events / dropped_events
# slow_handler_calls / slow_handler_threshold / is_running
```

:::warning

**慢订阅者会延后事件时刻**：事件由独立消费任务处理，`task.completed` 的观测时间可能晚于任务实际完成时间。需要精确执行耗时时，在任务体内打点或用 `get_task()` 的时间戳；不要把事件延迟当作执行延迟。

:::

## 终态清理

1.0.8 起默认每 60 秒清理一次已过保留期的 `success` / `failed` / `cancelled` 任务，避免内存与存储随任务量无限增长。保留时长取 `terminal_retention_seconds`，为 0 时使用任务自身 `ttl`。

```python
config = TaskPoolConfig(
    enable_terminal_cleanup=True,
    terminal_cleanup_interval=60.0,
    terminal_retention_seconds=0,     # 0 = 按任务 ttl 清理
)

# 立即清理已过保留期的终态任务，返回清理数量
removed = pool.cleanup_terminal_tasks()
```

:::note

清理只删除已过保留期的终态记录，不影响 `pending` / `running` 任务，也不等同于故障回收。被清理任务的 checkpoint 会一并删除。需要长期保留审计记录时，关闭自动清理或把 `terminal_retention_seconds` 设为足够大的值，并自行归档。

:::

## 进度上报

异步任务调用 `report_progress()`；线程执行器中的同步任务调用 `report_progress_sync()`。进度值会收敛到 0 至 1，任务成功后自动置为 1.0。

```python
from neotask import report_progress, report_progress_sync

async def async_task(data):
    await report_progress(0.3, "解析输入")
    await asyncio.sleep(1)
    await report_progress(0.8, "写入结果")
    return {"ok": True}

def thread_task(data):
    report_progress_sync(0.5, "处理中")
    return {"ok": True}
```

:::warning

进程执行器运行在独立进程中，无法共享进度上下文，`report_progress()` 会返回 `False`。

:::

## 取消、重试与删除

| 操作 | 行为 | 限制 |
| --- | --- | --- |
| `cancel(task_id)` | 从队列移除并置为 `cancelled` | 仅 `pending` / `running` / `waiting` / `paused` 可取消；正在执行的业务代码不会被强制终止 |
| `retry(task_id, delay=0)` | 把终态任务重置为 `pending` 并重新入队，同时注入最近一次 checkpoint | 仅 `failed` / `cancelled` 可重试；`retry_count` 保留 |
| `pause_task(task_id)`（2.0） | 把 `pending` / `running` / `waiting` 任务持久化为 `paused`，保存/复用检查点并中断当前执行；发布 `task.paused` | 仅适用于上述非终态任务；线程 / 进程执行器只能协作中断，不强制终止 |
| `resume_task(task_id)`（2.0） | 把 `paused` 任务恢复为 `pending`，注入最近检查点并以内部高优先级重新入队；发布 `task.resumed` | 任务必须处于 `paused`；恢复后从头重跑或从检查点续跑，副作用需幂等 |
| `delete(task_id)` | 删除任务记录并清理等待者 | 不会停止已经开始执行的代码 |

:::note

**自动重试**：执行失败后，若 `retry_count < max_retries`，任务回到 `pending` 并重新入队。1.11 起延迟由 `RetryPolicy` 计算（默认线性 `retry_delay × n`），可配置 fixed / exponential 与延迟上限；1.13 起按失败类别决定是否重试：普通异常与 `report_failure(..., retryable=True)` 进入重试，`NonRetryableError` 与默认 `report_failure()` 零重试。见 [重试策略](./retry-policy.md)。自动重试与手动重试都会把最近一次 checkpoint 注入 `data["__checkpoint__"]`；重试耗尽后写入 `failed`，Redis 模式下同时投递死信队列。

**预算守卫**：1.13 起配置了 `max_cost` / `max_tokens` 的任务在成本落库后判定，严格超过上限时以 `failed` + `BUDGET_EXCEEDED` 终结，保留已累计成本，不重试、不进死信，见 [预算护栏](./budget-guard.md)。

:::

:::note

**业务失败**：执行器调用 `report_failure(reason, detail)` 后，任务在本次执行结束时直接置为 `failed`，记录 `failure_reason`，不消耗重试预算、不写入死信队列。判定与外部终结方式见 [故障恢复](../reliability/failure-recovery.md)。

:::

## 注意事项与建议

- 取消、重试与删除都不会强制终止已经开始执行的业务代码：`cancel()` 仅对 `pending` / `running` / `waiting` / `paused` 有效，`delete()` 也不停止执行中的代码。
- `TaskPool.pause()` / `resume()` 是实例级队列暂停/恢复；按任务暂停/恢复使用 `pause_task(task_id)` / `resume_task(task_id)`（同步与 `_async` 版本）。接入 2.0 执行面后，`paused` 任务仍继续 Lease 续期与 Inventory 上报。
- 自动重试与手动重试都会注入最近一次 checkpoint；`retry()` 仅适用于 `failed` / `cancelled` 任务，且保留原有 `retry_count`。
- 进程执行器不共享进度上下文，`report_progress()` 返回 `False`，需要进度上报时改用异步或线程执行器。
- 设置有界事件队列后丢弃事件不会改变任务状态，但会让依赖该事件的监控或后续流程漏掉通知，可用 `event_bus.get_stats()` 观察丢弃与慢回调计数。
- 事件由独立消费任务分发，`task.completed` 的观测时间可能晚于任务实际完成时间；精确执行耗时请用 `get_task()` 时间戳或在任务体内打点。
- 终态清理只删除过期的终态记录并一并删除 checkpoint，不等同于故障回收；需要长期保留审计记录时关闭自动清理或调大 `terminal_retention_seconds` 并自行归档。
