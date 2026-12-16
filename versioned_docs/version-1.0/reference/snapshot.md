---
title: "展示快照 snapshot"
description: "snapshot()/snapshot_async() 的稳定展示字段、与 get_metrics 的区别和适用场景。"
slug: /snapshot
sidebar_label: "展示快照 snapshot"
sidebar_position: 7
---

`snapshot()` 返回面向展示的稳定子集，适合直接放入对话卡片、CLI 或简单仪表盘；详细监控仍用 `get_metrics()` / Prometheus。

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
