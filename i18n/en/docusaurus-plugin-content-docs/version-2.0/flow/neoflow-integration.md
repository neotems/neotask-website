---
title: "NeoFlow execution plane integration (2.0)"
description: "How the NeoTask 2.0 execution plane cooperates with the NeoFlow control plane: Redis Streams adapter, topic mapping, inbound validation, outbound delivery and end-to-end validation (in development)."
slug: /neoflow-integration
sidebar_label: "NeoFlow integration"
sidebar_position: 1
---

> Status: **2.0 in development (not released on PyPI)**
>
> The 2.x branch ships the C1–C5 core runtime components and the Redis Streams three-port adapter, validated end-to-end against a real NeoFlow 0.3 control plane + Redis Streams + SQLite execution plane on 2026-12-21 (successful completion and cancel control). Interfaces, fields and defaults may still change — **do not depend on this in production**.

## Scope and responsibilities

NeoFlow is the upper DAG orchestration control plane: workflow decomposition, scheduling and dispatch, leases and state progression. NeoTask is the execution plane: reliable queuing, execution, retries, persistence and reclamation of individual tasks. NeoTask 2.0 plugs the execution plane into the control plane through three transport-agnostic ports instead of moving orchestration semantics into the core:

| Port | Direction | Responsibility |
| --- | --- | --- |
| `TaskSource` | NeoFlow → NeoTask | Receive authorized assignments and control commands, submit/cancel local tasks and write back acknowledgements |
| `EventSink` / `EventSource` | NeoTask → NeoFlow | Scan the durable event source and report terminal and progress events at least once through Delivery State |
| `InstanceRegistry` | NeoTask → NeoFlow | Report instance capability, resources and heartbeats to support placement |

Port protocols, DTOs and error codes are documented in [Ports and error codes](./ports-and-errors.md); delivery invariants, crash windows and retry classes are covered in [Delivery semantics and the three-port model](./delivery-semantics.md).

## Runtime components and data flow

`FlowIntegration` builds and orchestrates three runtime components from `FlowConfig`:

| Component | Ports | Responsibility |
| --- | --- | --- |
| `TaskConsumer` | `TaskSource` | Consume authorized assignments and control commands, validate them, call `TaskPool.submit_async` / `cancel_async` and write back acknowledgements |
| `EventReporter` | `EventSink` + `EventSource` | Read EventStore (and optional sandbox event sources), forward events in batches with Delivery State, retries, leases and dead letters |
| `RegistryReporter` | `InstanceRegistry` | Register on startup, send periodic heartbeats, and report `draining` / `stopped` on shutdown |

```mermaid
flowchart LR
  subgraph CP["NeoFlow control plane"]
    S["Scheduling and leases"]
    C["Control commands"]
    I["Ack, result and heartbeat sink"]
  end
  subgraph RS["Redis Streams (shared transport)"]
    A["out:execution.assign.*"]
    K["out:execution.control.*"]
    R["in:execution.assignment / control"]
    O["in:execution.result / progress"]
    G["in:runtime.register / heartbeat"]
  end
  subgraph EP["NeoTask execution plane"]
    TC["TaskConsumer"]
    ER["EventReporter"]
    RR["RegistryReporter"]
    P["TaskPool + SQLite/Redis + EventStore"]
  end
  S --> A --> TC
  C --> K --> TC
  TC --> R --> I
  TC --> P
  ER --> O --> I
  P --> ER
  RR --> G --> I
```

`FlowIntegration` attaches to the task pool lifecycle through `TaskPool.add_pool_component()`: `attach` must happen before `pool.start()`. Without `attach` there are no background loops and no Redis connections. Full fields and constraints are in [Execution plane configuration](./configuration.md).

## Topic mapping {#topic-mapping}

NeoFlow Redis Stream keys are `{prefix}:{environment}:{topic}`. A single `NeoFlowAdapter` builds the three ports and shares one transport with reference-counted start/stop:

| Direction | Topic | Message type | Mapping |
| --- | --- | --- | --- |
| NeoFlow → NeoTask | `out:execution.assign.<worker_instance_id>` | `execution.assign` | Parse the authorized assignment, validate target / lease / accept deadline / capability / sandbox, then call `TaskPool.submit_async` |
| NeoTask → NeoFlow | `in:execution.assignment` | `execution.assignment.accepted` / `rejected` | Write ACCEPTED after a successful submit; write REJECTED with the rejection code when validation or submit fails |
| NeoFlow → NeoTask | `out:execution.control.<worker_instance_id>` | `execution.cancel` / `pause` / `resume` | `cancel` validates the assignment generation and calls `cancel_async`; task-level `pause` / `resume` returns `UNSUPPORTED_COMMAND` per D9 |
| NeoTask → NeoFlow | `in:execution.control` | `control.acknowledgement` / `control.result` | Write ACK and `COMPLETED` / `NOT_APPLICABLE` / `REJECTED` after handling cancellation |
| NeoTask → NeoFlow | `in:execution.result` | `execution.succeeded` / `execution.failed` | `task.completed` / `task.failed` / `task.cancelled` events map to execution results |
| NeoTask → NeoFlow | `in:execution.progress` | `execution.progress` | `task.progress` events map to progress payloads (requires `__helpenx__.execution_id`) |
| NeoTask → NeoFlow | `in:runtime.register` | `runtime.register` | Registration on startup with capability declarations (`capabilities`) and runtime version |
| NeoTask → NeoFlow | `in:runtime.heartbeat` | `runtime.heartbeat` | Periodic heartbeat; an extra heartbeat is sent right after the first registration to shorten schedulability wait |

Outbound event envelopes use `message_id` in the form `{worker_instance_id}:{neotask_instance_id}:{event_id}`. `event_id` is unique only inside a single NeoTask store, while the NeoFlow inbox deduplicates globally by `message_id`; producer identity is therefore mandatory so events with the same sequence from different instances do not shadow each other.

Only terminal and progress events map to NeoFlow topics; other events such as `task.created` are treated as acknowledged directly at the transport layer and never reach external topics.

## Inbound semantics

- **Authorized assignment validation**: target must match, lease must be `ACTIVE` and unexpired, `accept_deadline_at` must not have passed, capability must match `task_type`, and `task_input` must not use reserved keys; sandbox policies currently fail closed and reject.
- **Input and platform fields**: task input maps to task `data`; platform fields and generations are written to `data.__helpenx__`, including `execution_id`, `assignment_id`, `assignment_generation`, `fencing_token`, `lease_id`, `workflow_id`, `workflow_run_id`, `node_id`, `timeout_ms` and more. Outbound event envelopes and result views echo these fields unchanged.
- **Idempotent convergence**: duplicate dispatches converge on `task_id` / `idempotency_key` and re-acknowledge ACCEPTED; the same key with different arguments is rejected with `IDEMPOTENCY_CONFLICT`.
- **Capacity backoff**: insufficient capacity backs off and retries; once exhausted, the assignment is rejected with `CAPACITY_EXCEEDED` and sent to the dead letter queue.
- **Control commands**: validated against the local generation using `assignment_id + fencing_token`; unknown tasks, generation mismatches and expired commands are rejected separately; cancelling a task that is already terminal returns `NOT_APPLICABLE`. Instance-level pause/resume carries no `task_id`; task-level `pause` / `resume` is unsupported.
- **Generic envelope compatibility**: inbound also accepts the generic C1 envelope (`task.submit` / `control.cancel` / `control.pause` / `control.resume`).

## Outbound and Delivery State

- Delivery State is stored per `(target_id, event_id)` with states `pending` / `inflight` / `acked` / `dead`. `EventReporter` claims due records using a relay lease (30 seconds by default), backs off exponentially with ±20% jitter or dead-letters according to the target error code, and writes `DELIVERY_MAX_ATTEMPTS` when retries are exhausted.
- Three backends live in `neotask.flow.storage`: `MemoryOutboundDeliveryRepository` (tests / single process), `SQLiteOutboundDeliveryRepository` (same database as tasks) and `RedisOutboundDeliveryRepository` (dedicated key family with atomic claim Lua). `FlowIntegration` picks one based on the TaskPool storage type.
- Dead letters can be inspected and replayed through `EventReporter.list_dead()` / `EventReporter.requeue_dead(event_id)`.
- The state machine, retry classes and crash windows are detailed in [Delivery semantics and the three-port model](./delivery-semantics.md#outbound).

## Configuration example {#config-example}

This combination was validated on 2026-12-21 (production preset with SQLite + durable events + the NeoFlow Redis Streams adapter):

```python
from neotask import TaskPool, TaskPoolConfig
from neotask.flow import (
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
    ),
)
pool.start()
```

Field defaults and validation rules are in [Execution plane configuration](./configuration.md#config-models).

## End-to-end validation

Start NeoFlow first (Postgres + Redis 7+, pointing at the Shared Contracts `schemas` directory and the `neoflow` profile), then run the following from the 2.x branch repository:

```bash
# 1) Redis transport and Delivery State integration tests
NEOTASK_TEST_REDIS_URL="redis://127.0.0.1:6379/0" \
  PYTHONPATH=src pytest tests/integration/test_flow_redis_delivery.py -q

# 2) Real NeoFlow end-to-end (successful completion + cancel control)
NEOFLOW_E2E_BASE_URL="http://127.0.0.1:8080" \
NEOFLOW_E2E_REDIS_URL="redis://127.0.0.1:6379/0" \
NEOFLOW_E2E_REDIS_PREFIX="neoflow" \
NEOFLOW_E2E_REDIS_ENVIRONMENT="development" \
  PYTHONPATH=src pytest tests/integration/test_flow_neoflow_e2e.py -q
```

Coverage in the 2026-12-21 run: register → heartbeat → dispatch → authorize ACCEPTED → task execution → `execution.succeeded` → NeoFlow run `SUCCEEDED`; and run cancellation → `execution.cancel` → local task cancelled → ACK ACCEPTED + result COMPLETED. Two integration blockers were also fixed on the NeoFlow side during the run: heartbeat renewal of registration validity and results arriving before acknowledgements.

## Not covered yet (follow-up phases) {#not-covered}

- HTTPS webhook outbound adapter (D3: standard-library implementation, SSRF protection and certificate validation) and multi-target outbound.
- NeoTask-initiated ports: lease renewal, checkpoint reporting and inventory reporting.
- Per-port independent metrics, mixed-transport degradation matrix, chaos and performance acceptance (C6).
- Task-level pause/resume (explicitly out of scope per D9); sandbox capability is provided by an optional companion package, and sandbox policies currently fail closed.

## Notes and recommendations

- 2.0 is not on PyPI yet; do not depend on `neotask.flow` or the `neotask[flow]` extra in production before release.
- `TaskPool` must use SQLite or Redis storage for inbound; the memory backend raises `ValueError`. Outbound requires `EventStoreConfig.enabled=True` by default and fails fast without a fallback.
- Handlers must be idempotent: control-plane redispatch and recovery of the original node can both cause duplicate execution. Fencing tokens and assignment generation only reject stale results overwriting new state; they do not roll back side effects that already happened.
- Thread / process executors can only cancel cooperatively; fencing is the final guard against stale results being persisted.
- For protocol details, refer to `docs/neotask-v2.0-plan.md`, `docs/neotask-v2.0-c1-design.md`, `docs/neotask-v2.0-delivery-semantics-design.md` and `docs/neotask-v2.0-neoflow-integration.md` on the product repository's 2.x branch. For 1.x/2.x data compatibility boundaries, see [HelpenX contract adapter](../start/helpenx-contract-adapter.md#version-compatibility).
