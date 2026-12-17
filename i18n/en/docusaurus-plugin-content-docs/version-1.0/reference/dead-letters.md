---
title: "Dead-letter operations"
description: "Event and task dead-letter UI/CLI views, replay and purge boundaries."
slug: /dead-letters
sidebar_label: "Dead-letter operations"
sidebar_position: 8
---

There are two kinds: event dead letters can be replayed; task dead letters are read-only, and replay requires a running pool.

## Use cases

- Diagnose consumers whose persistent-event delivery keeps failing; inspect reason distribution and batch replay.
- Purge unneeded event dead letters per consumer with confirmation.
- Inspect task dead letters (read-only) and decide to `retry()` or resubmit from a running pool.

## Event dead letters

The Web console `/deadletters` supports:

- filtering by consumer / event type / reason;
- reason distribution;
- batch replay;
- per-consumer purge with confirmation, token and audit.

APIs:

| Endpoint | Description |
| --- | --- |
| `GET /api/deadletters?kind=event` | List and filters |
| `GET /api/deadletters/stats?kind=event` | Totals and reason/event-type distributions |
| `POST /api/deadletters/replay` | Batch replay |
| `POST /api/deadletters/purge` | Per-consumer purge; requires `confirm=true` |

CLI:

```bash
neotask deadletters list --storage redis --redis-url ...
neotask deadletters replay --event-id EVT... --storage redis --redis-url ...
neotask deadletters purge --kind event --yes --storage redis --redis-url ...
```

## Task dead letters

- Redis only; read-only list/status/purge.
- Offline replay is not supported; use `retry()` or resubmit from a running pool.
- The Web page exposes no task replay button.

## Safety boundaries

- Purge deletes data; type/reason filters do not limit the purge scope.
- Write operations reuse same-origin checks, token and audit logging.
- Single-node view; no cross-node aggregation.

Related: [web console](./web-console.md) · [durable events](../reliability/event-store.md)

## Notes and best practices

- Event dead letters can be replayed; task dead letters are read-only and need `retry()` or resubmit from a running pool.
- Purge deletes data and type/reason filters do not limit scope; writes reuse same-origin checks, token and audit.
- Single-node view with no cross-node aggregation.
- Replay does not change the committed offset and may redeliver, so consumers must be idempotent by `event_id`.