---
title: "NeoFlow 执行面接入（2.0）"
description: "NeoTask 2.0 执行面三端口与 NeoFlow 控制面的协作方式：Redis Streams 适配器、消息主题映射、入站校验、出站投递与联调验证（开发中）。"
slug: /neoflow-integration
sidebar_label: "NeoFlow 执行面接入"
sidebar_position: 1
---

> 状态：**2.0 开发中（未发布 PyPI）**
>
> 2.x 分支已实现 C1–C5 核心运行组件与 Redis Streams 三端口适配器，并于 2026-12-21 通过真实 NeoFlow 0.3 控制面 + Redis Streams + SQLite 执行面的端到端联调（任务成功闭环与取消控制）。接口、字段与默认值仍可能调整，**不要写入生产依赖**。

## 定位与分工

NeoFlow 是上层 DAG 编排控制面，负责工作流拆解、调度派发、租约与状态推进；NeoTask 是执行面，负责可靠地排队、执行、重试、持久化与回收单个任务。2.0 通过三个传输无关的端口把执行面接入控制面，而不是把编排语义塞进核心：

| 端口 | 方向 | 作用 |
| --- | --- | --- |
| `TaskSource` | NeoFlow → NeoTask | 接收授权派发与控制命令，提交/取消本地任务并回写确认 |
| `EventSink` / `EventSource` | NeoTask → NeoFlow | 扫描可靠事件源，按 Delivery State 至少一次上报终态与进度 |
| `InstanceRegistry` | NeoTask → NeoFlow | 上报实例能力、资源与心跳，支撑调度放置 |

端口协议、DTO 与错误码见 [端口协议与错误码](./ports-and-errors.md)；投递不变量、崩溃窗口与重试分类见 [投递语义与三端口模型](./delivery-semantics.md)。

## 运行组件与数据流

`FlowIntegration` 根据 `FlowConfig` 创建并编排三个运行组件：

| 运行组件 | 使用端口 | 职责 |
| --- | --- | --- |
| `TaskConsumer` | `TaskSource` | 消费授权派发与控制命令，校验后调用 `TaskPool.submit_async` / `cancel_async` 并回写确认 |
| `EventReporter` | `EventSink` + `EventSource` | 读取 EventStore（及可选沙箱事件源），按 Delivery State 批量转发事件，维护重试、租约与死信 |
| `RegistryReporter` | `InstanceRegistry` | 启动注册、周期心跳，停机发送 `draining` / `stopped` |

```mermaid
flowchart LR
  subgraph CP["NeoFlow 控制面"]
    S["调度与租约"]
    C["控制命令"]
    I["确认、结果与心跳接收"]
  end
  subgraph RS["Redis Streams（共享传输）"]
    A["out:execution.assign.*"]
    K["out:execution.control.*"]
    R["in:execution.assignment / control"]
    O["in:execution.result / progress"]
    G["in:runtime.register / heartbeat"]
  end
  subgraph EP["NeoTask 执行面"]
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

`FlowIntegration` 通过 `TaskPool.add_pool_component()` 挂载到任务池生命周期：必须在 `pool.start()` 之前 `attach`，未 attach 时没有任何后台循环或 Redis 连接。完整字段与约束见 [执行面配置参考](./configuration.md)。

## 消息主题映射 {#topic-mapping}

NeoFlow 侧 Redis Stream 键为 `{prefix}:{environment}:{topic}`。`NeoFlowAdapter` 一次构造三个端口并共享同一传输（引用计数启停）：

| 方向 | 主题 | 消息类型 | 映射 |
| --- | --- | --- | --- |
| NeoFlow → NeoTask | `out:execution.assign.<worker_instance_id>` | `execution.assign` | 解析授权派发，校验目标 / 租约 / 接受截止 / 能力 / 沙箱后映射为 `TaskPool.submit_async` |
| NeoTask → NeoFlow | `in:execution.assignment` | `execution.assignment.accepted` / `rejected` | 提交成功后回写 ACCEPTED；校验或提交拒绝时按拒绝码回写 REJECTED |
| NeoFlow → NeoTask | `out:execution.control.<worker_instance_id>` | `execution.cancel` / `pause` / `resume` | `cancel` 校验授权代次后调用 `cancel_async`；任务级 `pause` / `resume` 按 D9 返回 `UNSUPPORTED_COMMAND` |
| NeoTask → NeoFlow | `in:execution.control` | `control.acknowledgement` / `control.result` | 取消执行后回写 ACK 与 `COMPLETED` / `NOT_APPLICABLE` / `REJECTED` |
| NeoTask → NeoFlow | `in:execution.result` | `execution.succeeded` / `execution.failed` | `task.completed` / `task.failed` / `task.cancelled` 事件映射为执行结果 |
| NeoTask → NeoFlow | `in:execution.progress` | `execution.progress` | `task.progress` 事件映射为进度载荷（需 `__helpenx__.execution_id`） |
| NeoTask → NeoFlow | `in:runtime.register` | `runtime.register` | 启动注册，携带能力声明（`capabilities`）与运行时版本 |
| NeoTask → NeoFlow | `in:runtime.heartbeat` | `runtime.heartbeat` | 周期心跳；首轮注册后立即补发一次，缩短可调度等待 |

出站事件信封的 `message_id` 形如 `{worker_instance_id}:{neotask_instance_id}:{event_id}`。`event_id` 只在单个 NeoTask 存储内唯一，NeoFlow Inbox 按 `message_id` 全局去重，因此必须携带生产者身份，避免不同实例的同序号事件互相吞掉。

只有终态与进度事件映射到 NeoFlow 主题；`task.created` 等其他事件在传输层直接视为已确认，不进入外部主题。

## 入站语义

- **授权派发校验**：必须同时满足目标匹配、租约 `ACTIVE` 且未过期、`accept_deadline_at` 未过期、能力与 `task_type` 匹配、`task_input` 未占用保留键；沙箱策略当前 fail-closed 拒绝。
- **输入与平台字段**：任务输入映射到任务 `data`；平台字段与代次写入 `data.__helpenx__`，包括 `execution_id`、`assignment_id`、`assignment_generation`、`fencing_token`、`lease_id`、`workflow_id`、`workflow_run_id`、`node_id`、`timeout_ms` 等。出站事件信封与结果视图会原样回传这些字段。
- **幂等收敛**：重复派发按 `task_id` / `idempotency_key` 收敛并重复确认 ACCEPTED；同键不同参数按 `IDEMPOTENCY_CONFLICT` 拒绝。
- **容量退避**：容量不足时退避重试，超过次数后以 `CAPACITY_EXCEEDED` 拒绝并进入死信。
- **控制命令**：按 `assignment_id + fencing_token` 校验本地代次；未知任务、代次不匹配、过期命令分别拒绝；已终态任务的取消返回 `NOT_APPLICABLE`。实例级暂停/恢复不携带 `task_id`，任务级 `pause` / `resume` 不支持。
- **通用信封兼容**：入站同时兼容 C1 定义的通用信封（`task.submit` / `control.cancel` / `control.pause` / `control.resume`）。

## 出站与 Delivery State

- Delivery State 按 `(target_id, event_id)` 独立存储，状态为 `pending` / `inflight` / `acked` / `dead`。`EventReporter` 用转发租约（默认 30 秒）领取到期记录，失败按目标错误码决定指数退避（±20% 抖动）或死信，重试耗尽写 `DELIVERY_MAX_ATTEMPTS`。
- 三个后端位于 `neotask.flow.storage`：`MemoryOutboundDeliveryRepository`（测试 / 单进程）、`SQLiteOutboundDeliveryRepository`（与任务同库）、`RedisOutboundDeliveryRepository`（独立键族 + 原子领取 Lua）。`FlowIntegration` 按 TaskPool 存储类型自动选择。
- 死信可通过 `EventReporter.list_dead()` / `EventReporter.requeue_dead(event_id)` 查询与重放。
- 状态机、重试分类与崩溃窗口详见 [投递语义与三端口模型](./delivery-semantics.md#outbound)。

## 配置示例 {#config-example}

以下为 2026-12-21 联调验证过的组合（生产预设 SQLite + 持久化事件 + NeoFlow Redis Streams 适配器）：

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
    ),
)
pool.start()
```

各字段默认值与校验规则见 [执行面配置参考](./configuration.md#config-models)。

## 联调与验证

本地端到端验证需先启动 NeoFlow（Postgres + Redis 7+，指向 Shared Contracts `schemas` 目录与 `neoflow` 画像），再在 2.x 分支仓库运行：

```bash
# 1) Redis 传输与 Delivery State 集成测试
NEOTASK_TEST_REDIS_URL="redis://127.0.0.1:6379/0" \
  PYTHONPATH=src pytest tests/integration/test_flow_redis_delivery.py -q

# 2) 真实 NeoFlow 端到端（成功闭环 + 取消控制）
NEOFLOW_E2E_BASE_URL="http://127.0.0.1:8080" \
NEOFLOW_E2E_REDIS_URL="redis://127.0.0.1:6379/0" \
NEOFLOW_E2E_REDIS_PREFIX="neoflow" \
NEOFLOW_E2E_REDIS_ENVIRONMENT="development" \
  PYTHONPATH=src pytest tests/integration/test_flow_neoflow_e2e.py -q
```

2026-12-21 联调覆盖：注册 → 心跳 → 调度派发 → 授权 ACCEPTED → 任务执行 → `execution.succeeded` → NeoFlow 运行 `SUCCEEDED`；以及运行取消 → `execution.cancel` → 本地任务取消 → ACK ACCEPTED + result COMPLETED。NeoFlow 侧同时修复了心跳续期注册有效期与“结果先于确认到达”两个联调阻塞点。

## 尚未覆盖（后续阶段） {#not-covered}

- HTTPS webhook 出站适配器（D3：标准库实现、SSRF 防护与证书校验）与多目标出站。
- Lease 续期、Checkpoint 上报、Inventory 上报等 NeoTask 主动端口。
- 三端口独立指标、混合传输降级矩阵与混沌 / 性能验收（C6）。
- 任务级暂停/恢复（D9 明确不做）；沙箱能力由可选伴随组件提供，当前对沙箱策略 fail-closed。

## 注意事项与建议

- 2.0 尚未发布到 PyPI；在发布前请勿在生产环境依赖 `neotask.flow` 或 `neotask[flow]` extra。
- `TaskPool` 必须启用 SQLite 或 Redis 存储才能接入入站；内存后端会抛 `ValueError`。出站默认要求 `EventStoreConfig.enabled=True`，未开启时 fail-fast，不做降级。
- Handler 必须幂等：控制面重派与原节点恢复都可能造成重复执行；fencing token 与 assignment generation 只保证旧结果不覆盖新状态，不回滚已发生的副作用。
- 线程 / 进程执行器只能协作取消，fence 是旧结果不落库的最终保障。
- 协议细节以产品仓库 2.x 分支的 `docs/neotask-v2.0-plan.md`、`docs/neotask-v2.0-c1-design.md`、`docs/neotask-v2.0-delivery-semantics-design.md` 与 `docs/neotask-v2.0-neoflow-integration.md` 为准；1.x 与 2.x 的数据兼容边界见 [HelpenX 契约适配](../start/helpenx-contract-adapter.md#version-compatibility)。
