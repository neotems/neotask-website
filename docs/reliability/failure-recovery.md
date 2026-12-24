---
title: "故障恢复"
description: "超时、孤儿任务、僵尸锁的回收规则，死信队列，业务失败与 1.13 重试分类的终结语义。"
slug: /failure-recovery
sidebar_label: "故障恢复"
sidebar_position: 1
---

故障恢复依赖 Redis 模式下的节点心跳、任务回收器与死信队列。memory 与 SQLite 模式没有自动回收能力：进程退出后，运行中的任务会停留在 `running`。终态清理只删除已结束的记录，不属于故障恢复。

## 使用场景

- 节点宕机、进程被杀或执行超时后，希望 `running` 任务被其他节点自动回收并重新入队。
- 需要判断任务最终失败的原因：执行超时、重试耗尽、僵尸锁还是业务失败。
- 执行器发现业务判定不通过时，用 `report_failure()` 直接定稿为 `failed` 而不进入自动重试。
- 排查事件侧投递失败与死信，必要时通过 `list_dead_letters()` / `replay_dead_letter()` 重放。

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

## 事件侧的可恢复性（1.6）

上面的回收、重试与死信解决的是“任务本身”的失败恢复。1.6 引入持久化事件后，多了一条独立的恢复路径：任务的状态变化先原子写入事件存储，再由后台投递器异步派发给订阅者与消费者。

| 故障 | 任务侧结果 | 事件侧结果 |
| --- | --- | --- |
| 进程在投递前崩溃 | 任务状态已按配置持久化 | 事件仍在存储中，重启后按游标继续投递 |
| 订阅者回调抛异常 | 不影响任务 | 按 `delivery_max_attempts` 重试，超限转入事件死信 |
| 进程重启 | running 任务按任务侧规则处理 | 消费者从已提交的 offset 继续，至少投递一次 |
| 存储写满/超容量 | 任务写入回滚 | 按 `overflow_policy` 拒绝提交或裁剪已结束事件 |

任务死信队列与事件死信是两套独立机制：前者存 Redis 中的失败任务记录，后者存投递失败的事件。事件死信通过 `list_dead_letters()` 查询、`replay_dead_letter()` 重放；任务死信仍需人工处理。

```python
# 查看并重放投递失败的事件
for letter in pool.list_dead_letters(limit=20):
    print(letter.event_id, letter.consumer, letter.reason, letter.attempts)

pool.replay_dead_letter(letter.event_id)
```

:::warning

**启用事件存储前先备份**：关闭 `persist_progress` 可显著降低写入量，但进度事件将无法在崩溃后回放。生产环境建议先测出事件写入对吞吐的影响，再决定 `max_total_events` 与保留期。

:::

投递语义是“至少一次”而非“恰好一次”：消费者需要按 `event_id` 或业务键做幂等。完整配置、游标与崩溃矩阵见 [持久化事件](./event-store.md)。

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

## 重试分类（1.13）

1.13 在“全部重试”与“业务失败全不重试”之间增加按类别选择的三档语义：

| 失败类别 | 触发方式 | 自动重试 | 死信（Redis） | `failure_reason` | `error_info` |
| --- | --- | --- | --- | --- | --- |
| 普通异常 | 抛出非 `NonRetryableError` 的异常 | 按 `max_retries` / 退避 | 重试耗尽后写入 | `None` | `HANDLER_ERROR`，`retryable=true` |
| 不可重试异常 | `raise NonRetryableError(...)` | 不重试，`retry_count` 不变 | 不写入 | `None` | `NON_RETRYABLE_ERROR`，`retryable=false` |
| 可重试业务失败 | `report_failure(reason, detail, retryable=True)` | 走既有重试 / 退避 | 重试耗尽后写入 | `reason`（重试成功清除） | `BUSINESS_FAILURE`，`retryable=true` |
| 默认业务拒绝 | `report_failure(reason, detail)`（默认 `retryable=False`） | 不重试，`retry_count` 不变 | 不写入 | `reason` | `BUSINESS_FAILURE`，`retryable=false` |

```python
from neotask import NonRetryableError, report_failure

async def call_model(data):
    if not data.get("prompt"):
        raise NonRetryableError("invalid prompt")               # 零重试、零死信
    if data.get("upstream_busy"):
        report_failure("upstream_busy", "429", retryable=True)  # 进入重试 / 死信链路
        return {"retried": True}
    return {"ok": True}
```

- `NonRetryableError` 从 `neotask` 顶层导出，适用于输入校验失败、内容策略拒绝等重试无意义的场景；任务直接 `FAILED`，不进入重试、不写死信、不消耗 `retry_count`。
- `report_failure(..., retryable=True)` 保留 `error_info.code="BUSINESS_FAILURE"`、`retryable=true` 与 `failure_reason`，适合上游 429 / 5xx 等临时性业务失败；重试成功时清除 `failure_reason`，耗尽后进入既有死信流程。
- 默认 `report_failure(reason, detail)` / `retryable=False` 行为与 1.12 一致。
- 两者都依赖执行上下文：async / thread 执行器可在 handler 内使用；process 执行器不透传 ContextVar，父进程仍用 `pool.report_failure(task_id, reason)` 直接终结。`TaskPool.report_failure[_async]` / `TaskScheduler.report_failure[_async]` 不提供 `retryable` 参数。
- `explain_task()` 对 `NON_RETRYABLE_ERROR` 给出修复输入或原因后重新提交的确定性建议；可重试业务失败耗尽沿用既有重试耗尽建议。

## 边界与前提

- 自动回收只在 `storage_type="redis"` 且配置 `redis_url` 时创建。`enable_reclaimer` 与 `enable_heartbeat` 在 1.0.8 起会真正控制组件创建；关闭心跳会失去节点存活视图，孤儿回收将被跳过。
- 孤儿回收需要节点管理器；没有活跃节点信息时会跳过，避免误判。
- 回收不终止原进程中的业务代码。若旧节点恢复后仍在执行，任务可能被重复执行。
- 锁能降低重复执行概率，但不能替代业务幂等。
- 回收器每周期最多处理 100 个任务；大量堆积时需要多个节点共同回收。

:::note

**推荐做法**：为所有长任务显式设置 `ttl`，保持 `heartbeat_timeout` 小于节点重启时间，并确保任务幂等。相关配置见 [配置参考](../start/configuration.md)。

:::

## 注意事项与建议

- 自动回收只在 `storage_type="redis"` 且配置 `redis_url` 时创建；memory 与 SQLite 没有自动回收，进程退出后运行中的任务会停留在 `running`。
- `task_timeout` 限制单次执行，任务 `ttl` 是回收器判断运行中超时的阈值，两者不是一回事；建议都显式设置，并为长任务调大 `ttl`。
- 回收不终止原进程中的业务代码，旧节点恢复后可能重复执行；锁只能降低概率，不能替代业务幂等。
- 业务失败直接定稿为 `failed`，不进入自动重试、不写入死信队列，`retry_count` 保持不变；需要利用 checkpoint 续跑时显式调用 `retry(task_id)`。
- 1.13 重试分类：确定性失败抛 `NonRetryableError`（零重试、零死信、`NON_RETRYABLE_ERROR`）；临时性业务失败用 `report_failure(..., retryable=True)` 进入既有重试 / 死信链路；默认 `retryable=False` 与旧行为一致。
- `NonRetryableError` 与 `report_failure(retryable=True)` 仅在执行体内有效；进程执行器由父进程调用 `pool.report_failure(task_id, reason)` 直接终结，公开方法不提供 `retryable` 参数。
- 关闭心跳会失去节点存活视图，孤儿回收将被跳过；回收器每周期最多处理 100 个任务，大量堆积时需多个节点共同回收。
- 任务死信与事件死信是两套独立机制：任务死信当前没有公开查询或重放 API，事件死信可用 `list_dead_letters()` / `replay_dead_letter()`，且消费者仍需按 `event_id` 幂等。
