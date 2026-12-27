---
title: "展示快照 snapshot"
description: "snapshot()/snapshot_async() 的稳定展示字段、与 get_metrics 的区别和适用场景。"
slug: /snapshot
sidebar_label: "展示快照 snapshot"
sidebar_position: 7
---

`snapshot()` 返回面向展示的稳定子集，适合直接放入对话卡片、CLI 或简单仪表盘；详细监控仍用 `get_metrics()` / Prometheus。

## 使用场景

- 在对话卡片、机器人回复或 CLI 输出中展示当前队列概况，只需少量稳定字段。
- 为简单仪表盘提供轻量的单节点状态摘要，避免拉取完整指标集。
- 需要冻结字段契约、不希望因监控字段扩展而频繁调整展示层时使用。

## API

```python
snapshot = pool.snapshot()
snapshot = await pool.snapshot_async()
```

`TaskScheduler` 提供同名委托方法。

## 字段

| 字段 | 说明 |
| --- | --- |
| `schema_version` | 当前为 `1` |
| `node_id` / `generated_at` / `storage` | 节点、生成时间与存储后端 |
| `pending` / `running` / `waiting` / `failed` | 聚合计数 |
| `queue_by_priority` | 按优先级队列深度 |
| `workers.active` / `total` / `utilization` | Worker 占用 |
| `retry_queue` | 等待重试数量 |
| `oldest_pending_age_seconds` | 最老待处理任务年龄 |
| `health.storage` | 存储健康状态，未知时为 `null` |

## 与 `get_metrics()` 的区别

- `get_metrics()` 是监控超集，字段可能继续扩展；`snapshot()` 是冻结的展示契约。
- 两者都只读聚合计数，不加载任务实体。
- `snapshot()` 不替代 Prometheus，也不做跨节点聚合。

相关页面：[监控与健康检查](../reliability/monitoring.md)

## 注意事项与建议

- 用它做展示，不做监控：需要完整监控字段时用 `get_metrics()`，`snapshot()` 是冻结的展示子集。
- 只读且轻量：两者都不加载任务实体，适合放进对话卡片、CLI 或看板。
- 单节点口径：`snapshot()` 不跨节点聚合，Redis 多节点时每个节点独立。
- 不作 Prometheus 替代：需要长尾/分位数指标时接入 Prometheus 或外部监控系统。
