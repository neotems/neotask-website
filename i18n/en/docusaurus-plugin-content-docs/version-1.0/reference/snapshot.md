---
title: "Display snapshot"
description: "Stable display fields of snapshot()/snapshot_async(), differences from get_metrics and use cases."
slug: /snapshot
sidebar_label: "Display snapshot"
sidebar_position: 7
---

`snapshot()` returns a stable display subset suitable for chat cards, CLIs or simple dashboards; use `get_metrics()` / Prometheus for detailed monitoring.

## Use cases

- Show a quick queue overview in chat cards, bot replies or CLI output with a small set of stable fields.
- Provide a lightweight single-node status summary for simple dashboards without pulling the full metric set.
- Keep a frozen display contract when you do not want display code to shift as monitoring fields expand.

## API

```python
snapshot = pool.snapshot()
snapshot = await pool.snapshot_async()
```

`TaskScheduler` exposes the same delegated methods.

## Fields

| Field | Description |
| --- | --- |
| `schema_version` | Currently `1` |
| `node_id` / `generated_at` / `storage` | Node, generation time and storage backend |
| `pending` / `running` / `waiting` / `failed` | Aggregate counts |
| `queue_by_priority` | Queue depth by priority |
| `workers.active` / `total` / `utilization` | Worker utilization |
| `retry_queue` | Tasks waiting to retry |
| `oldest_pending_age_seconds` | Age of the oldest pending task |
| `health.storage` | Storage health, `null` when unknown |

## Difference from `get_metrics()`

- `get_metrics()` is the monitoring superset and may keep growing; `snapshot()` is a frozen display contract.
- Both read aggregate counters only and never load task entities.
- `snapshot()` does not replace Prometheus and does not aggregate across nodes.

Related: [monitoring](../reliability/monitoring.md)

## Notes and best practices

- Use it for display, not monitoring; `get_metrics()` is the monitoring superset, `snapshot()` is a frozen display subset.
- Read-only and lightweight: neither loads task entities, so both suit chat cards, CLIs and dashboards.
- Single-node scope: `snapshot()` never aggregates across nodes; in Redis multi-node setups each node reports its own.
- Not a Prometheus replacement: use Prometheus or an external system for long-tail and percentile metrics.
