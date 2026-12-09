---
title: "故障恢复"
description: "超时、孤儿任务、僵尸锁的回收规则，死信队列与业务失败的终结语义。"
slug: /failure-recovery
sidebar_label: "故障恢复"
sidebar_position: 1
---

故障恢复依赖 Redis 模式下的节点心跳、任务回收器与死信队列。memory 与 SQLite 模式没有自动回收能力：进程退出后，运行中的任务会停留在 `running`。终态清理只删除已结束的记录，不属于故障恢复。

## 恢复来源

| 场景 | 检测方式 | 处理 |
| --- | --- | --- |
| 执行超时 | 回收器扫描 `running` 任务，比较 `started_at` 与任务 `ttl` | 未耗尽重试则重新入队，否则标记失败 |
| 节点宕机 | 心跳超过 `heartbeat_timeout` 未刷新 | 存活节点回收该节点的任务 |
| 孤儿任务 | 任务所属节点不在活跃节点集合中 | 回收并重新入队 |
| 僵尸锁 | 锁 TTL 低于阈值或已过期 | 由锁扫描器清理 |
| 重试耗尽 | `retry_count ≥ max_retries` | 标记失败并写入死信队列 |

## 时间参数

| 参数 | 默认值 | 作用 |
| --- | --- | --- |
| `task_timeout` | `None` | 单次执行超时；由 Worker 计时，触发后进入重试 |
| 任务 `ttl` | `3600` | 回收器判断运行中超时的阈值；长任务需显式调大 |
| `reclaimer_interval` | `30` | 回收器扫描间隔（秒） |
| `heartbeat_interval` | `5` | 节点心跳间隔（秒） |
| `heartbeat_timeout` | `20` | 节点失联判定（秒） |

:::warning

**两个超时不是一回事：**`task_timeout` 限制单次执行；任务 `ttl` 是回收器判断“这个 running 任务是否已经失联”的依据。仅设置 `task_timeout` 不会改变回收阈值，反之亦然。

:::

## 回收流程

1. 回收器发现超时或孤儿任务。
2. 若 `retry_count < max_retries`，计数加一，状态重置为 `pending`，以 `retry_delay × retry_count` 的延迟重新入队。
3. 否则状态置为 `failed`，写入死信队列，并释放任务锁。
4. 每次处理都会发布 `task.reclaimed` 事件，负载包含原因与动作（`requeued` / `failed`）。

```python
async def on_reclaimed(event):
    print(event.task_id, event.data)

pool.on_reclaimed(on_reclaimed)
```

## 死信队列

Redis 模式下，下列情况会写入死信队列：

- 自动重试次数耗尽；
- 回收后重新入队被拒绝（队列已满或已禁用）；
- 回收时重试已耗尽。

死信保存在 `neotask:dead_letter` 列表与 `neotask:dead_letter:index` 哈希中，默认保留 7 天、最多 10000 条。当前版本没有公开的查询或重放 API，需要人工通过 Redis 客户端读取 `DeadLetterQueue` 数据结构，或自行封装。

## 业务失败与系统异常

1.1 起，执行器可以主动登记“业务判定不通过”。它与抛异常的处理方式不同：业务失败直接定稿为 `failed`，不进入自动重试，也不写入死信队列。

|  | 系统异常 | 业务失败 |
| --- | --- | --- |
| 触发方式 | 执行器抛出异常、超时或被回收 | 调用 `report_failure()` 登记原因 |
| 自动重试 | 按 `max_retries` 重试 | 不重试，`retry_count` 保持不变 |
| `failure_reason` | `None` | 登记的原因标识，如 `qa_failed` |
| 死信队列 | 重试耗尽后写入（Redis） | 不写入 |
| 事件 | `task.failed` | `task.failed` |

```python
from neotask import report_failure

async def review(data):
    score = await grade(data["answer"])
    if score < 60:
        report_failure("qa_failed", f"score={score}")
    return {"score": score}
```

执行器内的 `report_failure()` 是同步函数，只做登记，不中断业务代码；任务函数自然返回后，Worker 按登记的原因把任务置为 `failed`。首次登记生效，后续调用不会覆盖原因。线程执行器同样可用；进程执行器拿不到该上下文，返回 `False`。

进程执行器的父进程或外部编排组件使用任务级 API：

```python
# 仅对 running 任务生效
pool.report_failure(task_id, "qa_failed", "score=42")
```

- 任务级 `report_failure()` 立即终结任务；仍在 `pending` 的任务请先用 `cancel()`。
- 任务的 `error` 字段为 `reason: detail`；未提供 `detail` 时只写入原因。
- 判定结果通过 `get_result()` / `get_task()` 的 `failure_reason` 读取，可与重试耗尽区分。
- 业务失败不会自动续跑；需要利用 checkpoint 继续执行时，显式调用 `retry(task_id)`。

## 边界与前提

- 自动回收只在 `storage_type="redis"` 且配置 `redis_url` 时创建。`enable_reclaimer` 与 `enable_heartbeat` 在 1.0.8 起会真正控制组件创建；关闭心跳会失去节点存活视图，孤儿回收将被跳过。
- 孤儿回收需要节点管理器；没有活跃节点信息时会跳过，避免误判。
- 回收不终止原进程中的业务代码。若旧节点恢复后仍在执行，任务可能被重复执行。
- 锁能降低重复执行概率，但不能替代业务幂等。
- 回收器每周期最多处理 100 个任务；大量堆积时需要多个节点共同回收。

:::note

**推荐做法：**为所有长任务显式设置 `ttl`，保持 `heartbeat_timeout` 小于节点重启时间，并确保任务幂等。相关配置见 [配置参考](../start/configuration.md)。

:::
