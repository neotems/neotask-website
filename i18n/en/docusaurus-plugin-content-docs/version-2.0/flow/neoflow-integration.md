---
title: "NeoFlow execution plane integration (2.0)"
description: "How the NeoTask {{v2.version}} execution plane cooperates with the NeoFlow control plane: four ports, Redis Streams and HTTPS Webhook adapters, topic mapping, inbound validation, outbound delivery, observability and end-to-end validation."
slug: /neoflow-integration
sidebar_label: "NeoFlow integration"
sidebar_position: 1
---

> Status: **{{v2.version}} pre-release (published on PyPI)**. End-to-end validation against real NeoFlow 0.3 control plane + Redis Streams + SQLite execution plane passed on 2026-12-21 / 12-22, covering task success, cancellation, lease renewal, checkpoint reporting, inventory reporting and task-level pause/resume. HTTPS Webhook adapters, multi-target outbound and observability are implemented and covered by unit/integration tests.
>
> The wire protocol follows HelpenX Shared Contracts `{{contracts.version}}` and NeoFlow `internal/protocol`. See the [2.0 upgrade guide](./upgrade-guide.md) for installation, security boundaries and rollback.

## Role and division of labor

NeoFlow is the upper DAG orchestration control plane responsible for workflow decomposition, dispatch, leases and state progression; NeoTask is the execution plane responsible for reliably queueing, executing, retrying, persisting and reclaiming individual tasks. 2.0 connects the execution plane to the control plane through transport-agnostic ports instead of embedding orchestration semantics in the core:

| Port | Direction | Purpose |
| --- | --- | --- |
| `TaskSource` | NeoFlow → NeoTask | Receive authorized dispatches and control commands, submit/pause/resume/cancel local tasks and write back acknowledgements |
| `EventSink` / `EventSource` | NeoTask → NeoFlow | Scan reliable event sources and report terminal/progress events at least once per Delivery State |
| `InstanceRegistry` | NeoTask → NeoFlow | Report instance capabilities, resources and heartbeats for scheduling placement |
| `ExecutionChannel` | NeoTask → NeoFlow | Actively report lease renewals, persisted checkpoints and active task inventory, and receive responses |

Port protocols, DTOs and error codes are in [Ports and error codes](./ports-and-errors.md); invariants, crash windows and retry classes are in [Delivery semantics and the three-port model](./delivery-semantics.md).

## Runtime components and data flow

`FlowIntegration` creates and orchestrate four runtime components from `FlowConfig`:

| Component | Ports | Responsibility |
| --- | --- | --- |
| `TaskConsumer` | `TaskSource` | Consume authorized dispatches and control commands, validate them, call `TaskPool` submit/pause/resume/cancel and write back acknowledgements |
| `EventReporter` | `EventSink` + `EventSource` | Read EventStore (and optional sandbox event source), forward events in batches per Delivery State and maintain retries, leases and dead letters |
| `RegistryReporter` | `InstanceRegistry` | Register on startup, send periodic heartbeats and send `draining` / `stopped` on shutdown |
| `ExecutionReporter` | `ExecutionChannel` | Renew at about 2/3 of lease validity, retry checkpoint reports, periodically report inventory and handle targeted responses |

```mermaid
flowchart LR
  subgraph CP["NeoFlow control plane"]
    S["Scheduling and leases"]
    C["Control commands"]
    I["Ack, result and heartbeat receiver"]
  end
  subgraph RS["Redis Streams / HTTPS Webhook"]
    A["out:execution.assign.*"]
    K["out:execution.control.*"]
    R["in:execution.assignment / control"]
    O["in:execution.result / progress"]
    G["in:runtime.register / heartbeat"]
    L["in:execution.lease.renewal / checkpoint / runtime.inventory"]
  end
  subgraph EP["NeoTask execution plane"]
    TC["TaskConsumer"]
    ER["EventReporter"]
    RR["RegistryReporter"]
    XR["ExecutionReporter"]
    P["TaskPool + SQLite/Redis + EventStore"]
  end
  S --> A --> TC
  C --> K --> TC
  TC --> R --> I
  TC --> P
  ER --> O --> I
  P --> ER
  RR --> G --> I
  P --> XR --> L --> I
```

`FlowIntegration` hooks into the task pool lifecycle via `TaskPool.add_pool_component()`: it must be attached before `pool.start()`, and when not attached there are no background loops or external connections. See [Execution plane configuration](./configuration.md) for all fields and constraints.

## Topic mapping {#topic-mapping}

NeoFlow Redis Stream keys are `{prefix}:{environment}:{topic}`. A single `NeoFlowAdapter` builds all four ports and shares one transport with reference-counted start/stop:

| Direction | Topic | Message type | Mapping |
| --- | --- | --- | --- |
| NeoFlow → NeoTask | `out:execution.assign.<worker_instance_id>` | `execution.assign` | Decode authorized dispatch, validate target / lease / accept deadline / capabilities / sandbox and map to `TaskPool.submit_async` |
| NeoTask → NeoFlow | `in:execution.assignment` | `execution.assignment.accepted` / `rejected` | Write ACCEPTED after submit succeeds; write REJECTED with the rejection code on validation or submit failure |
| NeoFlow → NeoTask | `out:execution.control.<worker_instance_id>` | `execution.cancel` / `pause` / `resume` | `cancel` validates the assignment generation then calls `cancel_async`; `pause` / `resume` validate the generation then call `pause_task_async` / `resume_task_async`, persisting `PAUSED` and resuming from checkpoint |
| NeoTask → NeoFlow | `in:execution.control` | `control.acknowledgement` / `control.result` | Write ACK and `COMPLETED` / `NOT_APPLICABLE` / `REJECTED` after control execution |
| NeoTask → NeoFlow | `in:execution.lease.renewal` | `execution.lease.renewal` | Start renewal at about 2/3 of lease validity; retries keep the same `renewal_id` with a new envelope `message_id` |
| NeoFlow → NeoTask | `out:execution.lease.renew.<worker_instance_id>` | `execution.lease.renew` | Renewal response (authorized lease or error payload), updating local lease expiry or marking it expired |
| NeoTask → NeoFlow | `in:execution.checkpoint` | `execution.checkpoint.persisted` | Report a persisted checkpoint version; `message_id` serves as `report_id` |
| NeoFlow → NeoTask | `out:execution.checkpoint.acknowledgement.<worker_instance_id>` | `execution.checkpoint.acknowledged` | Acknowledge the checkpoint report and advance the reported version |
| NeoTask → NeoFlow | `in:runtime.inventory` | `execution.inventory.reported` | Report the execution inventory immediately after startup and periodically (including `PENDING / RUNNING / WAITING / PAUSED` and recently terminal tasks) |
| NeoTask → NeoFlow | `in:execution.result` | `execution.succeeded` / `execution.failed` | Map `task.completed` / `task.failed` / `task.cancelled` events to execution results |
| NeoTask → NeoFlow | `in:execution.progress` | `execution.progress` | Map `task.progress` events to progress payloads (requires `__helpenx__.execution_id`) |
| NeoTask → NeoFlow | `in:runtime.register` | `runtime.register` | Startup registration carrying capabilities and runtime version |
| NeoTask → NeoFlow | `in:runtime.heartbeat` | `runtime.heartbeat` | Periodic heartbeat; one extra heartbeat is sent immediately after the first registration to shorten schedulable wait |

The outbound event envelope `message_id` has the form `{worker_instance_id}:{neotask_instance_id}:{event_id}`. `event_id` is only unique within one NeoTask store, while the NeoFlow Inbox deduplicates globally by `message_id`, so producer identity is required to prevent same-sequence events from different instances swallowing each other.

Only terminal and progress events map to NeoFlow topics; `task.created` and other events are treated as acknowledged at the transport layer and are not sent to external topics.

## Inbound semantics {#inbound}

- **Authorized dispatch validation**: target match, `ACTIVE` and unexpired lease, unexpired `accept_deadline_at`, capability matching `task_type`, and `task_input` not using reserved keys must all pass; sandbox policies fail closed for now.
- **Input and platform fields**: task input maps to task `data`; platform fields and generation go to `data.__helpenx__`, including `execution_id`, `assignment_id`, `assignment_generation`, `fencing_token`, `lease_id`, `workflow_id`, `workflow_run_id`, `node_id`, `timeout_ms` and more. Outbound event envelopes and result views return these fields unchanged.
- **Idempotency**: duplicate dispatches converge by `task_id` / `idempotency_key` and are repeatedly acknowledged ACCEPTED; same key with different parameters is rejected as `IDEMPOTENCY_CONFLICT`. Insufficient capacity backs off and retries, then rejects with `CAPACITY_EXCEEDED` and dead-letters.
- **Control commands**: validate the local generation with `assignment_id + fencing_token`; unknown tasks, generation mismatches and expired commands are rejected separately; commands on terminal tasks return `NOT_APPLICABLE`; repeated pause returns `COMPLETED`.
- **Task-level pause/resume**: `pause` / `resume` persist the task as `PAUSED`, ensure a resumable checkpoint exists and interrupt current execution; resume injects the latest checkpoint, returns the task to `PENDING` and requeues it with an internal high priority. Generic `control.pause` / `resume` without `task_id` keeps instance-level queue pause/resume semantics.
- **Generic envelope compatibility**: inbound also accepts the generic C1 envelope (`task.submit` / `control.cancel` / `control.pause` / `control.resume`; `pause` / `resume` with `task_id` use task-level semantics).

## Outbound and Delivery State {#outbound}

- Delivery State is stored per `(target_id, event_id)` with states `pending` / `inflight` / `acked` / `dead`. `EventReporter` claims due records with a relay lease (30 seconds by default); failures follow the target error code to decide exponential backoff (±20% jitter) or dead letter, and exhausted retries write `DELIVERY_MAX_ATTEMPTS`.
- Three backends live in `neotask.flow.storage`: `MemoryOutboundDeliveryRepository` (tests / single process), `SQLiteOutboundDeliveryRepository` (same database as tasks) and `RedisOutboundDeliveryRepository` (dedicated key families + atomic claim Lua). `FlowIntegration` selects automatically based on TaskPool storage.
- `FlowConfig.outbound` is the primary target; `extra_outbounds` adds more targets and each `target_id` must be unique. Each target has its own `EventReporter`, Delivery State and dead-letter space, so a single target failure does not affect other targets or local execution.
- Dead letters can be queried and replayed via `EventReporter.list_dead()` / `requeue_dead(event_id)`.
- See [Delivery semantics and the three-port model](./delivery-semantics.md#outbound) for the state machine, retry classes and crash windows.

## Transport adapters {#adapters}

### NeoFlow Redis Streams

`NeoFlowAdapter(NeoFlowAdapterConfig(...))` shares one Redis Streams transport with reference-counted start/stop, providing all four ports and `execution_channel`. See [Execution plane configuration](./configuration.md#neoflow-adapter) for fields.

### HTTPS Webhook and mixed transport

Ports are not bound to one transport; `NeoFlowAdapter`, Webhook or custom ports can be mixed:

```python
from neotask.flow.adapters import WebhookEventSink, WebhookInstanceRegistry

sink = WebhookEventSink(
    url="https://control.example.com/neotask/events",
    headers={"Authorization": "Bearer <token>"},
    ca_bundle="/etc/ssl/certs/control-ca.pem",
    allowed_hosts=("control.example.com",),
)
registry_transport = WebhookInstanceRegistry(
    url="https://control.example.com/neotask/registry",
    headers={"Authorization": "Bearer <token>"},
)
```

- **Secure defaults**: HTTPS only; strict `CERT_REQUIRED` and hostname validation; every resolved DNS address is validated and the connection is pinned to the validated address (SSRF / DNS rebinding protection); private, loopback, link-local, reserved and multicast addresses are rejected by default; 3xx redirects are not followed; credentials stay in headers and never enter events, registration payloads or logs.
- **Outbound batches**: `WebhookEventSink.publish` POSTs `{"schema_version": 1, "target_id": "...", "events": [envelope...]}` and maps HTTP status/errors to target error codes (2xx acknowledged; 408/429/5xx/network/timeout retryable; 401/403, other 4xx, 3xx, TLS permanent dead letter).
- **Registry reporting**: `WebhookInstanceRegistry.report` POSTs `RegistrationPayload.to_dict()`; 4xx (except 408/429) raises `RegistryRejectedError`, while 5xx/timeout/network/TLS raises `RegistryUnavailableError`.
- **Demo switches**: `allow_insecure_http` / `allow_private_networks` are for local examples and tests only; keep defaults in production.

Runnable examples: `examples/40_flow_mixed_transport.py` (four ports + Webhook + metrics) and `examples/41_flow_port_resilience.py` (single-port failure degradation).

## Configuration example {#config-example}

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
        capability_types=["noop"],          # align with the NeoFlow node taskType
        agent_id="neotask-agent-001",       # align with the workflow node agent
        prefix="neoflow",                   # NeoFlow Redis prefix
        environment="development",          # NeoFlow environment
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
            poll_interval=0.1,
            flush_interval_seconds=0.1,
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

`NeoFlowAdapter` shares one Redis Streams transport with reference-counted start/stop; when not attached there are no background loops or connections. See [Execution plane configuration](./configuration.md#config-models) for field defaults and validation rules.

## Observability {#observability}

- `await integration.collect_metrics()` returns a structured snapshot; `await integration.render_metrics()` renders Prometheus text (`neotask_flow_inbound_*` / `neotask_flow_outbound_*` / `neotask_flow_registry_*` / `neotask_flow_execution_*`, including inbound persist/ack and outbound publish latency histograms).
- Key metrics cover inbound receive/ack/retry/dead-letter/dedup and unacked counts, outbound per-target pending/inflight/acked/dead and event lag, registry heartbeat/resource snapshot age and failure classes, and execution coordination active/expired leases and pending renewals/checkpoint acknowledgements.
- Structured logs use `log_with_context` and carry `task_id` / `message_id` / `event_id` / `target_id` / `instance_id` / `assignment_id` / `execution_id`; credentials and host paths are not logged, outbound alerts are batched and dead-letter alerts are emitted once.

## End-to-end validation {#verification}

Local end-to-end validation requires starting NeoFlow first (Postgres + Redis 7+, pointing at the Shared Contracts `schemas` directory and the `neoflow` profile), then running inside the source repository:

```bash
# 1) Redis transport and Delivery State integration tests
NEOTASK_TEST_REDIS_URL="redis://127.0.0.1:6379/0" \
  PYTHONPATH=src pytest tests/integration/test_flow_redis_delivery.py -q

# 2) Real NeoFlow end-to-end (success/cancel/lease/checkpoint/inventory/pause-resume)
NEOFLOW_E2E_BASE_URL="http://127.0.0.1:8080" \
NEOFLOW_E2E_REDIS_URL="redis://127.0.0.1:6379/0" \
NEOFLOW_E2E_REDIS_PREFIX="neoflow" \
NEOFLOW_E2E_REDIS_ENVIRONMENT="development" \
  PYTHONPATH=src pytest tests/integration/test_flow_neoflow_e2e.py -q
```

Five real NeoFlow integration cases passed on 2026-12-22, covering:

- Registration → heartbeat → dispatch → authorized ACCEPTED → task execution → `execution.succeeded` → NeoFlow run `SUCCEEDED`; run cancellation → `execution.cancel` → local task cancel → ACK ACCEPTED + result COMPLETED.
- Checkpoint reports consumed and acknowledged by NeoFlow; periodic inventory reports consumed; lease renewal round-tripped with real NeoFlow and extended the lease.
- Task-level pause/resume: save checkpoint while running and wait for NeoFlow acknowledgement → pause moves the run to `PAUSED` and the local task to `paused` → resume continues from the checkpoint with `resumed_from=1`, and the run reaches `SUCCEEDED`.

## Not yet covered (follow-up phases) {#not-covered}

- Sandbox capability is still provided by a companion package; sandbox policies currently fail closed.
- `Content-Encoding: gzip` negotiation is off by default in {{v2.version}}.
- Interface details and defaults will keep being refined from RC feedback before the stable 2.0.0 release.

## Notes and recommendations

- {{v2.version}} is a pre-release; keep using the {{v1.version}} stable release in production. RC defaults and boundaries may change based on feedback.
- `TaskPool` must use SQLite or Redis storage for inbound; Memory raises `ValueError`. Outbound requires `EventStoreConfig.enabled=True` by default and fails fast without it, with no fallback.
- Handlers must be idempotent: control plane redispatch and original node recovery can both cause duplicate execution; fencing tokens and assignment generation only prevent stale results from overwriting newer state and do not roll back side effects.
- Thread / process executors only support cooperative cancellation; fencing is the final guard against stale results being persisted.
- See [HelpenX contract adapter](../start/helpenx-contract-adapter.md#version-compatibility) for 1.x / 2.x data compatibility boundaries, and `docs/neotask-execution-contract.md` section 12 in the source repository for the execution contract details.
