---
title: "Web console"
description: "The embedded single-node console added in v1.4: how to start it, page capabilities, read-only interfaces, write-operation safety, and the event view."
slug: /web-console
sidebar_label: "Web console"
sidebar_position: 5
---

1.4 adds an optional embedded task operations console: it starts a lightweight FastAPI service on a separate thread so you can browse tasks, filter waiting tasks, view details and events in the browser, and cancel / retry / signal single or batched tasks. It targets single-node operations and is not a standalone orchestration backend.

```python
from neotask import TaskScheduler
from neotask.web.server import WebUIServer

scheduler = TaskScheduler(executor=handle)
scheduler.start()

server = WebUIServer(scheduler, host="127.0.0.1", port=8080, token="console-secret")
server.start()          # Starts on a background thread; returns once listening succeeds
# Open http://127.0.0.1:8080
server.stop()
```

`WebUIServer` also accepts a `TaskPool` directly. The UI extra is required:

```bash
pip install "neotask[ui]"
```

## Use cases

- Single-node manual triage: browse tasks, filter `waiting`, inspect detail and events.
- Manual intervention: cancel / retry / signal one or a batch of tasks.
- Dead-letter handling: filter event dead letters, batch replay and per-consumer purge.

## Parameters

| Parameter | Default | Notes |
| --- | --- | --- |
| `host` | `"127.0.0.1"` | Listen address; local access only by default |
| `port` | `8080` | Listen port |
| `auto_open` | `False` | Open the browser automatically after start |
| `token` | `None` | When set, write operations must carry `x-neotask-token` |
| `enable_metrics` | `False` | Mount the Prometheus metrics endpoint |
| `metrics_path` | `"/metrics"` | Metrics endpoint path, which must start with `/` |

## Page capabilities

| Area | Capability |
| --- | --- |
| Overview | Total task count, pending / running / waiting / success / failed / cancelled, success rate, queue and Worker status, storage health |
| Task list | Filter by status (including `waiting`), search by task ID / type / data, pagination, result count |
| Task detail | Data, result, error and failure reason, retry count, priority, group, parent / child tasks, checkpoint preview, cost and timestamps |
| Actions | cancel / retry / signal a single task; batch cancel / retry; action audit records |
| Event view | Event list, single-task events and incremental push once persistent events are enabled |
| Dead letters | Event dead-letter filtering, batch replay and per-consumer purge; task dead letters are read-only (v1.10) |
| Metrics | Optional `/metrics` for Prometheus scraping |

- Status filtering and search run server-side, and pagination parameters are capped (`limit` defaults to 50 with a maximum of 200) so the console never pulls all tasks at once.
- Read-only pages never trigger destructive actions; every write operation requires a second confirmation and records an audit result.
- Since v1.10 the task list/detail shows `step/total_steps` progress stages; `/deadletters` follows the same token and audit constraints.

## Interfaces

| Interface | Method | Notes |
| --- | --- | --- |
| `/` | GET | Console page |
| `/api/stats` | GET | Statistics, task counts and runtime metrics |
| `/api/tasks` | GET | Task list; supports `status`, `search`, `limit`, `offset` |
| `/api/tasks/{task_id}` | GET | Task detail, including subtasks and checkpoint preview |
| `/api/tasks/{task_id}/signal` | POST | Wake a `waiting` task; the body is `{"payload": ...}` |
| `/api/tasks/{task_id}/cancel` | POST | Cancel a `pending` / `running` / `waiting` task |
| `/api/tasks/{task_id}/retry` | POST | Retry a terminal task, optionally with `delay` |
| `/api/tasks/batch` | POST | Batch cancel / retry; at most 200 `task_ids` |
| `/api/events` and related | GET | See [reliable persistent events](../reliability/event-store.md) |
| `/api/events/stream` | GET | SSE incremental event push |
| `/deadletters` | GET | Dead-letter page; event letters can be replayed/purged, task letters are read-only |
| `/api/deadletters` | GET | Dead-letter list with `kind`, `consumer`, `event_type`, `reason` and pagination |
| `/api/deadletters/stats` | GET | Total counts and reason/event-type distributions |
| `/api/deadletters/replay` | POST | Batch replay event dead letters; task letters are rejected |
| `/api/deadletters/purge` | POST | Purge event dead letters by consumer; requires `confirm=true` |
| `/metrics` | GET | Optional Prometheus metrics |

## Write-operation safety

Write endpoints require:

- `Content-Type: application/json`, otherwise `415` is returned;
- same-origin requests: `Origin` must match the current Host, and cross-site `Sec-Fetch-Site` requests get `403`;
- when `token` is configured, the request must carry a matching `x-neotask-token` header, otherwise `401` is returned;
- a request body limit of 64 KiB.

The console listens on `127.0.0.1` only by default. For remote access, place it behind an authenticating reverse proxy and enable `token` at the same time; never expose the console directly to the public internet.

## Dead-letter view (v1.10)

See [dead-letter operations](./dead-letters.md) for filtering, replay, purge and the read-only task boundary. This page keeps only the `/deadletters` entry and its safety constraints.

## Relationship with the event view

- The event view reuses the persistent event query interface: without an event store the interface returns `501` and the page reports that it is not enabled; an expired cursor returns `409` and displays the earliest available sequence.
- The console itself does not create an event store and does not change EventBus semantics; see [reliable persistent events](../reliability/event-store.md) for how to enable it.

:::note

**Scope:** the console is for single-node diagnosis and manual intervention. It provides no multi-tenancy, orchestration view, permission system or audit storage; those capabilities belong to a platform layer above.

:::

## Notes and best practices

- Listens on `127.0.0.1` only by default; put it behind an authenticating proxy and enable `token` for remote access.
- Write endpoints require JSON `Content-Type` and same-origin checks; a missing `token` returns `401`.
- Pagination and batch sizes are capped (`limit` defaults to 50 with a maximum of 200; batch `task_ids` at most 200).
- The event view depends on persistent events and returns `501` when they are disabled.
- No multi-tenancy, permission system or historical audit storage is provided.
