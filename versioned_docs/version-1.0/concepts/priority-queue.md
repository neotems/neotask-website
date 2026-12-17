---
title: "优先级队列"
description: "四级优先级的排序规则、同级 FIFO 边界与批量提交行为。"
slug: /priority-queue
sidebar_label: "优先级队列"
sidebar_position: 5
---

NeoTask 使用四级优先级。数值越小越优先，`CRITICAL` 最先被取出。优先级在提交时确定；1.11 起可在任务仍是 `pending` 时用 `update_priority()` 调整，执行期间不变。

## 使用场景

- 按业务重要程度区分任务：告警、计费设为高优先级，后台清理设为低优先级。
- 批量提交同类任务时共用一个优先级。
- 1.11 起在任务仍为 `pending` 时用 `update_priority()` 动态调整出队顺序。
- 排查同优先级出队顺序、Redis 自定义任务 ID 或预取导致的乱序问题。

## 优先级取值

| 枚举 | 数值 | 用途 |
| --- | --- | --- |
| `TaskPriority.CRITICAL` | 0 | 必须尽快处理的任务 |
| `TaskPriority.HIGH` | 1 | 高于常规优先级 |
| `TaskPriority.NORMAL` | 2 | 默认值 |
| `TaskPriority.LOW` | 3 | 可延后处理的后台任务 |

```python
from neotask import TaskPool, TaskPriority

pool = TaskPool(executor=handle)

pool.submit({"job": "cleanup"}, priority=TaskPriority.LOW)
pool.submit({"job": "billing"}, priority=TaskPriority.HIGH)
pool.submit({"job": "alert"}, priority=0)  # 也可直接传整数

# 批量提交共用一个优先级
pool.submit_batch([{"job": "report"}], priority=TaskPriority.NORMAL)
```

## 排序规则

| 存储 | 实现 | 同优先级顺序 |
| --- | --- | --- |
| memory | 最小堆，元素为 `(priority, sequence, task_id)` | 严格 FIFO，由自增序号保证 |
| SQLite | `ORDER BY priority ASC, created_at ASC` | 按入队时间 FIFO |
| Redis | ZSET，score 为优先级 | 按成员字典序；默认任务 ID 带时间戳前缀，效果接近 FIFO |

:::warning

**自定义任务 ID 会影响 Redis 顺序**：Redis 中相同 score 的成员按字典序排列。如果传入无序的自定义 `task_id`，同优先级任务将不再按提交顺序出队。需要严格 FIFO 时请使用默认 ID 或选择 SQLite。

:::

## 优先级与并发

优先级决定出队顺序，不抢占正在执行的任务。若 10 个 Worker 都在执行低优先级长任务，新到的 `CRITICAL` 任务仍需等待空闲 Worker。需要更低延迟时：

- 提高 `worker_concurrency`，保留空闲执行能力；
- 把长任务拆分为多个短任务，减少单次占用；
- 为关键任务使用独立的 TaskPool 实例与存储命名空间。

:::warning

**没有优先级老化**：队列只按数值排序，不会因为等待时间长而提升低优先级任务。持续不断的高优先级流量会让 `LOW` 任务长期得不到执行；需要公平性时，应在业务层限流高优先级提交，或把低优先级任务放到独立队列。

:::

## 系统内部优先级（1.9）

除用户优先级 `0–3` 外，1.9 新增仅供内核使用的保留带 `-8..-1`，用于让内部续跑先于普通任务出队：

| 档位 | 值 | 用途 |
| --- | --- | --- |
| `SIGNAL` | -3 | `signal()` 唤醒续跑 |
| `TIMEOUT` | -2 | 执行 / 等待超时后的重派 |
| `RECOVERY` | -1 | 启动恢复、死节点与孤儿任务回收 |

- 只影响队列项顺序，`Task.priority` 始终保存用户声明值 `0–3`；统计、事件与重试策略不变。
- 公开入口继续只接受 `0–3`，传入 `-1`、`4`、布尔值等会抛 `InvalidPriorityError`，不会静默回退。
- 普通异常重试、手动重试、锁丢失重试与停机回灌不升级为系统档。
- 1.9 起队列深度增加 `system` 桶，Prometheus 导出 `neotask_internal_requeues_total{source}`，操作台也可查看系统档重排计数。

## 调整 PENDING 任务优先级（1.11）

```python
pool.update_priority(task_id, 0)              # 同步
await pool.update_priority_async(task_id, 0)  # 异步
```

- 只接受 `pending` 任务与用户优先级 `0–3`；非法值抛 `InvalidPriorityError`，任务不存在或非 `pending` 返回 `False`。
- 先以 CAS 更新任务字段，再尽力重排即时或延迟队列；队列重排失败不回滚字段。
- 不抢占正在执行的 `running` 任务，也不设置内部系统优先级。
- 阻塞或尚未入队的 `pending` 任务只更新字段，后续释放/入队时按新值生效。
- 延迟任务同步更新提升优先级，到期后按新值进入就绪队列。

:::note

**相关页面：**[任务解释 explain_task](../reference/task-explanation.md) · [任务依赖与链式提交](./task-dependencies.md)

:::

## 预取对顺序的影响

启用预取后，Worker 会一次从队列取出 `prefetch_size` 个任务放入本地队列。跨优先级的严格顺序只在每次批量出队时成立；本地队列中的低优先级任务可能先于共享队列中新到达的高优先级任务执行。

:::note

对顺序敏感的场景应设置 `enable_prefetch=False`，或使用 `worker_concurrency=1` 并将 `prefetch_size` 设为 1。更多说明见 [预取机制](../reliability/prefetch.md)。

:::

## 延时任务

`submit(..., delay=n)` 的任务先进入延时队列，到期后再按原优先级进入优先队列。`delay=0` 直接进入优先队列。延时队列是进程内最小堆，不随存储持久化。

## 注意事项与建议

- 优先级只决定出队顺序，不抢占正在执行的任务；大量低优先级长任务会推迟 `CRITICAL` 任务，可提高并发、拆分长任务或使用独立 TaskPool。
- 没有优先级老化：持续的高优先级流量会让 `LOW` 任务长期得不到执行；需要公平时在业务层限流高优先级提交，或拆分独立队列。
- Redis 中相同 score 按字典序出队，无序的自定义 `task_id` 会破坏同优先级 FIFO；需要严格 FIFO 时使用默认 ID 或选择 SQLite。
- 公开入口只接受 `0–3`，传入 `-1`、`4` 或布尔值会抛 `InvalidPriorityError`；`-8..-1` 为内核保留档，业务不要使用。
- `update_priority()` 只作用于 `pending` 任务，不抢占 `running` 任务；队列重排失败不会回滚字段更新。
- 启用预取时跨优先级的严格顺序只在每次批量出队时成立；顺序敏感场景关闭预取，或使用 `worker_concurrency=1` 且 `prefetch_size=1`。
