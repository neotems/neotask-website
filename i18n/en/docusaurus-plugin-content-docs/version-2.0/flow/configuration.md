---
title: "Execution plane configuration (2.0)"
description: "Fields, defaults and validation rules for NeoTask {{v2.version}} execution plane integration: FlowConfig, InboundConfig, OutboundConfig, RegistryConfig, ExecutionConfig, WebhookConfig, NeoFlowAdapterConfig and lifecycle hooks."
slug: /flow-configuration
sidebar_label: "Execution configuration"
sidebar_position: 3
---

> Status: **{{v2.version}} pre-release (published on PyPI)**. Fields and defaults on this page match {{v2.version}}; interfaces may still change from RC feedback. See the [2.0 upgrade guide](./upgrade-guide.md) for upgrade and installation instructions.

## Installation and dependencies {#installation}

```bash
# Install the execution plane integration for {{v2.version}} (RC versions must be explicit)
pip install "neotask[flow]=={{v2.version}}"

# Or allow pre-releases and constrain to 2.x
pip install --pre "neotask[flow]>=2,<3"
```

| Item | Description |
| --- | --- |
| Extra | `neotask[flow]`, depending on `redis>=4.5.0,<8` |
| Combined extra | `full` includes `ui,redis,sqlite,monitor,color,metrics,flow` |
| Module entry | `neotask.flow` (adapters in `neotask.flow.adapters`); **not** exported from `neotask/__init__.py` |
| Webhook dependencies | Python standard library only (`http.client` / `ssl` / `socket` / `asyncio`); no new third-party dependency |
| Zero overhead | No background loops or external connections are started until `FlowIntegration.attach` is called |

## Enabling constraints and lifecycle {#lifecycle}

The entry point is `FlowIntegration.attach(pool_or_scheduler, FlowConfig(...))`:

| Constraint | Behavior |
| --- | --- |
| Supported targets | Only `TaskPool` or `TaskScheduler`; `TaskEngine` is unsupported (E3) |
| Call timing | Must attach before `pool.start()`; attaching while running or attaching twice raises `RuntimeError` |
| Empty config | `FlowConfig` with none of `inbound` / `outbound` / `registry` / `execution` / `extra_outbounds` enabled raises `ValueError` |
| Multi-target outbound | `target_id` values across `outbound` and `extra_outbounds` must be unique; duplicates raise `ValueError` |
| Inbound storage | SQLite / Redis only; `memory` raises `ValueError` |
| Outbound event store | Requires `EventStoreConfig.enabled=True` by default (E6 fail-fast, no fallback) |
| Registry backend | No storage backend restriction |
| Resource collection | When `collect_resources=True` and `psutil` is missing, resource fields are omitted without blocking registration |
| Port validation | attach verifies required methods: inbound needs `start/stop/receive/ack/retry/dead_letter/list_dead_letters/replay_dead_letter`, outbound sink needs `start/stop/publish`, registry needs `start/stop/report`, execution channel needs `start/stop/publish_lease_renewal/publish_checkpoint/publish_inventory/receive_responses/ack_response/dead_letter_response` |

Lifecycle hooks (E4): `TaskPool.add_pool_component(component)` provides three phases, `on_start`, `on_shutdown_begin` and `on_stop`; components start in registration order and stop in reverse. `FlowIntegration` mounts as a component:

1. `on_start`: start the physical ports, then build and start `TaskConsumer`, `EventReporter`, `RegistryReporter` and `ExecutionReporter`; any failure triggers rollback.
2. `on_shutdown_begin`: signal that shutdown is starting.
3. `on_stop`: stop components and ports in reverse start order.

The Delivery State repository is chosen automatically from the `TaskPool` storage type:

| TaskPool storage | Delivery repository |
| --- | --- |
| Memory | `MemoryOutboundDeliveryRepository` (tests / single process) |
| SQLite | `SQLiteOutboundDeliveryRepository` (same database as tasks) |
| Redis | `RedisOutboundDeliveryRepository` (dedicated key family with atomic claim Lua) |

## Configuration models {#config-models}

### FlowConfig

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `inbound` | `InboundConfig \| None` | `None` | Inbound tasks and control messages |
| `outbound` | `OutboundConfig \| None` | `None` | Primary outbound event target |
| `registry` | `RegistryConfig \| None` | `None` | Instance registration and heartbeats |
| `execution` | `ExecutionConfig \| None` | `None` | Active execution coordination ports (lease / checkpoint / inventory) |
| `extra_outbounds` | `tuple[OutboundConfig, ...]` | `()` | Additional outbound targets; share the event source but keep independent state, retries and dead letters |

At least one of `inbound` / `outbound` / `registry` / `execution` / `extra_outbounds` must be enabled; all unset raises `ValueError`. All `target_id` values in `outbound` and `extra_outbounds` must be unique.

### InboundConfig

| Field | Default | Description |
| --- | --- | --- |
| `source` | Required | `TaskSource` implementation |
| `batch_size` | `10` | Maximum messages fetched per `receive` |
| `block_seconds` | `1.0` | Blocking duration for fetching; the integration example lowers it to `0.1` to reduce latency |
| `control_retry_max_attempts` | `5` | Maximum backoff attempts for an early-arriving per-task control message (D4) |
| `control_retry_window_seconds` | `60.0` | Retry window for early-arriving control messages (D4) |

### OutboundConfig

| Field | Default | Description |
| --- | --- | --- |
| `sink` | Required | `EventSink` implementation |
| `target_id` | `"neoflow"` | Target identifier; part of the Delivery State unique key |
| `batch_max_events` | `50` | Maximum events per batch (D10) |
| `batch_max_bytes` | `1_048_576` | Maximum batch size, 1 MiB (D10) |
| `flush_interval_seconds` | `1.0` | Batch flush interval (D10) |
| `retry_base_delay` | `1.0` | Exponential backoff base delay (seconds) |
| `retry_max_delay` | `60.0` | Backoff cap (seconds) |
| `retry_max_attempts` | `10` | Maximum attempts; exhaustion writes `DELIVERY_MAX_ATTEMPTS` |
| `retry_jitter` | `0.2` | ±20% jitter |
| `relay_lease_ttl` | `30.0` | Multi-process relay lease TTL (D7) |
| `poll_interval` | `0.5` | Event source scan interval |
| `extra_sources` | `()` | Additional `EventSource`s (such as a sandbox event stream, D5) |

### RegistryConfig

| Field | Default | Description |
| --- | --- | --- |
| `transport` | Required | `InstanceRegistry` implementation |
| `instance_id` | `None` | Instance ID; generated by the implementation when omitted |
| `heartbeat_interval_seconds` | `10.0` | Heartbeat interval |
| `resources_ttl_seconds` | `30.0` | Registration and resource TTL |
| `task_capabilities` | `()` | Declared task capability list |
| `labels` | `{}` | Instance labels |
| `collect_resources` | `True` | Whether to collect the local resource profile |

### ExecutionConfig

| Field | Default | Description |
| --- | --- | --- |
| `transport` | Required | `ExecutionChannel` implementation (such as `NeoFlowExecutionChannel`) |
| `poll_interval_seconds` | `0.5` | Interval for scanning active tasks and handling responses |
| `response_batch_size` | `10` | Maximum response messages processed per call |
| `response_block_seconds` | `0.0` | Blocking duration for response fetching |
| `inventory_interval_seconds` | `30.0` | Periodic inventory reporting interval |
| `lease_retry_seconds` | `1.0` | Base retry interval for lease renewals |
| `checkpoint_retry_seconds` | `2.0` | Base retry interval for checkpoint reports |
| `max_scan_tasks` | `1000` | Maximum active tasks scanned per round |
| `max_inventory_entries` | `1000` | Maximum entries per inventory report |
| `terminal_inventory_window_seconds` | `300.0` | How long recently terminal tasks stay in the inventory |

### WebhookConfig

`WebhookEventSink` / `WebhookInstanceRegistry` accept keyword arguments directly or a `WebhookConfig` (passing both `url` and `config` raises `ValueError`):

| Field | Default | Description |
| --- | --- | --- |
| `url` | Required | Target HTTPS URL |
| `headers` | `{}` | Request headers (such as `Authorization`); never written to payloads or logs |
| `timeout_seconds` | `10.0` | Per-request timeout |
| `ca_bundle` | `None` | Custom CA certificate path |
| `allow_insecure_http` | `False` | Allow HTTP for local examples / tests only |
| `allow_private_networks` | `False` | Allow private-network addresses for local examples / tests only |
| `allowed_hosts` | `()` | Egress host allowlist; empty means no extra restriction |
| `max_response_bytes` | `65536` | Response body read limit |
| `schema_version` | `1` | Outbound envelope schema version |

## NeoFlow adapter configuration {#neoflow-adapter}

`NeoFlowAdapter(NeoFlowAdapterConfig(...))` builds all four ports (`task_source`, `event_sink`, `instance_registry`, `execution_channel`) from one shared Redis Streams transport with reference-counted start/stop.

| Field | Default | Description |
| --- | --- | --- |
| `redis_url` | Required | Redis connection URL; empty raises `ValueError` |
| `worker_instance_id` | Required | Worker instance identifier; empty raises `ValueError`; used in topics such as `out:execution.assign.<worker_instance_id>` |
| `capability_types` | Required | Executable task capability types (such as `["noop"]`); empty raises `ValueError` |
| `worker_id` | empty → `worker_instance_id` | Worker identifier |
| `neotask_instance_id` | empty → `worker_instance_id` | NeoTask instance identifier; used in outbound `message_id` |
| `agent_id` | `"neotask"` | Agent identifier; align with workflow node `agent` |
| `agent_version` | `"1.0.0"` | Agent version |
| `runtime_version` | empty → `neotask.__version__` | Reported runtime version |
| `contract_version` | `protocol.CONTRACT_VERSION` | Shared contract version (aligned with Shared Contracts {{contracts.version}}) |
| `prefix` | `"neoflow"` | NeoFlow Redis Stream prefix |
| `environment` | `"development"` | NeoFlow environment name |
| `consumer_group` | `None` | Inbound consumer group; generated by the adapter when omitted |
| `consumer_name` | `None` | Inbound consumer name; generated by the adapter when omitted |
| `max_stream_len` | `10000` | Stream max length trim threshold |
| `max_connections` | `16` | Redis pool connection limit |
| `claim_idle_ms` | `30000` | Threshold for claiming idle pending messages |
| `sandbox_support` | `None` | Sandbox capability declaration; sandbox policies currently fail closed |
| `metadata` | `{}` | Additional registration metadata |
| `registration_expires_seconds` | `None` | Registration expiry; decided by the control plane / protocol when omitted |
| `advertised_replay_safety` | `None` | Declared replay safety |

## Minimal integration example {#minimal-example}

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
        capability_types=["noop"],
        agent_id="neotask-agent-001",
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
        ),
        execution=ExecutionConfig(transport=adapter.execution_channel),
    ),
)

pool.start()  # attach must happen before start
```

Topic mapping, inbound validation and integration commands are in [NeoFlow execution plane integration](./neoflow-integration.md); multi-target outbound and mixed transport examples are in the [2.0 upgrade guide](./upgrade-guide.md#mixed-transport).

## Notes and recommendations

- {{v2.version}} is a pre-release: keep using the {{v1.version}} stable release in production and do not assume RC defaults are frozen.
- attach must happen before `pool.start()`; modifying `FlowConfig` after attach does not take effect.
- Inbound requires SQLite / Redis; Memory is only for local debugging without inbound and provides no crash recovery guarantee.
- Outbound requires durable events by default; `durable_events=True` adds significant write cost on SQLite, so evaluate it against throughput needs.
- When using `extra_outbounds`, make sure every `target_id` is unique; each target has its own Delivery State and dead-letter space.
- Keep Webhook secure defaults in production: HTTPS only, private networks rejected, 3xx not followed; `allow_insecure_http` / `allow_private_networks` are for local examples and tests only.
- See [Configuration](./../start/configuration.md) for other `TaskPoolConfig` / `SchedulerConfig` fields.
