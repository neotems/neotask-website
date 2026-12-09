---
title: "监控与健康检查"
description: "指标快照与周期推送、健康检查、事件总线背压、可选监控入口与 Prometheus 上报。"
slug: /monitoring
sidebar_label: "监控与健康检查"
sidebar_position: 6
---

NeoTask 提供任务指标、健康检查与指标上报三类能力。核心指标都是进程内数据，默认不启动 HTTP 端点；需要界面或 JSON 入口时，可手动启用轻量 `WebUIServer`。

## 统计快照

```python
stats = pool.get_stats()
print(stats["queue_size"], stats["completed"], stats["failed"])
print(stats["metrics"]["p95_execution_time"])
```

| 字段 | 说明 |
| --- | --- |
| `queue_size` | 优先队列与延时队列中的任务总数 |
| `total` / `pending` / `running` | 按存储统计的任务数量 |
| `completed` / `failed` / `cancelled` | 终态任务数量 |
| `success_rate` | 成功 / (成功 + 失败) |
| `node_id` | 当前节点标识 |
| `metrics` | 指标摘要；仅 `enable_metrics=True` 时存在 |
| `reclaimer` | 回收统计；仅 Redis 模式存在 |
| `prefetcher` | 预取统计；仅启用预取时存在 |

`TaskScheduler.get_stats()` 在相同字段上追加 `periodic` 与 `time_wheel`。

## 轻量监控快照（1.2）

`get_stats()` 会做较重的聚合查询；如果只是给探针、看板或日志采集器提供数字，用 1.2 新增的 `get_metrics()`。它只读取计数与聚合结果，不加载任务实体，单次开销低，可以高频调用。

```python
snapshot = pool.get_metrics()
# {
#   "pending": 12, "running": 4, "completed": 1820, "failed": 3,
#   "worker_concurrency": 10, "active_workers": 4,
#   "queue_depth_by_priority": {0: 0, 1: 2, 2: 6, 3: 4},
#   "retry_queue_size": 1,
#   "oldest_pending_age_seconds": 0.8,
#   "storage_backend": "sqlite", "storage_healthy": True,
#   "checkpoint_count": 7, "context_key_count": 0
# }

unsubscribe = pool.on_metrics(push_snapshot, interval=30)
# ... 退出前调用 unsubscribe() 停止推送
```

| 字段 | 说明 |
| --- | --- |
| `pending` / `running` | 当前待执行与执行中的任务数 |
| `completed` / `failed` | 当前保留期内的终态计数；不是历史累计值 |
| `worker_concurrency` / `active_workers` | 配置并发与实际忙碌的 Worker 数 |
| `queue_depth_by_priority` | 各优先级队列深度，键为 0–3 |
| `retry_queue_size` | 等待重试的任务数；持续上涨说明上游不稳定 |
| `oldest_pending_age_seconds` | 最老待处理任务的等待时长，判断排队恶化最直接 |
| `storage_backend` / `storage_healthy` | 后端类型与一次轻量健康探测结果 |
| `checkpoint_count` / `context_key_count` | 断点数量与 Blackboard 键数量；未启用时为 0 |

- 任何底层查询失败时，对应字段退化为 `None`，不会抛异常；用于探针时应显式处理 `None`。
- `on_metrics(handler, interval=60)` 按固定间隔把快照推给回调，返回取消订阅的函数；适合直接对接 StatsD、日志或自建看板，不需要自己起定时器。
- 快照不包含耗时分位数与成本明细；这些仍从 `get_stats()["metrics"]`、`get_result()` 或 `get_cost_summary()` 读取。

:::note

**三种观测接口怎么选：**`get_stats()` 面向人工排查与完整摘要；`get_metrics()` 面向高频探针与周期上报；`get_health_status()` 面向就绪 / 存活探针。探针不要用 `get_stats()` 做高频轮询。

:::

## 事件总线状态

```python
bus = pool.event_bus.get_stats()
# {
#   "queue_size": 0,
#   "max_queue_size": None,
#   "processed_events": 12034,
#   "dropped_events": 0,
#   "slow_handler_calls": 0,
#   "slow_handler_threshold": 1.0,
#   "is_running": True
# }
```

| 字段 | 说明 |
| --- | --- |
| `queue_size` | 当前待处理事件数；持续上涨说明消费跟不上生产 |
| `max_queue_size` | 配置的上限；`None` 表示无界 |
| `processed_events` | 已分发事件总数 |
| `dropped_events` | 有界队列满时丢弃的事件数 |
| `slow_handler_calls` | 超过阈值的回调次数 |
| `slow_handler_threshold` | 慢回调告警阈值（秒） |
| `is_running` | 事件消费任务是否在运行 |

:::warning

**指标依赖事件时序：**`metrics.throughput` 与完成计数由生命周期事件推导。事件总线异步化后，慢订阅者会延后 `task.completed` 的观测时刻，使短窗口吞吐和延迟看起来偏低。排查时同时查看 `queue_size` 与 `slow_handler_calls`，不要把事件积压误判为任务执行慢。

:::

:::note

**终态清理影响计数：**默认每 60 秒清理过期终态任务，`completed` / `failed` / `cancelled` 是当前存储中的记录数，不是历史累计值。累计口径请看 `metrics.total_completed` 等计数器。

:::

## 任务指标

| 指标 | 说明 |
| --- | --- |
| `total_submitted` | 提交总数 |
| `total_completed` / `total_failed` / `total_cancelled` | 终态计数 |
| `total_retried` | 重试次数 |
| `pending` / `running` | 瞬时数量 |
| `avg_execution_time`、`p50/p90/p95/p99_execution_time` | 执行耗时，来自最近 1000 个样本 |
| `avg_queue_time`、`p95_queue_time` | 排队耗时 |
| `throughput` | 按完成事件计算的吞吐 |
| `priority_counts` | 各优先级提交数量 |
| `system` | CPU、内存、线程数等；需要 `psutil` |

:::note

**采样窗口：**耗时分位数基于滑动窗口（默认 1000 条），不是全量历史。窗口填满后旧样本会被丢弃，长尾指标需结合外部监控系统。

:::

## 任务级耗时与成本（1.1）

除聚合指标外，每条任务记录都保存排队与执行耗时，以及调用方上报的成本：

```python
result = pool.get_result(task_id)
print(result["queue_wait_ms"], result["duration_ms"])
print(result["estimated_cost"], result["cost_tracking"])
# cost_tracking: {"tokens_in": 120, "tokens_out": 48,
#                 "api_calls": 1, "estimated_cost": 0.0012, "currency": "USD"}

pool.get_cost_summary(task_ids)   # 跨任务聚合
```

- `queue_wait_ms` 与 `duration_ms` 由 NeoTask 自动计算，重试后按新一轮覆盖。
- 成本是执行器通过 `report_cost()` 或 `pool.report_cost()` 累加的，未上报的任务不产生成本数据。
- `task.cost_reported` 与 `task.checkpointed` 事件可用于实时看板，但事件可能被有界队列丢弃，统计口径以存储查询为准。

## 健康检查

```python
health = pool.get_health_status()
# {
#   "status": "healthy" | "degraded" | "unhealthy",
#   "node_id": "...",
#   "checks": {...},
#   "active_nodes": 2,
#   "heartbeat": {...},
#   "reclaimer": {...}
# }
```

| 检查项 | 内容 |
| --- | --- |
| storage | 存储可读写 |
| queue | 队列是否可用、是否接近容量上限 |
| system | CPU、内存、磁盘使用率；超过 90% 记为 degraded；未安装 `psutil` 时跳过 |

- 结果缓存 5 秒，短时间内重复调用不会重复执行检查。
- 单项检查默认超时 5 秒，避免依赖不可达时阻塞调用方。
- 任一检查 `unhealthy` 时总状态为 `unhealthy`；存在 `degraded` 时为 `degraded`。

## 控制台上报

```python
config = TaskPoolConfig(enable_reporter=True)
pool = TaskPool(executor=handle, config=config)
```

启用后每 60 秒向控制台输出一次 `get_stats()` 摘要。它适合本地观察，不适合生产监控。

## 轻量监控入口（可选）

1.0.8 不会自动启动 Web 服务。需要 HTTP 指标入口时，安装 `neotask[ui]` 并手动启动 `WebUIServer`。它提供根页面与 `/api/stats`，后者返回 `get_stats()` 的结果。

```python
from neotask.web.server import WebUIServer

server = WebUIServer(scheduler, host="127.0.0.1", port=8080)
server.start()   # 后台线程启动 uvicorn

# GET http://127.0.0.1:8080/api/stats
# 退出时调用 server.stop()
```

- 这是轻量监控入口，不提供任务编排、编辑、鉴权或历史存储。
- `TaskPool` / `TaskScheduler` 不会自动挂载它，需要自行实例化。
- 默认只监听本机。暴露到其他主机前，请置于鉴权代理之后。

## Prometheus

库内提供 `PrometheusReporter`，通过 Pushgateway 推送指标，不暴露 `/metrics` 端点。

```python
from neotask import ReporterManager, PrometheusReporter

reporter = PrometheusReporter("http://pushgateway:9091", job_name="neotask")
manager = ReporterManager(interval=60)
manager.add_reporter(reporter)
manager.set_metrics_callback(pool.get_stats)
await manager.start()
```

:::warning

**额外依赖：**`PrometheusReporter` 使用 `aiohttp`，它不在 NeoTask 的依赖或 extras 中，需要自行安装。上报字段仅包含提交/完成/失败/成功率、pending/running 以及平均与 P95 执行耗时。

:::

## 事件驱动采集

指标由生命周期事件推导：`task.created`、`task.started`、`task.completed`、`task.failed`、`task.cancelled`、`task.retry`。因此指标只覆盖当前进程产生或消费的事件，跨节点汇总需要把各节点数据送到同一个监控系统。有界事件队列发生丢弃时，依赖事件的统计也会缺失对应记录。

1.1 新增的 `task.checkpointed` 与 `task.cost_reported` 不参与内置吞吐与耗时统计，可用于业务侧采集 checkpoint 版本与成本明细。
