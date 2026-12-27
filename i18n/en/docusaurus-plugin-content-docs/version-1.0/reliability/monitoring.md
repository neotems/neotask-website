---
title: "Monitoring and health checks"
description: "Metric snapshots and periodic push, health checks, event bus backpressure, optional monitoring entry points and Prometheus reporting."
slug: /monitoring
sidebar_label: "Monitoring and health checks"
sidebar_position: 7
---

NeoTask offers three capabilities: task metrics, health checks and metric reporting. Core metrics are in-process data and no HTTP endpoint starts by default; when you need a UI or a JSON entry point, you can start the lightweight `WebUIServer` manually.

## Use cases

- Add metric snapshots, periodic push and health checks to your service and wire them into existing monitoring or probes.
- Do high-frequency reporting with the lightweight `get_metrics()` snapshot or the `on_metrics()` periodic push.
- Watch event bus backpressure (dropped events, slow handlers) and, for 1.6 durable events, consumer progress and dead letters.
- Enable `WebUIServer` or `PrometheusReporter` when you need a UI or Prometheus scraping.

## Stats snapshot

```python
stats = pool.get_stats()
print(stats["queue_size"], stats["completed"], stats["failed"])
print(stats["metrics"]["p95_execution_time"])
```

| Field | Description |
| --- | --- |
| `queue_size` | Total tasks in the priority queue and the delayed queue |
| `total` / `pending` / `running` | Task counts by storage state |
| `completed` / `failed` / `cancelled` | Number of tasks in terminal states |
| `success_rate` | Success / (success + failure) |
| `node_id` | Identifier of the current node |
| `metrics` | Metrics summary; present only when `enable_metrics=True` |
| `reclaimer` | Reclamation statistics; Redis mode only |
| `prefetcher` | Prefetch statistics; present only when prefetch is enabled |

`TaskScheduler.get_stats()` adds `periodic` and `time_wheel` on top of the same fields.

## Lightweight monitoring snapshot (1.2)

`get_stats()` runs relatively heavy aggregate queries. If you only need numbers for probes, dashboards or log collectors, use `get_metrics()`, added in 1.2. It reads counters and aggregation results only and never loads task entities, so a single call is cheap and safe at high frequency.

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
# ... call unsubscribe() before exit to stop the pushes
```

| Field | Description |
| --- | --- |
| `pending` / `running` | Number of tasks currently pending and currently executing |
| `completed` / `failed` | Terminal counts within the current retention period; these are not historical totals |
| `worker_concurrency` / `active_workers` | Configured concurrency and the number of workers actually busy |
| `queue_depth_by_priority` | Queue depth per priority, with keys 0–3 |
| `retry_queue_size` | Tasks waiting to retry; a sustained rise indicates an unstable upstream |
| `oldest_pending_age_seconds` | Wait time of the oldest pending task, the most direct signal of queue degradation |
| `storage_backend` / `storage_healthy` | Backend type and the result of a lightweight health probe |
| `checkpoint_count` / `context_key_count` | Number of checkpoints and Blackboard keys (since 1.14 on Memory / SQLite / Redis backends); 0 when the feature is disabled |

- If any underlying query fails, the corresponding field degrades to `None` instead of raising; handle `None` explicitly when the snapshot feeds a probe.
- `on_metrics(handler, interval=60)` pushes snapshots to the callback at a fixed interval and returns an unsubscribe function; it connects directly to StatsD, logs or your own dashboard without a custom timer.
- The snapshot does not include duration percentiles or cost details; read those from `get_stats()["metrics"]`, `get_result()` or `get_cost_summary()`.

:::note

**Choosing among the three observation interfaces:** `get_stats()` is for manual investigation and a complete summary; `get_metrics()` is for high-frequency probes and periodic reporting; `get_health_status()` is for readiness and liveness probes. Do not poll `get_stats()` at high frequency from a probe.

:::

## Persistent event monitoring (1.6)

Once the event store is enabled, `get_metrics()` gains an `event_store` section; when it is disabled the section is `{"enabled": false}`:

```json
{
  "event_store": {
    "enabled": true,
    "latest_sequence": 42,
    "oldest_sequence": 1,
    "pruned_total": 0,
    "dead_letter_count": 0,
    "consumers": {"billing": 40, "audit": 42},
    "consumer_lag": {"billing": 2, "audit": 0},
    "delivery": {"delivered": 42, "retried": 3, "dead_lettered": 0}
  }
}
```

| Field | Description |
| --- | --- |
| `latest_sequence` / `oldest_sequence` | The largest sequence number assigned and the smallest one currently retained |
| `pruned_total` | Events pruned since this process started |
| `dead_letter_count` | Current total number of event dead letters |
| `consumers` | Consumer name → committed offset |
| `consumer_lag` | Consumer name → `latest_sequence - offset` |
| `delivery` | Cumulative counts of successful deliveries, retries and dead-lettered events |

- A sustained rise in `consumer_lag` means consumers cannot keep up or are head-of-line blocked; use `delivery.retried` to tell whether they are merely slow or the downstream keeps failing.
- When `dead_letter_count` grows, inspect `list_dead_letters()` and replay after fixing with `replay_dead_letter()`.
- When `pruned_total` rises quickly, check the retention and capacity configuration so that lagging consumers do not repeatedly hit expired cursors.

Persistent events also expose read-only HTTP and CLI views that reuse the same query interface:

| Entry | Description |
| --- | --- |
| `GET /api/events` | All events; supports cursors and type filters |
| `GET /api/events/{event_id}` | A single event |
| `GET /api/tasks/{id}/events` | Events of a single task |
| `GET /api/events/stream` | SSE incremental push |
| `neotask events` | Reads SQLite / Redis directly; supports `--task-id`, `--after`, `--event-type`, `--json` |

Returns `501` when the feature is disabled and `409` when the cursor has expired. For full semantics and configuration see [Reliable persistent events](./event-store.md).

## Event bus status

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

| Field | Description |
| --- | --- |
| `queue_size` | Events currently waiting; a sustained rise means consumers cannot keep up with producers |
| `max_queue_size` | Configured limit; `None` means unbounded |
| `processed_events` | Total events dispatched |
| `dropped_events` | Events dropped when a bounded queue was full |
| `slow_handler_calls` | Number of callbacks that exceeded the threshold |
| `slow_handler_threshold` | Slow-callback warning threshold in seconds |
| `is_running` | Whether the event consumer task is running |

:::warning

**Metrics depend on event ordering:** `metrics.throughput` and the completion counters are derived from lifecycle events. Because the event bus dispatches asynchronously, a slow subscriber delays the moment `task.completed` is observed, which makes short-window throughput and latency look lower than they are. When investigating, check `queue_size` and `slow_handler_calls` at the same time; do not mistake an event backlog for slow task execution.

:::

:::note

**Terminal cleanup affects counters:** expired terminal tasks are cleaned up every 60 seconds by default, so `completed` / `failed` / `cancelled` are the record counts in current storage, not historical totals. For cumulative figures use counters such as `metrics.total_completed`.

:::

## Task metrics

| Metric | Description |
| --- | --- |
| `total_submitted` | Total submissions |
| `total_completed` / `total_failed` / `total_cancelled` | Terminal counts |
| `total_retried` | Number of retries |
| `pending` / `running` | Instantaneous counts |
| `avg_execution_time`, `p50/p90/p95/p99_execution_time` | Execution duration, from the most recent 1,000 samples |
| `avg_queue_time`, `p95_queue_time` | Queueing duration |
| `throughput` | Throughput computed from completion events |
| `priority_counts` | Submissions per priority |
| `system` | CPU, memory, thread count and similar; requires `psutil` |

:::note

**Sampling window:** duration percentiles are computed over a sliding window (1,000 samples by default), not over all history. Once the window is full, older samples are discarded; long-tail metrics need an external monitoring system.

:::

## Per-task duration and cost (1.1)

Besides aggregate metrics, every task record stores queueing and execution duration plus any cost reported by the caller:

```python
result = pool.get_result(task_id)
print(result["queue_wait_ms"], result["duration_ms"])
print(result["estimated_cost"], result["cost_tracking"])
# cost_tracking: {"tokens_in": 120, "tokens_out": 48,
#                 "api_calls": 1, "estimated_cost": 0.0012, "currency": "USD"}

pool.get_cost_summary(task_ids)   # aggregate across tasks
```

- `queue_wait_ms` and `duration_ms` are computed automatically by NeoTask and are overwritten by each new attempt after a retry.
- Costs are accumulated by the executor through `report_cost()` or `pool.report_cost()`; tasks that never report cost produce no cost data.
- The `task.cost_reported` and `task.checkpointed` events can drive real-time dashboards, but events may be dropped by a bounded queue, so storage queries are the source of truth for totals.

## Health checks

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

| Check | What it verifies |
| --- | --- |
| storage | Storage is readable and writable |
| queue | Whether the queue is available and approaching its capacity limit |
| system | CPU, memory and disk usage; above 90% is reported as degraded; skipped when `psutil` is not installed |

- Results are cached for 5 seconds, so repeated calls in a short window do not re-run the checks.
- Each check times out after 5 seconds by default, so an unreachable dependency does not block the caller.
- If any check is `unhealthy` the overall status is `unhealthy`; if any check is `degraded` the overall status is `degraded`.

## Console reporting

```python
config = TaskPoolConfig(enable_reporter=True)
pool = TaskPool(executor=handle, config=config)
```

When enabled, a `get_stats()` summary is printed to the console every 60 seconds. It suits local observation, not production monitoring.

## Embedded console (optional, 1.4)

NeoTask never starts a web service on its own. When you need to inspect tasks visually, filter waiting tasks or perform cancel / retry / signal, install `neotask[ui]` and start `WebUIServer` manually:

```python
from neotask.web.server import WebUIServer

server = WebUIServer(
    scheduler,
    host="127.0.0.1",
    port=8080,
    token="console-secret",   # optional: protect write operations
    enable_metrics=True,      # optional: mount /metrics for Prometheus scraping
)
server.start()   # starts uvicorn in a background thread

# page        http://127.0.0.1:8080
# stats API   GET /api/stats
# task API    GET /api/tasks, /api/tasks/{id}
# event API   GET /api/events (event store required)
# call server.stop() on exit
```

- The console is aimed at single-node operations; it provides no multi-tenancy, orchestration views or historical audit storage.
- `TaskPool` / `TaskScheduler` do not mount it automatically; instantiate it yourself.
- It listens on localhost only by default. For remote access, put it behind an authenticated proxy and enable `token`.
- For the complete page capabilities, interfaces and write-operation security see [Web console](../reference/web-console.md).

## Prometheus

The library includes `PrometheusReporter`, which pushes metrics through a Pushgateway and does not expose a `/metrics` endpoint; alternatively, set `enable_metrics=True` on the `WebUIServer` above and let the embedded `MetricsExporter` expose a pull-based `/metrics`.

```python
from neotask import ReporterManager, PrometheusReporter

reporter = PrometheusReporter("http://pushgateway:9091", job_name="neotask")
manager = ReporterManager(interval=60)
manager.add_reporter(reporter)
manager.set_metrics_callback(pool.get_stats)
await manager.start()
```

:::warning

**Extra dependency:** `PrometheusReporter` uses `aiohttp`, which is not part of the NeoTask dependencies or extras and must be installed separately. Reported fields cover only submitted/completed/failed/success rate, pending/running, and average and P95 execution time.

:::

## Event-driven collection

Metrics are derived from lifecycle events: `task.created`, `task.started`, `task.completed`, `task.failed`, `task.cancelled` and `task.retry`. Metrics therefore cover only the events produced or consumed by the current process; cross-node aggregation requires shipping each node's data to the same monitoring system. When a bounded event queue drops events, event-based statistics lose the corresponding records as well.

The `task.checkpointed` and `task.cost_reported` events added in 1.1 are not part of the built-in throughput and duration statistics; use them for application-side collection of checkpoint versions and cost details.

## Notes and best practices

- Core metrics are in-process data and no HTTP endpoint starts by default; enable `WebUIServer` manually for a UI or `/metrics`, and note it targets single-node operations without multi-tenancy, orchestration views or historical audit storage.
- Metrics are derived from lifecycle events and cover only events produced or consumed by the current process; cross-node aggregation requires shipping each node's data to the same monitoring system, and dropped events in a bounded queue cause missing statistics.
- Duration percentiles come from a sliding window (1000 samples by default), not full history; combine with external monitoring for long-tail metrics.
- `get_health_status()` caches its result for 5 seconds; `get_metrics()` only reads counters and aggregate queries — use `get_stats()` or `get_task()` when you need task details.
- `PrometheusReporter` depends on `aiohttp`, which is not in NeoTask's dependencies or extras, so install it yourself; it pushes metrics via Pushgateway and exposes no `/metrics` endpoint.
- Put remote console access behind an authenticating proxy and enable `token`; `TaskPool` / `TaskScheduler` never mount `WebUIServer` automatically, so instantiate it yourself.
