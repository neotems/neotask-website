---
title: "Operations and diagnostics"
description: "Navigation for NeoTask local operations: cluster status, dead letters, storage maintenance and diagnostics."
slug: /operations
sidebar_label: "Operations and diagnostics"
sidebar_position: 6
---

This page is navigation only; each capability has its own page. Every entry targets the current node, not a cross-node control plane.

| Need | Page |
| --- | --- |
| Redis node heartbeats and process summaries | [cluster status](./cluster-status.md) |
| Inspect, replay or purge dead letters | [Dead letters](./dead-letters.md) |
| SQLite compact, backup/restore/migrate | [Storage maintenance](./storage-maintenance.md) |

## Diagnostics and multiprocess status

```bash
neotask diagnose --storage sqlite --sqlite-path data/tasks.db --output bundle.json
neotask worker status --state-file logs/neotask-state.json
```

- `diagnose` exports a redacted allowlist of configuration, metrics, health and recent failure summaries; business `data` is excluded and Redis URLs are automatically redacted. From code call `TaskPool.get_diagnostics()` / `get_diagnostics_async()`.
- `worker status` reads the aggregate metrics state file from `neotask worker`, suitable for single-host multiprocessing.
- `cluster status` shows heartbeats and summaries across process nodes; the three views are different.
- Since 1.9 the console's runtime state panel summarizes event store, lock reliability and queue distribution (including the `system` bucket and internal re-enqueue counts).

Independent pages: [cluster status](./cluster-status.md) · [Dead letters](./dead-letters.md) · [Storage maintenance](./storage-maintenance.md).

:::note

Cross-node views, distributed quotas and remote control planes are outside 1.x.

:::