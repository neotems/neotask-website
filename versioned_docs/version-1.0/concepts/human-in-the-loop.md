---
title: "人工介入：等待与信号"
description: "v1.3 引入的 waiting 状态：任务挂起释放并发、外部 signal 唤醒、等待超时与事件语义。"
slug: /human-in-the-loop
sidebar_label: "人工介入：等待与信号"
sidebar_position: 3
---

1.3 新增人工介入能力：任务在执行中可以主动挂起，进入 `waiting` 状态并释放 Worker 并发槽位，等待外部审批、回调或人工数据。外部调用 `signal()` 唤醒后，任务以 `pending` 重新入队并重新执行执行器。

```mermaid
stateDiagram-v2
    [*] --> running: Worker 取任务
    running --> waiting: wait_for_signal()
    waiting --> pending: signal(payload)
    pending --> running: 重新出队
    waiting --> failed: 等待超时
```

## 使用场景

- 审批流：任务在发布等关键动作前挂起，等待外部 `signal()` 放行或拒绝。
- 等待人工数据或回调：挂起释放 Worker 并发槽位，外部补齐数据后继续执行。
- 需要长时间等待且不想占用并发：`wait_for_signal()` 挂起即释放槽位，唤醒后重新入队。

## 执行器内等待

异步任务使用 `await wait_for_signal()`，线程执行器使用 `wait_for_signal_sync()`：

```python
from neotask import wait_for_signal

async def publish(data):
    draft = build_draft(data)
    approval = await wait_for_signal("approval", timeout=3600)
    if not approval.get("approved"):
        return {"published": False}
    return await publish_now(draft)
```

| 参数 | 说明 |
| --- | --- |
| `signal` | 业务等待键，如 `"approval"`；同一任务多次等待靠它区分 |
| `timeout` | 等待时长（秒）；`None` 时使用 `waiting_timeout`，两者都为空则不超时 |
| 返回值 | `pool.signal(task_id, payload)` 传入的 `payload`，异步与同步版本一致 |

- 首次调用会把任务持久化为 `waiting`、记录等待键与到期时间，然后中止本次执行并释放并发槽位；不占用 `task_timeout` 预算。
- 唤醒后任务重新执行，`wait_for_signal()` 直接返回 payload，**执行器会从头重跑**。前序步骤必须幂等，或配合 [断点续跑](../reliability/checkpoint.md) 恢复中间状态。
- 进程执行器拿不到执行上下文，调用会抛 `RuntimeError`；改用异步或线程执行器。

## 外部唤醒

```python
pool.signal(task_id, {"approved": True, "reviewer": "alice"})
```

- 只接受 `waiting` 状态；重复唤醒、任务已结束或状态已变化返回 `False`，不产生二次副作用。
- 先到先得：成功时写入 payload、把任务转为 `pending`、重新入队并发布 `task.signal_received`。
- 入队失败（队列满或已暂停）会回滚到 `waiting`，任务保持等待，调用方可稍后重试。
- 唤醒可以来自其他进程或其他节点；实现会先回查存储，不依赖本地位点。

## 等待超时

| 配置 | 默认值 | 说明 |
| --- | --- | --- |
| `waiting_timeout` | `None` | 默认等待上限（秒）；`None` 表示不超时 |
| `waiting_scan_interval` | `30.0` | 后台扫描到期等待任务的间隔（秒）；≤ 0 关闭 |

超时由后台扫描把任务置为 `failed`，`failure_reason` 为 `waiting_timeout`，不会自动重试。也可以手动触发一次扫描：

```python
failed_count = pool.cleanup_expired_waiting()
```

## 并发、限流与恢复

- 挂起即释放 Worker 并发槽位与分组并发名额；唤醒后重新参与分组准入，不绕过 [分组限流](./group-limits.md)。
- 等待与唤醒不消耗重试预算，`retry_count` 不变。
- 进程重启后 `waiting` 任务保持等待，不会自动执行也不会被回收；超时扫描继续生效。
- `list_tasks(status="waiting")` 可以列出等待中的任务，Web 操作台同样支持筛选与唤醒。

## 事件

| 事件 | 触发时机 | 负载 |
| --- | --- | --- |
| `task.waiting` | 任务成功挂起 | 等待键与到期时间 |
| `task.signal_received` | signal 成功且重新入队 | 唤醒 payload |
| `task.signal_reverted` | 唤醒后入队失败并回滚 | 回滚原因 |

启用 [持久化事件](../reliability/event-store.md) 后，这三个事件与状态迁移同事务写入，进程重启后仍可查询；未启用时只走 EventBus。

## 使用要点

- 等待键要稳定且可枚举，便于运维定位与批量唤醒。
- 对审批类流程设置合理的 `waiting_timeout`，避免任务永久悬挂。
- 执行器重跑意味着副作用必须幂等；不要在挂起前提交不可撤销的外部操作。
- 大量等待任务会占用存储记录而非执行槽位，仍建议配合 `ttl` 与终态清理控制规模。

## 注意事项与建议

- 唤醒后执行器会从头重跑，`wait_for_signal()` 直接返回 payload；挂起前的副作用必须幂等，或配合 [断点续跑](../reliability/checkpoint.md) 恢复中间状态，不要在挂起前提交不可撤销的外部操作。
- `signal()` 只接受 `waiting` 状态，重复唤醒或状态已变化返回 `False`；入队失败会回滚到 `waiting`，调用方可稍后重试。
- 超时由后台扫描把任务置为 `failed`，`failure_reason` 为 `waiting_timeout` 且不会自动重试；审批类流程应设置合理的 `waiting_timeout`，必要时用 `cleanup_expired_waiting()` 手动兜底。
- 进程执行器拿不到执行上下文，调用 `wait_for_signal()` 会抛 `RuntimeError`，需改用异步执行器或线程执行器的 `wait_for_signal_sync()`。
- 挂起释放 Worker 并发槽位与分组并发名额，唤醒后需重新参与分组准入；等待与唤醒不消耗重试预算，`retry_count` 不变。
- 进程重启后 `waiting` 任务保持等待，不会自动执行也不会被回收；大量等待任务会占用存储记录而非执行槽位，建议配合 `ttl` 与终态清理控制规模。
