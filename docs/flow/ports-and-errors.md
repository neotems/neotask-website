---
title: "端口协议与错误码（2.0）"
description: "NeoTask 2.0 执行面四个 Protocol 端口的方法签名、内置实现、异常层级，以及入站、出站与注册的稳定错误码。"
slug: /flow-ports-and-errors
sidebar_label: "端口与错误码"
sidebar_position: 4
---

> 状态：**2.0 开发中（未发布 PyPI）**
>
> 本页对应 `neotask.flow` 子包已落地的端口与错误码定义（2.x 分支）。协议细节以 Shared Contracts 0.4.0 与产品仓库 2.x 分支设计文档为准。

## 端口协议 {#ports}

四个端口均为 `typing.Protocol` + `@runtime_checkable`，实现方按鸭子类型接入即可，不需要继承基类。

### TaskSource（入站）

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

`receive` 支持批量与阻塞时长；`ack` 仅在任务持久化接收后调用；`retry` 用于容量或存储暂时不可用时的退避重投；`dead_letter` / `list_dead_letters` / `replay_dead_letter` 提供入站死信的写入、查询与重放。

### EventSink（出站）

```python
@runtime_checkable
class EventSink(Protocol):
    async def start(self) -> None: ...
    async def stop(self) -> None: ...
    async def publish(
        self, events: Sequence[OutboundEvent], *, target_id: str
    ) -> PublishResult: ...
```

一次 `publish` 发布一批事件，返回 `PublishResult(acked_event_ids, retryable, permanent)`，由 `EventReporter` 据此推进 Delivery State。

### EventSource（可合并的事件源）

```python
@runtime_checkable
class EventSource(Protocol):
    async def list_after(
        self, after_sequence: int, limit: int
    ) -> Sequence[OutboundEvent]: ...
    async def latest_sequence(self) -> int: ...
```

核心 EventStore 适配器与 D5 沙箱独立事件流都实现该端口；`EventReporter` 在报告层合并多来源。

### InstanceRegistry（注册）

```python
@runtime_checkable
class InstanceRegistry(Protocol):
    async def start(self) -> None: ...
    async def stop(self) -> None: ...
    async def report(self, payload: RegistrationPayload) -> None: ...
```

### 内置实现

| 类型 | 导出名 |
| --- | --- |
| 测试 / 本地内存实现 | `InMemoryTaskSource`、`InMemoryEventSink`、`InMemoryEventSource`、`InMemoryInstanceRegistry` |
| 空实现 | `NoopTaskSource`、`NoopEventSink`、`NoopEventSource`、`NoopInstanceRegistry` |
| NeoFlow Redis Streams 适配器 | `NeoFlowAdapter`、`NeoFlowTaskSource`、`NeoFlowEventSink`、`NeoFlowInstanceRegistry`、`RedisStreamTransport` |

`FlowIntegration.attach` 会校验端口方法是否齐备，缺失时直接报错，避免运行期才暴露接口不匹配。配置与生命周期见 [执行面配置参考](./configuration.md#lifecycle)。

## 异常层级 {#error-codes}

```text
TaskSchedulerError
└── FlowError（携带 code 与 detail）
    ├── InboundValidationError   入站信封 / 任务校验失败
    ├── AdapterError             传输适配器不可用或协议错误
    ├── DeliveryError            出站投递状态机 / 仓储错误
    └── RegistryError            实例注册错误基类
        ├── RegistryRejectedError      控制面 4xx 拒绝：停止本轮重试并告警
        └── RegistryUnavailableError   注册通道暂时不可用：退避重试，不影响本地执行
```

## 入站错误码

`InboundErrorCode` 用于入站拒绝与死信分类，不写入 `Task.error_info`：

| 错误码 | 含义 | 处理 |
| --- | --- | --- |
| `SCHEMA_INVALID` | 信封或字段不合法 | 入站死信并 ACK，避免毒消息循环 |
| `UNSUPPORTED_VERSION` | `schema_version` 不受支持 | 入站死信并 ACK |
| `CAPACITY_REJECTED` | 本地容量或队列已满 | 退避重试，超过上限入死信 |
| `INBOUND_RETRY_EXHAUSTED` | 入站退避重试耗尽 | 入站死信 |
| `CONTROL_UNKNOWN_TASK` | 单任务控制消息早到且超过重试窗口（默认 5 次 / 60 秒） | 控制死信并告警 |
| `CONTROL_UNSUPPORTED` | 不支持的控制消息（如携带 `task_id` 的 `pause` / `resume`） | ACK 后告警，不进死信、不重投 |
| `IDEMPOTENCY_CONFLICT` | 同键不同参数 | 拒绝并记录审计，不重试、不重放 |

## 出站目标错误码

`TargetErrorCode` 写入 Delivery State 的 `last_error`，并决定退避重试或死信：

| 错误码 | 类别 | 处理 |
| --- | --- | --- |
| `TARGET_NETWORK_ERROR` | 可重试 | 指数退避后重试 |
| `TARGET_TIMEOUT` | 可重试 | 指数退避后重试 |
| `TARGET_RATE_LIMITED` | 可重试 | 指数退避后重试 |
| `TARGET_SERVER_ERROR` | 可重试 | 指数退避后重试 |
| `TARGET_AUTH_ERROR` | 永久失败 | 直接 `DEAD` 并告警 |
| `TARGET_CLIENT_ERROR` | 永久失败 | 直接 `DEAD` 并告警 |
| `TARGET_REDIRECT_REJECTED` | 永久失败 | 直接 `DEAD` 并告警 |
| `TARGET_TLS_ERROR` | 永久失败 | 直接 `DEAD` 并告警 |
| `DELIVERY_MAX_ATTEMPTS` | 永久失败 | 重试次数耗尽，写 `DEAD` 并告警 |

代码中可用的集合：`RETRYABLE_TARGET_ERROR_CODES` 包含前四个网络类错误；`PERMANENT_TARGET_ERROR_CODES` 包含认证、客户端、重定向、TLS 与尝试耗尽。

## 注册错误码

`RegistrationErrorCode` 用于注册与心跳上报，不写入 `Task.error_info`：

| 错误码 | 异常类型 | 处理 |
| --- | --- | --- |
| `REGISTRATION_PAYLOAD_INVALID` | `RegistryError` | 注册载荷非法，修正配置后重启 |
| `REGISTRATION_REJECTED` | `RegistryRejectedError` | 控制面 4xx 拒绝，停止本轮重试并告警 |
| `REGISTRATION_UNAVAILABLE` | `RegistryUnavailableError` | 通道暂时不可用，退避重试且不影响本地执行 |

## NeoFlow 侧结果码（联调已覆盖）

在 Redis Streams 适配器中，控制与派发回写还涉及以下结果值：

| 值 | 场景 |
| --- | --- |
| `COMPLETED` | 取消命令执行完成 |
| `NOT_APPLICABLE` | 目标已达终态，取消不适用 |
| `REJECTED` | 校验或代次不匹配等拒绝 |
| `UNSUPPORTED_COMMAND` | 任务级 `pause` / `resume`（D9 仅支持实例级） |
| `CAPACITY_EXCEEDED` | 入站容量重试耗尽后的派发拒绝 |

## 导出清单

`neotask.flow` 导出：配置（`FlowConfig`、`InboundConfig`、`OutboundConfig`、`RegistryConfig`）、接入入口（`FlowIntegration`）、运行组件（`TaskConsumer`、`EventReporter`、`RegistryReporter`）、端口协议与默认实现、模型（`SourceMessage`、`OutboundEvent`、`PublishResult`、`DeliveryRecord`、`RegistrationPayload`、`InboundDeadLetter`）、状态枚举（`DeliveryState`）与全部异常 / 错误码。

`neotask.flow.adapters` 导出：`NeoFlowAdapter`、`NeoFlowAdapterConfig`、`NeoFlowTaskSource`、`NeoFlowEventSink`、`NeoFlowInstanceRegistry`、`RedisStreamTransport`。

## 注意事项与建议

- 端口是传输无关的：新增传输（如 HTTPS webhook 出站，D3）实现相同 Protocol 即可，不需要改核心调度。
- 入站错误码不写入任务的 `error_info`；任务级失败仍沿用 1.13 的结构化错误模型。
- 永久失败直接进入 `DEAD`，确认是目标侧配置或鉴权问题后再从死信重放，避免重复无效请求。
- 注册不可用不应阻塞任务执行；`RegistryUnavailableError` 只影响调度可见性。
- 2.0 尚未发布，错误码与异常构造签名仍可能在发布前调整。
