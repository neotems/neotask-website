---
title: "Ports and error codes (2.0)"
description: "Method signatures of the four NeoTask 2.0 execution plane Protocol ports, built-in implementations, exception hierarchy, and stable inbound, outbound and registration error codes."
slug: /flow-ports-and-errors
sidebar_label: "Ports and error codes"
sidebar_position: 4
---

> Status: **2.0 in development (not released on PyPI)**
>
> This page reflects the port and error code definitions already landed in the `neotask.flow` subpackage (2.x branch). For protocol details, refer to Shared Contracts 0.4.0 and the 2.x design documents in the product repository.

## Port protocols {#ports}

All four ports are `typing.Protocol` + `@runtime_checkable`; implementations plug in by duck typing without inheriting a base class.

### TaskSource (inbound)

```python
@runtime_checkable
class TaskSource(Protocol):
    async def start(self) -> None: ...
    async def stop(self) -> None: ...
    async def receive(
        self, *, max_messages: int, block_seconds: float
    ) -> Sequence[SourceMessage]: ...
    async def ack(self, message: SourceMessage) -> None: ...
    async def retry(
        self, message: SourceMessage, *, delay_seconds: float = 0.0
    ) -> None: ...
    async def dead_letter(
        self, message: SourceMessage, *, error_code: str, detail: str = ""
    ) -> None: ...
    async def list_dead_letters(
        self, *, limit: int = 100, cursor: str | None = None
    ) -> Sequence[InboundDeadLetter]: ...
    async def replay_dead_letter(self, dead_letter_id: str) -> bool: ...
```

`receive` supports batching and a blocking duration; `ack` is only called after durable task acceptance; `retry` handles backoff redelivery when capacity or storage is temporarily unavailable; `dead_letter` / `list_dead_letters` / `replay_dead_letter` write, inspect and replay inbound dead letters.

### EventSink (outbound)

```python
@runtime_checkable
class EventSink(Protocol):
    async def start(self) -> None: ...
    async def stop(self) -> None: ...
    async def publish(
        self, events: Sequence[OutboundEvent], *, target_id: str
    ) -> PublishResult: ...
```

One `publish` call publishes a batch and returns `PublishResult(acked_event_ids, retryable, permanent)`, which `EventReporter` uses to advance Delivery State.

### EventSource (mergeable event source)

```python
@runtime_checkable
class EventSource(Protocol):
    async def list_after(
        self, after_sequence: int, limit: int
    ) -> Sequence[OutboundEvent]: ...
    async def latest_sequence(self) -> int: ...
```

Both the core EventStore adapter and the D5 sandbox event stream implement this port; `EventReporter` merges multiple sources in the reporter layer.

### InstanceRegistry (registration)

```python
@runtime_checkable
class InstanceRegistry(Protocol):
    async def start(self) -> None: ...
    async def stop(self) -> None: ...
    async def report(self, payload: RegistrationPayload) -> None: ...
```

### Built-in implementations

| Type | Exported names |
| --- | --- |
| In-memory test / local implementations | `InMemoryTaskSource`, `InMemoryEventSink`, `InMemoryEventSource`, `InMemoryInstanceRegistry` |
| No-op implementations | `NoopTaskSource`, `NoopEventSink`, `NoopEventSource`, `NoopInstanceRegistry` |
| NeoFlow Redis Streams adapter | `NeoFlowAdapter`, `NeoFlowTaskSource`, `NeoFlowEventSink`, `NeoFlowInstanceRegistry`, `RedisStreamTransport` |

`FlowIntegration.attach` validates that required port methods exist and fails immediately if any are missing, instead of exposing a mismatch at runtime. For configuration and lifecycle, see [Execution plane configuration](./configuration.md#lifecycle).

## Exception hierarchy {#error-codes}

```text
TaskSchedulerError
└── FlowError (carries code and detail)
    ├── InboundValidationError   inbound envelope / task validation failure
    ├── AdapterError             transport adapter unavailable or protocol error
    ├── DeliveryError            outbound delivery state machine / repository error
    └── RegistryError            registry error base class
        ├── RegistryRejectedError      control plane 4xx rejection: stop retrying and alert
        └── RegistryUnavailableError   registry channel temporarily unavailable: back off and retry without affecting local execution
```

## Inbound error codes

`InboundErrorCode` classifies inbound rejections and dead letters and is not written to `Task.error_info`:

| Error code | Meaning | Handling |
| --- | --- | --- |
| `SCHEMA_INVALID` | Invalid envelope or fields | Inbound dead letter and ACK to avoid poison-message loops |
| `UNSUPPORTED_VERSION` | Unsupported `schema_version` | Inbound dead letter and ACK |
| `CAPACITY_REJECTED` | Local capacity or queue full | Back off and retry; dead letter when exhausted |
| `INBOUND_RETRY_EXHAUSTED` | Inbound backoff retries exhausted | Inbound dead letter |
| `CONTROL_UNKNOWN_TASK` | Per-task control message arrived early and exceeded the retry window (5 attempts / 60 seconds by default) | Control dead letter and alert |
| `CONTROL_UNSUPPORTED` | Unsupported control message (such as `pause` / `resume` carrying `task_id`) | ACK then alert; no dead letter, no retry |
| `IDEMPOTENCY_CONFLICT` | Same key with different arguments | Reject and record for audit; no retry, no replay |

## Outbound target error codes

`TargetErrorCode` is written to Delivery State `last_error` and decides between backoff retry and dead letter:

| Error code | Class | Handling |
| --- | --- | --- |
| `TARGET_NETWORK_ERROR` | Retryable | Exponential backoff retry |
| `TARGET_TIMEOUT` | Retryable | Exponential backoff retry |
| `TARGET_RATE_LIMITED` | Retryable | Exponential backoff retry |
| `TARGET_SERVER_ERROR` | Retryable | Exponential backoff retry |
| `TARGET_AUTH_ERROR` | Permanent | Straight to `DEAD` with an alert |
| `TARGET_CLIENT_ERROR` | Permanent | Straight to `DEAD` with an alert |
| `TARGET_REDIRECT_REJECTED` | Permanent | Straight to `DEAD` with an alert |
| `TARGET_TLS_ERROR` | Permanent | Straight to `DEAD` with an alert |
| `DELIVERY_MAX_ATTEMPTS` | Permanent | Retries exhausted: write `DEAD` and alert |

Code-level sets: `RETRYABLE_TARGET_ERROR_CODES` contains the first four network errors; `PERMANENT_TARGET_ERROR_CODES` contains auth, client, redirect, TLS and exhaustion.

## Registration error codes

`RegistrationErrorCode` is used for registration and heartbeat reporting and is not written to `Task.error_info`:

| Error code | Exception type | Handling |
| --- | --- | --- |
| `REGISTRATION_PAYLOAD_INVALID` | `RegistryError` | Invalid registration payload; fix configuration and restart |
| `REGISTRATION_REJECTED` | `RegistryRejectedError` | Control plane 4xx rejection; stop retrying and alert |
| `REGISTRATION_UNAVAILABLE` | `RegistryUnavailableError` | Channel temporarily unavailable; back off and retry without affecting local execution |

## NeoFlow-side result codes (covered by integration)

In the Redis Streams adapter, control and dispatch write-backs also use these result values:

| Value | Scenario |
| --- | --- |
| `COMPLETED` | Cancel command executed |
| `NOT_APPLICABLE` | Target already terminal; cancel not applicable |
| `REJECTED` | Validation failure, generation mismatch or other rejection |
| `UNSUPPORTED_COMMAND` | Task-level `pause` / `resume` (D9 is instance-level only) |
| `CAPACITY_EXCEEDED` | Dispatch rejection after inbound capacity retries are exhausted |

## Exported names

`neotask.flow` exports: configuration (`FlowConfig`, `InboundConfig`, `OutboundConfig`, `RegistryConfig`), the integration entry (`FlowIntegration`), runtime components (`TaskConsumer`, `EventReporter`, `RegistryReporter`), ports and default implementations, models (`SourceMessage`, `OutboundEvent`, `PublishResult`, `DeliveryRecord`, `RegistrationPayload`, `InboundDeadLetter`), the state enum (`DeliveryState`) and all exceptions / error codes.

`neotask.flow.adapters` exports: `NeoFlowAdapter`, `NeoFlowAdapterConfig`, `NeoFlowTaskSource`, `NeoFlowEventSink`, `NeoFlowInstanceRegistry`, `RedisStreamTransport`.

## Notes and recommendations

- Ports are transport-agnostic: adding a transport (such as HTTPS webhook outbound, D3) means implementing the same Protocol without touching the core scheduler.
- Inbound error codes are not written to task `error_info`; task-level failures keep the 1.13 structured error model.
- Permanent failures go straight to `DEAD`; confirm target configuration or authentication problems before replaying from dead letters to avoid repeated futile requests.
- Registry unavailability should never block task execution; `RegistryUnavailableError` only affects scheduling visibility.
- 2.0 is not released yet; error codes and exception constructor signatures may still change before release.
