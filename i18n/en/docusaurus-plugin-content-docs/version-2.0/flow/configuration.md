---
title: "Execution plane configuration (2.0)"
description: "Fields, defaults and validation rules for NeoTask 2.0 execution plane integration: FlowConfig, InboundConfig, OutboundConfig, RegistryConfig, NeoFlowAdapterConfig and lifecycle hooks."
slug: /flow-configuration
sidebar_label: "Execution configuration"
sidebar_position: 3
---

> Status: **2.0 in development (not released on PyPI)**
>
> The 2.x branch implements the configuration models and defaults on this page; the version number has not been bumped to 2.x and packages are not published. Fields and defaults may still change.

## Installation and dependencies {#installation}

On the 2.x branch, `pyproject.toml` defines an optional extra for execution plane integration:

```bash
# For 2.x branch sources/distributions (2.0 is not on PyPI yet)
pip install "neotask[flow]"
```

| Item | Description |
| --- | --- |
| Extra | `neotask[flow]`, depending on `redis>=4.5.0,<8` |
| Combined extra | `full` includes `ui,redis,sqlite,monitor,color,metrics,flow` |
| Module entry | `neotask.flow` (adapters in `neotask.flow.adapters`); **not** exported from `neotask/__init__.py` |
| Zero overhead | No background loops or Redis connections are started until `FlowIntegration.attach` is called |

## Enabling constraints and lifecycle {#lifecycle}

The entry point is `FlowIntegration.attach(pool_or_scheduler, FlowConfig(...))`:

| Constraint | Behavior |
| --- | --- |
| Supported targets | Only `TaskPool` or `TaskScheduler`; `TaskEngine` is unsupported (E3) |
| Call timing | Must attach before `pool.start()`; attaching while running or attaching twice raises `RuntimeError` |
| Empty config | `FlowConfig` with all of `inbound` / `outbound` / `registry` as `None` raises `ValueError` |
| Inbound storage | SQLite / Redis only; `memory` raises `ValueError` |
| Outbound event store | Requires `EventStoreConfig.enabled=True` by default (E6 fail-fast, no fallback) |
| Registry backend | No storage backend restriction |
| Resource collection | When `collect_resources=True` and `psutil` is missing, resource fields are omitted without blocking registration |
| Port validation | attach verifies required methods: inbound needs `start/stop/receive/ack/retry/dead_letter/list_dead_letters/replay_dead_letter`, outbound sink needs `start/stop/publish`, registry needs `start/stop/report` |

Lifecycle hooks (E4): `TaskPool.add_pool_component(component)` provides three phases, `on_start`, `on_shutdown_begin` and `on_stop`; components start in registration order and stop in reverse. `FlowIntegration` mounts as a component:

1. `on_start`: start the physical ports, then build and start `TaskConsumer`, `EventReporter` and `RegistryReporter`; any failure triggers rollback.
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
| `outbound` | `OutboundConfig \| None` | `None` | Outbound event reporting |
| `registry` | `RegistryConfig \| None` | `None` | Instance registration and heartbeats |

At least one must be enabled; all `None` raises `ValueError`.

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
| `resources_ttl_seconds` | `30.0` | Validity period for registration and resource data |
| `task_capabilities` | `()` | Declared task capability list |
| `labels` | `{}` | Instance labels |
| `collect_resources` | `True` | Whether to collect the local resource profile |

## NeoFlow adapter configuration {#neoflow-adapter}

`NeoFlowAdapter(NeoFlowAdapterConfig(...))` builds `task_source`, `event_sink` and `instance_registry` at once, sharing a single Redis Streams transport started and stopped by reference counting.

| Field | Default | Description |
| --- | --- | --- |
| `redis_url` | Required | Redis connection URL; empty raises `ValueError` |
| `worker_instance_id` | Required | Worker instance identifier; empty raises `ValueError`; used in topics such as `out:execution.assign.<worker_instance_id>` |
| `capability_types` | Required | Executable task capability types (for example `["noop"]`); empty raises `ValueError` |
| `worker_id` | empty → `worker_instance_id` | Worker identifier |
| `neotask_instance_id` | empty → `worker_instance_id` | NeoTask instance identifier; used in outbound `message_id` |
| `agent_id` | `"neotask"` | Agent identifier; align with the workflow node `agent` |
| `agent_version` | `"1.0.0"` | Agent version |
| `runtime_version` | empty → `neotask.__version__` | Reported runtime version |
| `contract_version` | `protocol.CONTRACT_VERSION` | Shared contract version (aligned with Shared Contracts 0.4.0) |
| `prefix` | `"neoflow"` | NeoFlow Redis Stream prefix |
| `environment` | `"development"` | NeoFlow environment name |
| `consumer_group` | `None` | Inbound consumer group; generated by the adapter when omitted |
| `consumer_name` | `None` | Inbound consumer name; generated by the adapter when omitted |
| `max_stream_len` | `10000` | Stream trimming threshold |
| `max_connections` | `16` | Redis connection pool limit |
| `claim_idle_ms` | `30000` | Idle threshold for claiming pending messages |
| `sandbox_support` | `None` | Sandbox capability declaration; sandbox policies currently fail closed |
| `metadata` | `{}` | Additional registration metadata |
| `registration_expires_seconds` | `None` | Registration expiry; determined by the control plane / protocol when omitted |
| `advertised_replay_safety` | `None` | Advertised replay safety declaration |

## Minimal integration example

```python
from neotask import TaskPool, TaskPoolConfig
from neotask.flow import FlowConfig, FlowIntegration, InboundConfig, OutboundConfig, RegistryConfig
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
    ),
)

pool.start()  # attach must happen before start
```

For topics, inbound validation and end-to-end commands, see [NeoFlow execution plane integration](./neoflow-integration.md).

## Notes and recommendations

- 2.0 is not on PyPI yet: do not add `neotask[flow]` to production dependencies, and do not assume current defaults are final.
- attach must happen before `pool.start()`; mutating `FlowConfig` after attach does not take effect again.
- Inbound requires SQLite / Redis; the Memory backend is only suitable for local debugging without inbound and gives no crash-recovery guarantee.
- Outbound requires durable events by default; `durable_events=True` adds noticeable write overhead on SQLite, so evaluate it against your throughput needs.
- Shared multi-node execution requires Redis (D8); under single-node SQLite, control-plane redispatch relies on `assignment_generation`.
- For other `TaskPoolConfig` / `SchedulerConfig` fields, see [Configuration](../start/configuration.md).
