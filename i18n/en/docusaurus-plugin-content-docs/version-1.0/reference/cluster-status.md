---
title: "cluster status"
description: "Read-only aggregation of Redis node heartbeats and process summaries; no writes."
slug: /cluster-status
sidebar_label: "cluster status"
sidebar_position: 7
---

`neotask cluster status` read-only aggregates Redis node heartbeats and process summaries for a global glance; it is not a cross-node control plane.

## Use cases

- Inspect node heartbeats and process summaries (`active / draining / stopped / reclaimed / stale / missing`) in multi-node Redis deployments.
- Wire `--json` + `--strict` into CI or alerting; the command exits non-zero when stale/stopped/missing nodes exist.
- Get a read-only global glance without performing any writes.

## Command

```bash
neotask cluster status --redis-url redis://127.0.0.1:6379/2
neotask cluster status --redis-url ... --full --json
neotask cluster status --redis-url ... --stale-after 30 --strict
```

| Flag | Description |
| --- | --- |
| `--redis-url` | Redis URL; falls back to `NEOTASK_REDIS_URL` |
| `--stale-after` | Mark heartbeats older than this as `stale` (default 30) |
| `--full` | Also read global task status counts |
| `--json` | JSON output |
| `--strict` | Return non-zero when stale/stopped/missing nodes exist |

## Output and states

- States: `active / draining / stopped / reclaimed / stale / missing`.
- Reuses `neotask:node:*` / `neotask:nodes`; adds no Redis key family.
- Reads global queue depth once and never sums it per node.
- `HeartbeatManager` writes the summary; older nodes without a summary show `-`.

## Boundaries

- Read-only: no node cleanup, replay or task cancellation.
- Redis only; SQLite/memory single-process deployments use `neotask worker status`.
- No cross-node task details or actions.

Related: [operations](./operations.md)

## Notes and best practices

- Read-only and Redis-only; use `neotask worker status` for SQLite/memory single-process runs.
- No cross-node task details or actions and no control plane.
- Global queue depth is read once and never summed per node.
- Use the relevant ops entry point for mutating operations; this command never changes state.