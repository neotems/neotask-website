---
title: "预取机制"
description: "按消费需求驱动的预取触发条件、批量配置与对延迟和优先级的影响。"
slug: /prefetch
sidebar_label: "预取机制"
sidebar_position: 6
---

预取器把共享队列中的任务批量搬到每个 Worker 的本地队列，减少对 Redis 或存储层的出队请求。默认开启。补货节奏由本地队列的消费进度驱动，空闲时由入队事件唤醒；1.2.1 起空队列不再叠加指数退避，稀疏任务不会被预取拖慢到数百毫秒。

## 使用场景

- 高吞吐场景：把共享队列中的任务批量搬到 Worker 本地队列，减少对 Redis 或存储层的出队请求。
- 任务执行时间较长或有 IO 等待时，减少取任务往返以提升吞吐。
- 需要降低跨优先级顺序影响时，按需减小 `prefetch_size` 或关闭预取。

## 配置

```python
from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig(
    prefetch_size=20,        # 每次预取数量
    enable_prefetch=True,
)
pool = TaskPool(executor=handle, config=config)
```

其余参数由 `prefetch_size` 推导，不能通过 `TaskPoolConfig` 单独设置：

| 参数 | 推导规则（默认 `prefetch_size=20`） |
| --- | --- |
| 本地队列容量 | `prefetch_size × 5` = 100 |
| 触发下限 | `max(1, prefetch_size // 4)` = 5 |
| 停止上限 | `prefetch_size × 3` = 60 |
| 等待兜底间隔 | 0.1 秒；仅在等待消费时作为超时，不再是补货节奏上限 |
| 空闲超时 | 5 秒无消费后暂停预取 |
| 空队列等待 | 等待入队通知；1.2.1 起不再叠加指数退避 |

## 触发逻辑

默认使用 HYBRID 策略：

- 本地队列低于下限（5）时立即预取；Worker 每次取走任务后都会检查并置位需求信号；
- 本地队列仍有存货时，等待 Worker 消费到下限再补货，等待超时作为兜底；
- 共享队列为空时等待入队通知，不再固定睡眠 0.1 秒；1.2.1 起也不会在连续空预取时叠加退避。

## 一次预取

1. 计算本地队列剩余容量。
2. 从共享队列批量弹出最多 `prefetch_size` 个任务。
3. 放入本地队列；容量不足时停止放入。
4. Worker 从本地队列取任务执行。

## 对优先级的影响

预取按批出队，跨优先级的严格顺序只在每批出队时成立。本地队列中已存在的低优先级任务，可能先于共享队列中新到达的高优先级任务执行。

| 需求 | 配置 |
| --- | --- |
| 严格优先级顺序 | `enable_prefetch=False` |
| 降低顺序影响 | 减小 `prefetch_size`，例如 1–5 |
| 高吞吐、任务较长 | 增大 `prefetch_size`，例如 50–100 |

## 吞吐与延迟的取舍

预取的主要收益在批量出队侧。1.2.1 基准中，2,000 个 noop 任务、10 Worker：`prefetch_size=20` 完成吞吐 4,241 tasks/s，关闭预取 3,156 tasks/s，提升约 34%。代价是单任务 P50 从 1.20 ms 升至 11.24 ms。

稀疏提交时差异更明显：空闲 1 秒后提交单条任务，关闭预取端到端延迟 1.1–2.2 ms，开启预取为 12.2–26.2 ms，主要来自预取器的合并窗口。1.2.1 修复了空队列上的指数退避，最坏 500 ms 级延迟已消失，但合并窗口仍然存在。

任务体有 IO 等待或执行时间较长时，减少取任务往返的价值更高；极短任务且要求低延迟时，关闭预取或减小批量更合适。

:::note

是否启用应基于任务耗时与队列后端判断：毫秒级以上任务通常受益；极短任务建议用同一组参数做 A/B 对照，而不是默认关闭。数据口径见 [性能基准](../reference/benchmarks.md)。

:::

## 统计

```python
stats = pool.get_stats()
print(stats.get("prefetcher"))
# total_prefetch / total_fetched / total_errors
# avg_batch_size / avg_latency_ms / p95_latency_ms
```

仅在预取启用时返回 `prefetcher` 字段。预取器统计不包含 Worker 实际执行时间。

## 关闭与停机

- `enable_prefetch=False` 后 Worker 直接从共享队列出队。
- 优雅停机时，预取器先等待本地队列被消费；超时后把剩余任务放回共享队列，避免任务变成孤儿。
- 强制终止会丢失本地队列中已出队但未执行的任务，只能等待回收器按 `ttl` 兜底。

## 注意事项与建议

- 预取按批出队，跨优先级的严格顺序只在每批成立；顺序敏感场景设置 `enable_prefetch=False`，或使用 `worker_concurrency=1` 且 `prefetch_size=1`。
- 启用预取会提高吞吐但增加单任务延迟；极短任务且要求低延迟时应关闭预取或减小批量，并用同一组参数做 A/B 对照。
- 其余参数由 `prefetch_size` 推导，不能通过 `TaskPoolConfig` 单独设置；本地队列容量为 `prefetch_size × 5`。
- 优雅停机时预取器会先等待本地队列被消费，超时后把剩余任务放回共享队列；强制终止会丢失已出队但未执行的任务，只能等待回收器按 `ttl` 兜底。
- 仅在预取启用时 `get_stats()` 才返回 `prefetcher` 字段，且统计不包含 Worker 实际执行时间。
