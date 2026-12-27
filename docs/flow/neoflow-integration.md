---
title: "NeoFlow 执行面接入（2.0）"
description: "NeoTask {{v2.version}} 执行面与 NeoFlow 控制面的协作方式：四端口、Redis Streams 与 HTTPS Webhook 适配器、消息主题映射、入站校验、出站投递、可观测性与联调验证。"
slug: /neoflow-integration
sidebar_label: "NeoFlow 执行面接入"
sidebar_position: 1
---

> 状态：**{{v2.version}} 预发布（已发布 PyPI）**。2026-12-21 / 12-22 已通过真实 NeoFlow 0.3 控制面 + Redis Streams + SQLite 执行面联调，覆盖任务成功闭环、取消、Lease 续期、Checkpoint 上报、Inventory 上报与任务级暂停/恢复；HTTPS Webhook 适配器、多目标出站与可观测性已实现并通过单元/集成测试。
>
> 线协议以 HelpenX Shared Contracts `{{contracts.version}}` 与 NeoFlow `internal/protocol` 为准。升级、安装、安全边界与回退见 [2.0 升级指南](./upgrade-guide.md)。

## 定位与分工

NeoFlow 是上层 DAG 编排控制面，负责工作流拆解、调度派发、租约与状态推进；NeoTask 是执行面，负责可靠地排队、执行、重试、持久化与回收单个任务。2.0 通过传输无关的端口把执行面接入控制面，而不是把编排语义塞进核心：

| 端口 | 方向 | 作用 |
| --- | --- | --- |
| `TaskSource` | NeoFlow → NeoTask | 接收授权派发与控制命令，提交/暂停/恢复/取消本地任务并回写确认 |
| `EventSink` / `EventSource` | NeoTask → NeoFlow | 扫描可靠事件源，按 Delivery State 至少一次上报终态与进度 |
| `InstanceRegistry` | NeoTask → NeoFlow | 上报实例能力、资源与心跳，支撑调度放置 |
| `ExecutionChannel` | NeoTask → NeoFlow | 主动上报 Lease 续期、Checkpoint 持久化与活动任务 Inventory，并接收响应 |

端口协议、DTO 与错误码见 [端口协议与错误码](./ports-and-errors.md)；投递不变量、崩溃窗口与重试分类见 [投递语义与三端口模型](./delivery-semantics.md)。

## 运行组件与数据流

`FlowIntegration` 根据 `FlowConfig` 创建并编排四个运行组件：

| 运行组件 | 使用端口 | 职责 |
| --- | --- | --- |
| `TaskConsumer` | `TaskSource` | 消费授权派发与控制命令，校验后调用 `TaskPool` 提交/暂停/恢复/取消并回写确认 |
| `EventReporter` | `EventSink` + `EventSource` | 读取 EventStore（及可选沙箱事件源），按 Delivery State 批量转发事件，维护重试、租约与死信 |
| `RegistryReporter` | `InstanceRegistry` | 启动注册、周期心跳，停机发送 `draining` / `stopped` |
| `ExecutionReporter` | `ExecutionChannel` | 在租约有效期约 2/3 处续期、Checkpoint 上报重试、周期 Inventory 上报与定向响应处理 |

```mermaid
flowchart LR
  subgraph CP["NeoFlow 控制面"]
    S["调度与租约"]
    C["控制命令"]
    I["确认、结果与心跳接收"]
  end
  subgraph RS["Redis Streams / HTTPS Webhook"]
    A["out:execution.assign.*"]
    K["out:execution.control.*"]
    R["in:execution.assignment / control"]
    O["in:execution.result / progress"]
    G["in:runtime.register / heartbeat"]
    L["in:execution.lease.renewal / checkpoint / runtime.inventory"]
  end
  subgraph EP["NeoTask 执行面"]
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

`FlowIntegration` 通过 `TaskPool.add_pool_component()` 挂载到任务池生命周期：必须在 `pool.start()` 之前 `attach`，未 attach 时没有任何后台循环或外部连接。完整字段与约束见 [执行面配置参考](./configuration.md)。

## 消息主题映射 {#topic-mapping}

NeoFlow 侧 Redis Stream 键为 `{prefix}:{environment}:{topic}`。`NeoFlowAdapter` 一次构造四个端口并共享同一传输（引用计数启停）：

| 方向 | 主题 | 消息类型 | 映射 |
| --- | --- | --- | --- |
| NeoFlow → NeoTask | `out:execution.assign.<worker_instance_id>` | `execution.assign` | 解析授权派发，校验目标 / 租约 / 接受截止 / 能力 / 沙箱后映射为 `TaskPool.submit_async` |
| NeoTask → NeoFlow | `in:execution.assignment` | `execution.assignment.accepted` / `rejected` | 提交成功后回写 ACCEPTED；校验或提交拒绝时按拒绝码回写 REJECTED |
| NeoFlow → NeoTask | `out:execution.control.<worker_instance_id>` | `execution.cancel` / `pause` / `resume` | `cancel` 校验授权代次后调用 `cancel_async`；`pause` / `resume` 校验代次后调用 `pause_task_async` / `resume_task_async`，持久化 `PAUSED` 并从检查点恢复 |
| NeoTask → NeoFlow | `in:execution.control` | `control.acknowledgement` / `control.result` | 控制执行后回写 ACK 与 `COMPLETED` / `NOT_APPLICABLE` / `REJECTED` |
| NeoTask → NeoFlow | `in:execution.lease.renewal` | `execution.lease.renewal` | 在授权租约有效期约 2/3 处发起续期，同一 `renewal_id` 重试使用新信封 `message_id` |
| NeoFlow → NeoTask | `out:execution.lease.renew.<worker_instance_id>` | `execution.lease.renew` | 续期响应（授权租约或错误载荷），更新本地租约到期时间或标记过期 |
| NeoTask → NeoFlow | `in:execution.checkpoint` | `execution.checkpoint.persisted` | 上报已保存的检查点版本，`message_id` 作为 `report_id` |
| NeoFlow → NeoTask | `out:execution.checkpoint.acknowledgement.<worker_instance_id>` | `execution.checkpoint.acknowledged` | 确认检查点上报，推进已上报版本 |
| NeoTask → NeoFlow | `in:runtime.inventory` | `execution.inventory.reported` | 启动后立即并周期上报执行清单（含 `PENDING / RUNNING / WAITING / PAUSED` 与窗口内终态） |
| NeoTask → NeoFlow | `in:execution.result` | `execution.succeeded` / `execution.failed` | `task.completed` / `task.failed` / `task.cancelled` 事件映射为执行结果 |
| NeoTask → NeoFlow | `in:execution.progress` | `execution.progress` | `task.progress` 事件映射为进度载荷（需 `__helpenx__.execution_id`） |
| NeoTask → NeoFlow | `in:runtime.register` | `runtime.register` | 启动注册，携带能力声明（`capabilities`）与运行时版本 |
| NeoTask → NeoFlow | `in:runtime.heartbeat` | `runtime.heartbeat` | 周期心跳；首轮注册后立即补发一次，缩短可调度等待 |

出站事件信封的 `message_id` 形如 `{worker_instance_id}:{neotask_instance_id}:{event_id}`。`event_id` 只在单个 NeoTask 存储内唯一，NeoFlow Inbox 按 `message_id` 全局去重，因此必须携带生产者身份，避免不同实例的同序号事件互相吞掉。

只有终态与进度事件映射到 NeoFlow 主题；`task.created` 等其他事件在传输层直接视为已确认，不进入外部主题。

## 入站语义 {#inbound}

- **授权派发校验**：必须同时满足目标匹配、租约 `ACTIVE` 且未过期、`accept_deadline_at` 未过期、能力与 `task_type` 匹配、`task_input` 未占用保留键；沙箱策略当前 fail-closed 拒绝。
- **输入与平台字段**：任务输入映射到任务 `data`；平台字段与代次写入 `data.__helpenx__`，包括 `execution_id`、`assignment_id`、`assignment_generation`、`fencing_token`、`lease_id`、`workflow_id`、`workflow_run_id`、`node_id`、`timeout_ms` 等。出站事件信封与结果视图会原样回传这些字段。
- **幂等收敛**：重复派发按 `task_id` / `idempotency_key` 收敛并重复确认 ACCEPTED；同键不同参数按 `IDEMPOTENCY_CONFLICT` 拒绝。容量不足时退避重试，超过次数后以 `CAPACITY_EXCEEDED` 拒绝并进入死信。
- **控制命令**：按 `assignment_id + fencing_token` 校验本地代次；未知任务、代次不匹配、过期命令分别拒绝；已终态任务的控制返回 `NOT_APPLICABLE`；重复暂停返回 `COMPLETED`。
- **任务级暂停/恢复**：`pause` / `resume` 将任务持久化为 `PAUSED`，确保存在可恢复检查点并中断当前执行；恢复时注入最近检查点、恢复为 `PENDING` 并以内部高优先级重新入队。省略 `task_id` 的通用 `control.pause` / `resume` 仍为实例级队列暂停/恢复。
- **通用信封兼容**：入站同时兼容 C1 定义的通用信封（`task.submit` / `control.cancel` / `control.pause` / `control.resume`，其中 `pause` / `resume` 携带 `task_id` 时走任务级语义）。

## 出站与 Delivery State {#outbound}

- Delivery State 按 `(target_id, event_id)` 独立存储，状态为 `pending` / `inflight` / `acked` / `dead`。`EventReporter` 用转发租约（默认 30 秒）领取到期记录，失败按目标错误码决定指数退避（±20% 抖动）或死信，重试耗尽写 `DELIVERY_MAX_ATTEMPTS`。
- 三个后端位于 `neotask.flow.storage`：`MemoryOutboundDeliveryRepository`（测试 / 单进程）、`SQLiteOutboundDeliveryRepository`（与任务同库）、`RedisOutboundDeliveryRepository`（独立键族 + 原子领取 Lua）。`FlowIntegration` 按 TaskPool 存储类型自动选择。
- `FlowConfig.outbound` 是主目标，`extra_outbounds` 可追加更多目标且 `target_id` 必须唯一；每个目标拥有独立 `EventReporter`、Delivery State 与死信空间，单目标故障不影响其他目标与本地执行。
- 死信可通过 `EventReporter.list_dead()` / `requeue_dead(event_id)` 查询与重放。
- 状态机、重试分类与崩溃窗口详见 [投递语义与三端口模型](./delivery-semantics.md#outbound)。

## 传输适配器 {#adapters}

### NeoFlow Redis Streams

`NeoFlowAdapter(NeoFlowAdapterConfig(...))` 共享同一 Redis Streams 传输并以引用计数启停，提供四个端口与 `execution_channel`。配置字段见 [执行面配置参考](./configuration.md#neoflow-adapter)。

### HTTPS Webhook 与混合传输

端口之间没有传输绑定，可以混用 `NeoFlowAdapter`、Webhook 或自定义端口：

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

- **安全默认值**：仅 HTTPS；强制 `CERT_REQUIRED` + 主机名校验；解析 DNS 后校验全部地址并固定连接到已校验地址（防 SSRF / DNS rebinding）；默认拒绝私网、回环、链路本地、保留与组播地址；不自动跟随 3xx；凭证仅在请求头、不进入事件或注册载荷、不写日志。
- **出站批次**：`WebhookEventSink.publish` POST `{"schema_version": 1, "target_id": "...", "events": [envelope...]}`，按 HTTP 状态/异常映射目标错误码（2xx 确认；408/429/5xx/网络/超时可重试；401/403、其他 4xx、3xx、TLS 永久死信）。
- **注册上报**：`WebhookInstanceRegistry.report` POST `RegistrationPayload.to_dict()`；4xx（除 408/429）抛 `RegistryRejectedError`，5xx/超时/网络/TLS 抛 `RegistryUnavailableError`。
- **演示开关**：`allow_insecure_http` / `allow_private_networks` 仅供本地示例与测试，生产保持默认。

可运行示例见 `examples/40_flow_mixed_transport.py`（四端口 + Webhook + 指标）与 `examples/41_flow_port_resilience.py`（单端口故障降级）。

## 配置示例 {#config-example}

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
        capability_types=["noop"],          # 与 NeoFlow 节点的 taskType 对齐
        agent_id="neotask-agent-001",       # 与工作流节点的 agent 对齐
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

`NeoFlowAdapter` 共享同一 Redis Streams 传输并以引用计数启停；未 `attach` 时无任何后台循环或连接。各字段默认值与校验规则见 [执行面配置参考](./configuration.md#config-models)。

## 可观测性 {#observability}

- `await integration.collect_metrics()` 返回结构化快照；`await integration.render_metrics()` 渲染 Prometheus 文本（`neotask_flow_inbound_*` / `neotask_flow_outbound_*` / `neotask_flow_registry_*` / `neotask_flow_execution_*`，含入站 persist/ack 延迟与出站 publish 延迟直方图）。
- 关键指标覆盖入站 receive/ack/retry/dead-letter/dedup 与未确认数、出站每目标 pending/inflight/acked/dead 与事件 lag、注册心跳/资源快照年龄与失败分类、执行协调活动/过期租约与待续期/待确认检查点。
- 结构化日志通过 `log_with_context` 输出，携带 `task_id` / `message_id` / `event_id` / `target_id` / `instance_id` / `assignment_id` / `execution_id` 上下文；不记录凭证与宿主路径，出站按批次告警、死信单次告警。

## 联调与验证 {#verification}

本地端到端验证需先启动 NeoFlow（Postgres + Redis 7+，指向 Shared Contracts `schemas` 目录与 `neoflow` 画像），再在源码仓库内运行：

```bash
# 1) Redis 传输与 Delivery State 集成测试
NEOTASK_TEST_REDIS_URL="redis://127.0.0.1:6379/0" \
  PYTHONPATH=src pytest tests/integration/test_flow_redis_delivery.py -q

# 2) 真实 NeoFlow 端到端（成功/取消/Lease/Checkpoint/Inventory/pause-resume）
NEOFLOW_E2E_BASE_URL="http://127.0.0.1:8080" \
NEOFLOW_E2E_REDIS_URL="redis://127.0.0.1:6379/0" \
NEOFLOW_E2E_REDIS_PREFIX="neoflow" \
NEOFLOW_E2E_REDIS_ENVIRONMENT="development" \
  PYTHONPATH=src pytest tests/integration/test_flow_neoflow_e2e.py -q
```

2026-12-22 真实 NeoFlow 联调共 5 例通过，覆盖：

- 注册 → 心跳 → 调度派发 → 授权 ACCEPTED → 任务执行 → `execution.succeeded` → NeoFlow 运行 `SUCCEEDED`；运行取消 → `execution.cancel` → 本地任务取消 → ACK ACCEPTED + result COMPLETED。
- Checkpoint 上报被 NeoFlow 消费并确认；Inventory 周期上报被消费；Lease 续期与真实 NeoFlow 往返并延长租约。
- 任务级暂停/恢复：运行中保存检查点并等待 NeoFlow 确认 → pause 使运行进入 `PAUSED`、本地任务为 `paused` → resume 后从检查点续跑并返回 `resumed_from=1`，运行 `SUCCEEDED`。

## 尚未覆盖（后续阶段） {#not-covered}

- 沙箱能力仍由伴随组件提供，当前对沙箱策略 fail-closed。
- `Content-Encoding: gzip` 协商在 {{v2.version}} 默认不开启。
- 2.0.0 稳定版发布前会继续根据 RC 反馈修正接口细节与默认值。

## 注意事项与建议

- {{v2.version}} 为预发布版本，生产环境请继续使用 {{v1.version}} 稳定版；RC 默认与边界可能随反馈调整。
- `TaskPool` 必须启用 SQLite 或 Redis 存储才能接入入站；内存后端会抛 `ValueError`。出站默认要求 `EventStoreConfig.enabled=True`，未开启时 fail-fast，不做降级。
- Handler 必须幂等：控制面重派与原节点恢复都可能造成重复执行；fencing token 与 assignment generation 只保证旧结果不覆盖新状态，不回滚已发生的副作用。
- 线程 / 进程执行器只能协作取消，fence 是旧结果不落库的最终保障。
- 1.x 与 2.x 的数据兼容边界见 [HelpenX 契约适配](../start/helpenx-contract-adapter.md#version-compatibility)；执行契约细节以源码仓库 `docs/neotask-execution-contract.md` 第 12 节为准。
