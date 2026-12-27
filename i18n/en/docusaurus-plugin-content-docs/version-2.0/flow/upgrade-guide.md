---
title: "Upgrade from 1.x to 2.0 ({{v2.version}})"
description: "NeoTask {{v2.version}} upgrade guide: installation, optional execution plane integration, Webhook and multi-target outbound, task-level pause/resume, observability, verification and rollback to 1.x."
slug: /flow-upgrade-guide
sidebar_label: "2.0 upgrade guide"
sidebar_position: 5
---

> Applies to: upgrading from NeoTask v{{v2.basedOn}} and any 1.x release to v{{v2.version}} (optional execution plane integration).
>
> Note: the core baseline of {{v2.version}} is {{v2.basedOn}} and it does **not** include the 1.14 Blackboard backends / Session / Evals / read-only Analytics / SQLite group commit / checkpoint rollback. If you depend on those capabilities, stay on the 1.x stable release {{v1.version}} until 2.x syncs them.
>
> Status: **{{v2.version}} pre-release**, published on PyPI. `pip install neotask` still resolves to the 1.x stable line by default; install the RC explicitly with `neotask=={{v2.version}}` or `pip install --pre "neotask>=2,<3"`.
>
> Related docs: [NeoFlow execution plane integration](./neoflow-integration.md), [Execution plane configuration](./configuration.md), [Delivery semantics and the three-port model](./delivery-semantics.md), [Ports and error codes](./ports-and-errors.md), [HelpenX contract adapter](../start/helpenx-contract-adapter.md#version-compatibility).

## 1. Check before upgrading {#before-upgrade}

- **1.x users do not need to upgrade**: every v2.0 capability lives under the optional `neotask.flow` subpackage. Nothing is imported, no background loop is created, no storage table is added, and the public behavior and performance path of `TaskPool` / `TaskScheduler` / `TaskEngine` stay unchanged by default.
- **Upgrade only when NeoFlow drives the execution plane**: task inbound, event reporting, instance registration and active execution coordination are all explicitly enabled through `FlowIntegration.attach(...)`.
- **Only `TaskPool` / `TaskScheduler` are supported**: `TaskEngine` is outside the 2.0.0 integration scope (`FlowIntegration.attach` raises `TypeError`).
- **Inbound requires SQLite or Redis**: the Memory backend cannot accept external task inbound (`attach` fails fast).
- **Outbound requires durable events**: you must enable `EventStoreConfig(enabled=True)` (or `TaskPoolConfig.production(..., durable_events=True)`), otherwise `attach` fails immediately; do not claim reliable outbound without it.

## 2. Installation {#installation}

```bash
# The 1.x stable line is unchanged
pip install -U "neotask>={{v1.minor}},<2"

# Install the {{v2.version}} pre-release (must be explicit; plain pip install still resolves to 1.x)
pip install "neotask=={{v2.version}}"

# Or allow pre-releases and constrain to 2.x
pip install --pre "neotask>=2,<3"

# Install the execution plane integration (declares redis for the Redis Streams adapter)
pip install "neotask[flow]=={{v2.version}}"

# Or install all extras
pip install "neotask[full]=={{v2.version}}"
```

The Webhook adapters use only the Python standard library (`http.client` / `ssl` / `socket` / `asyncio`) and add no third-party HTTP dependency. `aiosqlite` and `croniter` remain the only mandatory dependencies; other extras are unchanged from v1.13.

## 3. Minimal upgrade path {#minimal-path}

1. Keep existing 1.x code and configuration unchanged, upgrade to `neotask {{v2.version}}`, and run your existing tests and examples to confirm there is no behavior change.
2. When NeoFlow integration is needed, call `FlowIntegration.attach` before `pool.start()`:

```python
from neotask import TaskPool, TaskPoolConfig
from neotask.flow import (
    ExecutionConfig,
    FlowConfig,
    FlowIntegration,
    InboundConfig,
    OutboundConfig,
    RegistryConfig,
)
from neotask.flow.adapters import NeoFlowAdapter, NeoFlowAdapterConfig

adapter = NeoFlowAdapter(
    NeoFlowAdapterConfig(
        redis_url="redis://127.0.0.1:6379/0",
        worker_instance_id="worker-instance-001",
        worker_id="worker-001",
        neotask_instance_id="neotask-001",
        capability_types=["noop"],
        agent_id="neotask-agent-001",
        agent_version="2.0.0",
        prefix="neoflow",
        environment="development",
    )
)

pool = TaskPool(
    executor=handler,
    config=TaskPoolConfig.production(
        "sqlite", sqlite_path="data/tasks.db", durable_events=True
    ),
)
FlowIntegration.attach(
    pool,
    FlowConfig(
        inbound=InboundConfig(source=adapter.task_source, block_seconds=0.1),
        outbound=OutboundConfig(
            sink=adapter.event_sink,
            poll_interval=0.5,
            flush_interval_seconds=1.0,
        ),
        registry=RegistryConfig(
            transport=adapter.instance_registry,
            heartbeat_interval_seconds=10.0,
            collect_resources=True,
        ),
        execution=ExecutionConfig(transport=adapter.execution_channel),
    ),
)
pool.start()
```

3. Omit ports you do not need from `FlowConfig`; no components or background tasks are created for omitted ports.

## 4. Mixed transport and multi-target outbound {#mixed-transport}

The four ports can use different transports independently: for example inbound over Redis Streams/MQ, outbound and instance registration over HTTPS Webhook, and execution coordination over NeoFlow Redis Streams or another channel.

### 4.1 HTTPS Webhook

```python
from neotask.flow.adapters import WebhookEventSink, WebhookInstanceRegistry

sink = WebhookEventSink(
    url="https://events.example.com/neotask/events",
    headers={"Authorization": "Bearer <token>"},
    ca_bundle="/etc/ssl/certs/company-ca.pem",
    allowed_hosts=("events.example.com",),
    timeout_seconds=10.0,
)
registry_transport = WebhookInstanceRegistry(
    url="https://events.example.com/neotask/registry",
    headers={"Authorization": "Bearer <token>"},
)
```

- **HTTPS only by default**, with strict certificate-chain and hostname validation (`ssl.CERT_REQUIRED` + `check_hostname`);
- **Private, loopback, link-local, reserved and multicast addresses are rejected by default**; after DNS resolution every address is validated and the connection is pinned to the validated address to prevent SSRF and DNS rebinding; `allowed_hosts` can restrict egress hosts;
- HTTP 3xx redirects are not followed automatically; credentials such as `Authorization` stay in request headers only, never in event batches or registration payloads, and are not logged;
- Error mapping follows contract §12.3: 2xx is acknowledged; 408/429/5xx/network/timeout are retryable; 401/403 map to `TARGET_AUTH_ERROR`; other 4xx to `TARGET_CLIENT_ERROR`; 3xx to `TARGET_REDIRECT_REJECTED`; certificate/hostname errors to `TARGET_TLS_ERROR`; the last three go straight to target dead letters;
- Instance registration 4xx (except 408/429) raises `RegistryRejectedError` and stops retrying; 5xx/timeout/network raise `RegistryUnavailableError`, which only alerts and retries without affecting local execution;
- `allow_insecure_http=True` / `allow_private_networks=True` are for local examples and tests only; keep the defaults in production.

### 4.2 Multi-target outbound

`FlowConfig.outbound` is the primary target; `extra_outbounds` adds more targets and every target must use a unique `target_id`:

```python
FlowConfig(
    outbound=OutboundConfig(sink=webhook_sink, target_id="webhook-primary"),
    extra_outbounds=(
        OutboundConfig(sink=mq_sink, target_id="mq-audit"),
    ),
)
```

Each target has its own `EventReporter`, Delivery State and dead-letter space; the same event is delivered independently per target, so a failure, retry or dead letter on one target does not block other targets or local execution. Dead letters can be queried and replayed per target through `EventReporter.list_dead()` / `requeue_dead(event_id)`.

## 5. Execution coordination and task-level pause/resume {#execution-coordination}

- **Lease renewal**: `ExecutionReporter` renews when about 2/3 of the local task lease lifetime has elapsed. Retries use a new envelope `message_id` while keeping the same `renewal_id`; a rejected or expired lease response updates the local state and logs a warning.
- **Checkpoint reporting**: after a new checkpoint version is saved, `execution.checkpoint.persisted` is reported and retried periodically until acknowledged.
- **Inventory reporting**: the active task inventory is reported immediately after startup and then periodically, covering `PENDING / RUNNING / WAITING / PAUSED` plus recently terminal tasks.
- **Task-level pause/resume**: when NeoFlow `execution.pause` / `resume` or generic `control.pause` / `resume` carries a `task_id`, the task enters the non-terminal `PAUSED` state (saving/reusing a checkpoint and interrupting current execution). Resuming injects the latest checkpoint, returns the task to `PENDING` and requeues it with an internal high priority. `PAUSED` tasks continue lease renewal and inventory reporting. Omitting `task_id` keeps the instance-level queue pause/resume semantics (affecting only local polling and admission, not in-flight tasks).

Local APIs are `TaskPool.pause_task()` / `resume_task()` (and their `_async` variants) and `TaskStatus.PAUSED`, emitting `task.paused` / `task.resumed` events.

## 6. Observability {#observability}

```python
metrics = await integration.collect_metrics()       # structured snapshot dict
prometheus_text = await integration.render_metrics()  # Prometheus text
```

- Inbound: receive/ack counters, dedup lookups, rejections and dead letters by reason, persist/ack latency histograms and unacked count;
- Outbound: pending/inflight/acked/dead per target, publish latency, target error codes and event cursor lag;
- Registry: heartbeat age, resource snapshot age, registration failure classes and capability change count;
- Execution coordination: active/expired leases, renewals due, unacknowledged checkpoints and active report counters;
- Structured logs use `log_with_context` and carry `task_id` / `message_id` / `event_id` / `target_id` / `instance_id` / `assignment_id` / `execution_id` as appropriate, without credentials or host paths; outbound alerts are batched and terminal/dead-letter alerts are emitted once to avoid retry storms.

## 7. Verification {#verification}

Run the full verification inside the NeoTask source repository:

```bash
# Full 1.x suite plus 2.0 unit/integration tests
PYTHONPATH=src pytest tests/ -q

# v2.0 only
PYTHONPATH=src pytest tests/unit/test_flow_*.py tests/integration/test_flow_*.py -q

# Mixed transport and degradation examples
PYTHONPATH=src python examples/40_flow_mixed_transport.py
PYTHONPATH=src python examples/41_flow_port_resilience.py
```

- Chaos recovery: crash before submit, crash after submit but before ACK, crash after publish but before ACK and the single-port failure degradation matrix live in `tests/integration/test_flow_resilience.py`;
- Performance: when 2.0 is not enabled, `neotask.flow` is not imported and no stream components are created; backlog draining and outbound batch draining live in `tests/integration/test_flow_performance.py`;
- Real NeoFlow integration (Postgres + Redis 7+) is described in [NeoFlow integration notes](./neoflow-integration.md#verification); it covers success/cancel, lease renewal, checkpoint/inventory reporting and task-level pause-resume (`tests/integration/test_flow_neoflow_e2e.py`, 5 cases).

## 8. Rollback to 1.x {#rollback}

- 2.0 does not modify 1.x core table structures; the new `flow_outbound_deliveries` / `flow_outbound_cursors` tables and Redis key families are ignored by 1.x and do not pollute task data;
- Remove `FlowIntegration.attach(...)` or downgrade the package and no flow background component starts;
- Data already delivered to external systems is not rolled back; before downgrading, confirm there are no in-flight assignments or wait for them to reach a terminal state;
- Tasks created by v2.0 may carry platform metadata in `data.__helpenx__`; 1.x preserves it as-is when reading the task;
- Before mixed deployment or rolling back from 2.x to 1.x, drain or migrate tasks in `PAUSED` state and active flow executions; 1.x will not take them over.

## 9. Known boundaries {#known-boundaries}

- DAG decomposition, task dispatch, placement policy and state progression belong to the NeoFlow control plane and are not built into NeoTask;
- The end-to-end model is at-least-once, not exactly-once; duplicates converge through `event_id` / `task_id` / state machine idempotency;
- SQLite supports only single-node execution and a single writer; shared multi-node execution requires Redis;
- The Redis Streams adapter requires Redis 7+; v1.13 Redis queues/locks/multiprocess can keep the existing Redis configuration;
- Sandbox policies currently fail closed; sandbox capability is provided by the optional companion package `neotask-sandbox`;
- Webhook `Content-Encoding: gzip` negotiation is off by default in {{v2.version}}.

## Notes and recommendations

- Production should still use the {{v1.version}} stable release today; {{v2.version}} is for validating execution plane integration and collecting feedback, so verify in staging first.
- If you only use basic task queue capabilities, there is no need to upgrade to 2.0; the public behavior and performance path of `TaskPool` / `TaskScheduler` stay unchanged.
- When using `neotask[flow]`, make sure inbound storage is SQLite / Redis and outbound has durable events enabled; do not depend on RC defaults that are not yet frozen.
- For more fields and semantics, see [Execution plane configuration](./configuration.md), [Delivery semantics and the three-port model](./delivery-semantics.md), [Ports and error codes](./ports-and-errors.md) and [NeoFlow execution plane integration](./neoflow-integration.md).
