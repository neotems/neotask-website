---
title: "Delivery semantics and the three-port model (2.0)"
description: "NeoTask 2.0 execution plane invariants, inbound envelope and crash windows, control messages, outbound Delivery State machine, retry classes, deployment modes and confirmed decisions D1–D11."
slug: /flow-delivery-semantics
sidebar_label: "Delivery semantics"
sidebar_position: 2
---

> Status: **{{v2.version}} pre-release (published on PyPI)**
>
> This page describes the execution plane semantics implemented in {{v2.version}}: three ports plus the `ExecutionChannel` active port, Redis Streams and HTTPS Webhook adapters, multi-target outbound, task-level pause/resume, observability and chaos / performance validation. See the [2.0 upgrade guide](./upgrade-guide.md) for upgrade and installation.

The core questions behind execution plane integration are: **execute each task once, deliver events at least once, and never corrupt state through crashes or redispatch**. 2.0 decouples transport details from the core scheduler through three ports and constrains inbound, outbound and registration behavior with a set of invariants. For setup, see [NeoFlow execution plane integration](./neoflow-integration.md).

## The three-port model {#three-ports}

All ports are `@runtime_checkable` `Protocol`s and transport-agnostic. {{v2.version}} provides Redis Streams adapters (inbound / outbound / registry / execution coordination) and HTTPS Webhook adapters (outbound and registry); the four ports can mix transports.

| Port | Direction | Key methods | Notes |
| --- | --- | --- | --- |
| `TaskSource` | Inbound | `start` / `stop` / `receive` / `ack` / `retry` / `dead_letter` / `list_dead_letters` / `replay_dead_letter` | Receives task and control messages; provides dead-letter inspection and replay |
| `EventSink` | Outbound | `start` / `stop` / `publish(events, target_id)` | Publishes events in batches and returns `PublishResult` |
| `EventSource` | Outbound | `list_after(after_sequence, limit)` / `latest_sequence()` | Mergeable event source: the core EventStore or a sandbox event stream (D5) |
| `InstanceRegistry` | Registry | `start` / `stop` / `report(payload)` | Reports capability, resources, usage and heartbeats |
| `ExecutionChannel` | Active reporting | `publish_lease_renewal` / `publish_checkpoint` / `publish_inventory` / `receive_responses` / `ack_response` / `dead_letter_response` | Lease renewal, checkpoint and inventory reporting plus response acknowledgements |

Core DTOs:

| Type | Key fields |
| --- | --- |
| `SourceMessage` | `delivery_id`, `body`, `redelivered` |
| `OutboundEvent` | `event_id`, `sequence`, `event_type`, `task_id`, `data`, `timestamp`, `node_id`, `schema_version`, plus optional `execution_id` / `sandbox_id` / `workspace_id` / `assignment_id` / `assignment_generation` |
| `PublishResult` | `acked_event_ids`, `retryable`, `permanent` |
| `DeliveryRecord` | Delivery state, attempt count, next retry time, lease and last error |
| `RegistrationPayload` | Instance identity, capability, resources, usage and status |

## Invariants {#invariants}

| Invariant | Meaning |
| --- | --- |
| Persist first, then ACK | A message is acknowledged only after the task is durably accepted (task + enqueue [+ `task.created` event]); ACK does not mean completion, and execution holds no message lease |
| Unique terminal state | The state CAS happens before event writes; only one side of a duplicate or concurrent terminal transition succeeds, and the loser writes no event |
| Single event source | Outbound facts come from durable events (EventStore); the transport is only a forwarder |
| Independent delivery state | Per-target Delivery State is separate from the event source and consumer offsets; one target's dead letter does not affect other targets |
| Per-task ordering | Events of the same task carry a monotonic `sequence`; no global ordering across tasks |
| Three-layer separation | Capability (what can run), Resource (what is available) and Usage (what is consumed) are reported separately, never collapsed into one status |
| Port isolation | Inbound, outbound, registry and execution coordination do not block each other; a single port failing or degrading does not take down the others |
| Active coordination | Leases renew at about 2/3 of validity; checkpoints are reported after save and retried until acknowledged; inventory covers active and recently terminal tasks |

## Inbound semantics {#inbound}

### Envelope and message types

Generic C1 envelope fields: `message_id`, `message_type`, `schema_version=1`, `sent_at`, `trace_id`, `partition_key`, `idempotency_key`.

- Task submission: `task.submit`; control messages: `control.cancel`, `control.pause`, `control.resume`.
- `task_id` doubles as the partition key, preserving per-task ordering.
- `task.submit` JSON maps to `TaskPool.submit` arguments: `task_id`, `data` (JSON string), `priority` (0–3), `ttl`, `task_group` (maps to `group`), `task_type`, `batch_id`, `tags`, `metadata`, `max_retries` / `retry_delay`, `retry_backoff` / `retry_max_delay` (maps to `RetryPolicy`), `parent_task_id` / `parent_trigger`, `max_cost` / `max_tokens`, `executor_options`, `idempotency_key`.
- Read-only fields are ignored; `delay` is unsupported.

### Crash windows

| Crash point | Message behavior | Local state | Outcome |
| --- | --- | --- | --- |
| After validation, before submit | Redelivered | No task | Accepted again |
| During submit | Transaction rolls back or commits; uncommitted messages are redelivered | No task or a complete task | Atomic, never a partial task |
| After submit, before ACK | Redelivered | Task already exists | Deduplicated then ACKed, no duplicate task |
| During execution | Not redelivered (already ACKed) | `pending` / `running` / `waiting` | SQLite recovers `running` tasks from this dead process; Redis relies on the shared queue and heartbeats; Memory gives no guarantee |
| During terminal commit | Not redelivered | Atomic terminal state + events | Never "state changed but events missing" |
| After terminal state, before outbound | Not redelivered | Events in EventStore | The outbound forwarder backfills |

### Failure classes

| Failure | Handling | ACK? |
| --- | --- | --- |
| Invalid envelope / fields, unsupported version | Inbound dead letter | ACK (avoid poison-message loops) |
| Capacity rejection, storage temporarily unavailable | Backoff and retry; dead letter when exhausted | No ACK |
| Same key with different arguments | Idempotency conflict, audit recorded | ACK |
| Handler raises | Local retries or `failed` per existing policy | Already ACKed (inbound phase done) |
| Waiting for a human signal | Local `waiting`, slot released | Already ACKed |
| Local retry scheduled | Durable `pending` + delayed queue | Already ACKed |

Principle: business failure is a task-level event, not a message nack; message-level failure covers only cases where the message cannot be handed to the execution plane.

### Control messages

- `control.cancel`: applies only to `pending` / `running` / `waiting`, with the same semantics as `pool.cancel()`; redelivery for a terminal task returns success and aligns state without side effects.
- `control.pause` / `control.resume`: when carrying `task_id`, use task-level semantics: persist the task as `PAUSED`, ensure a resumable checkpoint exists and interrupt current execution; resume injects the latest checkpoint, returns the task to `PENDING` and requeues it with an internal high priority. Without `task_id` they keep instance-level queue pause/resume semantics, affecting only local polling and admission without cancelling in-flight tasks. Task-level control validates the generation with `assignment_id + fencing_token`.
- Idempotency key is `message_id`; duplicate deliveries do not re-execute.
- Per-task control messages arriving early (task not yet present): bounded backoff retries (5 attempts within a 60-second window by default), then control dead letter with an alert (`CONTROL_UNKNOWN_TASK`); no tombstone is pre-written.
- Unsupported control messages are ACKed then alerted (`CONTROL_UNSUPPORTED`); they are neither retried nor dead-lettered.

```mermaid
stateDiagram-v2
  state "Receive message" as Received
  state "Validate envelope and version" as Validating
  state "Inbound dead letter" as Dead
  state "Backoff retry" as Retrying
  state "Persist (task + enqueue + events)" as Persisted
  state "Acknowledged (ACK)" as Acked
  state "Execute and terminal CAS" as Running
  state "EventReporter outbound" as Reporting
  [*] --> Received
  Received --> Validating
  Validating --> Dead: SCHEMA_INVALID / UNSUPPORTED_VERSION
  Validating --> Retrying: CAPACITY_REJECTED / storage unavailable
  Retrying --> Received: redeliver after backoff
  Retrying --> Dead: INBOUND_RETRY_EXHAUSTED
  Validating --> Persisted
  Persisted --> Acked
  Acked --> Running
  Running --> Reporting
```

### Backpressure and dead letters

- Inbound concurrency and prefetch are bounded; when limits are reached, consumption pauses or prefetch is reduced instead of consuming unbounded memory.
- Dead-letter terminal codes: `SCHEMA_INVALID`, `UNSUPPORTED_VERSION`, `CAPACITY_REJECTED`, `INBOUND_RETRY_EXHAUSTED`, `CONTROL_UNKNOWN_TASK`.
- `IDEMPOTENCY_CONFLICT` is only recorded for audit and never replayed; `CONTROL_UNSUPPORTED` is ACKed and alerted without dead-lettering.
- Dead letters can be inspected and replayed; replay must go through full validation and deduplication again.

## Outbound and Delivery State {#outbound}

### Outbox / event source separated from the publisher

Durable events (EventStore) are the outbound source of truth: state changes and events are written in the same transaction. `EventReporter` is the forwarder that scans the event source, writes Delivery State first, then calls `EventSink.publish`.

- The source is durable, so the forwarder may lag but must never lose the source.
- Terminal events must not be silently dropped because a queue is full.
- `EventReporter` reads `EventStore` and `EventSource` (D5: the durable event stream of the optional sandbox companion); multiple sources are merged in the reporter layer while the core EventStore stays task-only.

### Delivery State

| Field | Description |
| --- | --- |
| `target_id` | Target (control plane instance, webhook, MQ topic) |
| `event_id` | EventStore event ID; unique together with target |
| `task_id` / `sequence` | Association and ordering |
| `state` | `PENDING` / `INFLIGHT` / `ACKED` / `DEAD` |
| `attempt` | Attempts so far |
| `next_retry_at` | Next retry time |
| `lease_owner` / `lease_expires_at` | Multi-process relay lease |
| `last_error` | Most recent structured failure |
| `created_at` / `updated_at` / `acked_at` | Lifecycle timestamps |

State machine:

```text
PENDING → INFLIGHT → ACKED
   ↑          │
   │          ├─ retryable error → PENDING (backoff)
   │          └─ permanent error / max attempts → DEAD
   └─ lease expired / relay crash
```

- Claiming writes `INFLIGHT` plus a lease; after lease expiry another relay may take over (D7: default `lease_ttl=30s`).
- `ACKED` is written only after target acknowledgement; a failed acknowledgement must not mark the event early.
- `DEAD` records can be inspected and manually replayed; replay moves them back to `PENDING` keeping the original `event_id`.
- Receivers deduplicate by `event_id` and advance state by `task_id` + state machine; duplicate or out-of-order events must not regress state, and a sequence regression is dropped with an alert.

### Batching, retries and error classes

Defaults (D10, configurable per target): batch `batch_max_events=50`, `batch_max_bytes=1 MiB`, `flush_interval=1.0s` (sent when either the batch limit or the interval is reached; terminal events may flush immediately); compression is off by default in 2.0.0 with `Content-Encoding: gzip` negotiation reserved. Retries: `base_delay=1.0s`, exponential ×2, `max_delay=60s`, `max_attempts=10`, ±20% jitter.

| Class | Error codes | Handling |
| --- | --- | --- |
| Retryable | `TARGET_NETWORK_ERROR`, `TARGET_TIMEOUT`, `TARGET_RATE_LIMITED`, `TARGET_SERVER_ERROR` | Exponential backoff; `DEAD` with `DELIVERY_MAX_ATTEMPTS` once exhausted |
| Permanent | `TARGET_AUTH_ERROR`, `TARGET_CLIENT_ERROR`, `TARGET_REDIRECT_REJECTED`, `TARGET_TLS_ERROR`, `DELIVERY_MAX_ATTEMPTS` | Go straight to `DEAD` with an alert |

### Event scope

| Level | Events |
| --- | --- |
| Must deliver | `task.created`, `started`, `completed`, `failed`, `cancelled`, `retry`, `status_changed`, `waiting`, `signal_received`, `signal_reverted`, `deleted`, `reclaimed` |
| Best effort | `checkpointed`, `cost_reported` (cost already travels with terminal events) |
| Throttleable / disableable | `progress` (not part of reliable reporting) |

### Confirmed decisions (D1–D11)

| ID | Decision |
| --- | --- |
| D1 | Persist before ACK; ACK does not mean completion, and execution holds no message lease |
| D2 | The first inbound adapter is Redis Stream (consumer group + PEL + XACK); ports stay transport-agnostic |
| D3 | Outbound adapters include HTTPS webhook (TLS validation, SSRF prevention, no credentials in payload) and Redis Streams, and can be mixed |
| D4 | Early-arriving control messages: bounded backoff (5 attempts / 60 seconds by default) + control dead letter (`CONTROL_UNKNOWN_TASK`); no tombstone |
| D5 | Sandbox events use option A: the companion's durable event stream is merged into `EventReporter` via `EventSource`; the core EventStore stays task-only |
| D6 | `task.reclaimed` joins the EventStore durable lifecycle set (same transaction as state, additive only; 1.x behavior unchanged when EventStore is off) |
| D7 | Multi-process relaying shards by `target_id`, reusing Redis lock primitives + fence, 30-second lease by default; SQLite has a single writer and single forwarder |
| D8 | Shared multi-node execution requires shared Redis; SQLite is single-node only; Memory is in-process / test only |
| D9 | `pause` / `resume` support both instance-level and task-level: with `task_id` the task enters the non-terminal `PAUSED` state; without it the command is instance-level queue pause/resume |
| D10 | Batching, compression and retry defaults as listed above |
| D11 | `data.__helpenx__.assignment_id` (1–255 chars) and `assignment_generation` (int ≥ 1) appear in pairs; outbound envelopes and result views echo them, the control plane rejects stale generations, and locally `task_id` remains unique |

### Security boundaries

- HTTPS outbound validates certificates and hostnames and is subject to host egress policy with SSRF prevention.
- Credentials are minimized per target and never enter event payloads; container IDs, mount paths and host credentials are never transmitted.
- The control plane should authenticate and replay-protect reports; the `event_id` deduplication window must cover the maximum retry period.

## Registration: capability, resource and heartbeat {#registration}

`RegistryReporter` reports registration and heartbeats through `InstanceRegistry`:

- **Capability**: executable `task_type`s and scheduling capability declarations (for example, the capability list this instance supports).
- **Resource**: allocatable resource profile (CPU / memory, etc.). Collected when `collect_resources=True`; if `psutil` is missing, resource fields are omitted without blocking registration.
- **Usage**: occupied / committed usage, reported separately from Resource.
- **Heartbeat**: registration on startup + periodic heartbeats; `draining` / `stopped` on shutdown. Registration carries a TTL (`RegistryConfig.resources_ttl_seconds`, 30 seconds by default); heartbeats renew registration validity so the control plane does not misjudge liveness.

## Active execution coordination port {#execution}

`ExecutionReporter` reports actively through `ExecutionChannel` (NeoFlow Redis Streams provides `NeoFlowExecutionChannel`; `ExecutionConfig` controls intervals and batch sizes):

| Report | Trigger and retry | Notes |
| --- | --- | --- |
| Lease renewal | Sent at about 2/3 of the local task lease validity; retries keep the same `renewal_id` with a new envelope `message_id` | A rejected response or expired lease updates local state and alerts; `PAUSED` tasks continue renewing |
| Checkpoint report | After a new checkpoint version is saved, report `execution.checkpoint.persisted` and retry periodically until acknowledged | `message_id` serves as `report_id`; acknowledgement advances the reported version |
| Inventory report | Sent immediately after startup, then periodically per `inventory_interval_seconds` | Covers `PENDING / RUNNING / WAITING / PAUSED` plus recently terminal tasks |

`ExecutionReporter` starts and stops with `TaskConsumer` / `EventReporter` / `RegistryReporter` within the component lifecycle; response handling failures are recorded or dead-lettered per channel contract without affecting local task execution. See [Execution plane configuration](./configuration.md#config-models) for fields and defaults.

## Multi-target outbound and mixed transport {#mixed-transport}

- `FlowConfig.outbound` is the primary target; `extra_outbounds` adds more targets and every `target_id` must be unique. Each target has its own `EventReporter`, Delivery State and dead-letter space, so a single target failure does not affect other targets or local execution.
- Ports are not bound to one transport: inbound can use Redis Streams, outbound and registry can use HTTPS Webhook, and execution coordination can use NeoFlow Redis Streams or another `ExecutionChannel`.
- HTTPS Webhook allows HTTPS only by default, validates the certificate chain and hostname, rejects private/loopback/link-local/reserved/multicast addresses, pins the connection to the validated address after DNS resolution, does not follow 3xx redirects and keeps credentials in request headers only. See [NeoFlow execution plane integration](./neoflow-integration.md#adapters).

## Deployment modes {#deployment}

D8 defines deployment boundaries for each storage backend:

| Mode | Storage | Inbound dedup | Cross-node duplicate execution | Node death |
| --- | --- | --- | --- | --- |
| Shared storage | Redis | Shared unique keys | Shared lock + fence | Task stays in the shared queue; the control plane redispatches |
| Local storage | SQLite | Local unique keys | Single-node operation; redispatch relies on assignment generation | Control plane redispatches after heartbeat expiry |
| In-process | Memory | In-process only | No guarantee | Tests / single process only |

## Notes and recommendations

- {{v2.version}} is a pre-release: keep using the {{v1.version}} stable release in production; RC defaults and boundaries may change based on feedback.
- Handlers must be idempotent: redispatch and recovery of the original node can both cause duplicate execution; fence and assignment generation only reject stale results, never roll back side effects.
- Outbound is at least once: receivers deduplicate by `event_id` and advance state by `task_id` + monotonic `sequence`; do not rely on arrival order.
- Control commands validate `assignment_id + fencing_token`; task-level pause/resume persists `PAUSED` for a single task, while instance-level pause/resume without `task_id` affects only local polling and admission.
- For detailed fields, defaults and error codes, see [Execution plane configuration](./configuration.md) and [Ports and error codes](./ports-and-errors.md); see the [2.0 upgrade guide](./upgrade-guide.md) for security and rollback.
