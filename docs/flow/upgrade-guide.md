---
title: "从 1.x 升级到 2.0（{{v2.version}}）"
description: "NeoTask {{v2.version}} 升级指南：安装、可选执行面接入、Webhook 与多目标出站、任务级暂停/恢复、可观测性、验证与回退到 1.x。"
slug: /flow-upgrade-guide
sidebar_label: "2.0 升级指南"
sidebar_position: 5
---

> 适用版本：从 NeoTask v{{v2.basedOn}} 及任意 1.x 升级到 v{{v2.version}}（可选执行面接入）。
>
> 注意：{{v2.version}} 的 core 基线为 {{v2.basedOn}}，**未包含** 1.14 新增的 Blackboard 三后端 / Session / Evals / 只读 Analytics / SQLite 组提交 / Checkpoint 回退；依赖这些能力时请继续使用 1.x 稳定版 {{v1.version}}，待 2.x 同步后再升级。
>
> 状态：**{{v2.version}} 预发布**，已发布到 PyPI。`pip install neotask` 默认仍解析到 1.x 稳定版；需要试用 RC 请显式安装 `neotask=={{v2.version}}` 或 `pip install --pre "neotask>=2,<3"`。
>
> 相关文档：[NeoFlow 执行面接入](./neoflow-integration.md)、[执行面配置参考](./configuration.md)、[投递语义与三端口模型](./delivery-semantics.md)、[端口协议与错误码](./ports-and-errors.md)、[HelpenX 契约适配](../start/helpenx-contract-adapter.md#version-compatibility)。

## 1. 升级前先确认 {#before-upgrade}

- **1.x 用户无需升级**：v2.0 的能力全部挂在可选子包 `neotask.flow` 下，默认不导入、不创建后台循环、不新增存储表、不改变 `TaskPool` / `TaskScheduler` / `TaskEngine` 的公开行为与性能路径。
- **只有需要被 NeoFlow 控制面驱动时才升级**：任务入站、事件上报、实例注册、执行协调主动端口都通过 `FlowIntegration.attach(...)` 显式接入。
- **只支持 `TaskPool` / `TaskScheduler`**：`TaskEngine` 不在 2.0.0 接入范围（`FlowIntegration.attach` 会抛 `TypeError`）。
- **入站需要 SQLite 或 Redis**：Memory 后端不能承接外部任务入站（`attach` 时 fail-fast）。
- **出站需要可持久化事件**：必须启用 `EventStoreConfig(enabled=True)`（或 `TaskPoolConfig.production(..., durable_events=True)`），否则 `attach` 直接报错；未启用存储时不能声称出站可靠。

## 2. 安装 {#installation}

```bash
# 1.x 稳定版保持不变
pip install -U "neotask>={{v1.minor}},<2"

# 安装 {{v2.version}} 预发布（需要显式指定，默认 pip install 仍解析到 1.x）
pip install "neotask=={{v2.version}}"

# 或允许预发布并约束 2.x
pip install --pre "neotask>=2,<3"

# 安装执行面接入（声明 redis 依赖，供 Redis Streams 适配器使用）
pip install "neotask[flow]=={{v2.version}}"

# 或安装完整扩展
pip install "neotask[full]=={{v2.version}}"
```

Webhook 适配器只使用 Python 标准库（`http.client` / `ssl` / `socket` / `asyncio`），不引入新的第三方 HTTP 依赖。`aiosqlite` 与 `croniter` 仍是唯一强制依赖，其余 extras 与 v1.13 一致。

## 3. 最小升级路径 {#minimal-path}

1. 保持现有 1.x 代码与配置不变，升级到 `neotask {{v2.version}}` 并运行原有测试与示例，确认没有行为变化。
2. 需要接入 NeoFlow 时，在 `pool.start()` 之前调用 `FlowIntegration.attach`：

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

3. 不需要接入的端口可以从 `FlowConfig` 中省略；未配置的端口不会创建对应组件或后台任务。

## 4. 混合传输与多目标出站 {#mixed-transport}

四个端口可以使用不同传输，互不强绑定：例如入站使用 Redis Streams/MQ，出站与实例注册使用 HTTPS Webhook，执行协调使用 NeoFlow Redis Streams 或其他通道。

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

- 默认**只允许 HTTPS**，强制校验证书链与主机名（`ssl.CERT_REQUIRED` + `check_hostname`）；
- 默认**拒绝私网/回环/链路本地/保留/组播地址**，DNS 解析后校验全部地址并固定连接到已校验地址，避免 SSRF 与 DNS rebinding；可通过 `allowed_hosts` 限制出口主机；
- 请求不自动跟随 3xx 重定向；`Authorization` 等凭证只放在请求头，不写入事件批次或注册载荷，日志也不打印请求头与请求体；
- 错误映射遵循契约 §12.3：2xx 视为已确认；408/429/5xx/网络/超时为可重试；401/403 为 `TARGET_AUTH_ERROR`；其他 4xx 为 `TARGET_CLIENT_ERROR`；3xx 为 `TARGET_REDIRECT_REJECTED`；证书/主机名错误为 `TARGET_TLS_ERROR`；后三类直接进入目标死信；
- 实例注册 4xx（除 408/429）为 `RegistryRejectedError` 并停止重试；5xx/超时/网络为 `RegistryUnavailableError`，仅告警重试、不影响本地执行；
- `allow_insecure_http=True` / `allow_private_networks=True` 只用于本地示例与测试，生产环境请保持默认值。

### 4.2 多目标出站

`FlowConfig.outbound` 是主目标，`extra_outbounds` 可追加更多目标；所有目标必须使用唯一的 `target_id`：

```python
FlowConfig(
    outbound=OutboundConfig(sink=webhook_sink, target_id="webhook-primary"),
    extra_outbounds=(
        OutboundConfig(sink=mq_sink, target_id="mq-audit"),
    ),
)
```

每个目标拥有独立的 `EventReporter`、Delivery State 与死信空间；同一事件对不同目标独立投递，一个目标故障、重试或死信不会阻塞其他目标与本地执行。死信可按目标通过 `EventReporter.list_dead()` / `requeue_dead(event_id)` 查询与重放。

## 5. 执行协调与任务级暂停/恢复 {#execution-coordination}

- **Lease 续期**：`ExecutionReporter` 在本地任务租约有效期约 2/3 处发送续期，重试使用新信封 `message_id`、保持同一 `renewal_id`；租约响应拒绝或过期会更新本地状态并记录告警。
- **Checkpoint 上报**：保存新检查点版本后上报 `execution.checkpoint.persisted`，确认前按周期重试。
- **Inventory 上报**：启动后立即并周期上报活动任务清单，包含 `PENDING / RUNNING / WAITING / PAUSED` 以及窗口内终态任务。
- **任务级暂停/恢复**：NeoFlow `execution.pause` / `resume` 或通用 `control.pause` / `resume` 携带 `task_id` 时，任务进入非终态 `PAUSED`（保存/复用检查点并中断当前执行），恢复时注入最近检查点、回到 `PENDING` 并以内部高优先级重新入队；`PAUSED` 任务仍继续 Lease 续期与 Inventory 上报。省略 `task_id` 时仍为实例级队列暂停/恢复（仅影响本地拉取与准入，不影响在途任务）。

本地 API 对应 `TaskPool.pause_task()` / `resume_task()`（及 `_async` 版本）、`TaskStatus.PAUSED`，并产生 `task.paused` / `task.resumed` 事件。

## 6. 可观测性 {#observability}

```python
metrics = await integration.collect_metrics()       # 结构化快照字典
prometheus_text = await integration.render_metrics()  # Prometheus 文本
```

- 入站：receive/ack 计数、查询重复命中、按原因的拒绝与死信、persist/ack 延迟直方图、未确认数；
- 出站：每目标 pending/inflight/acked/dead、发布延迟、目标错误码、事件游标滞后（lag）；
- 注册：心跳年龄、资源快照年龄、注册失败分类、能力变更次数；
- 执行协调：活动/过期租约、待续期数、待确认检查点数与各类主动上报计数；
- 结构化日志统一通过 `log_with_context` 输出，按场景携带 `task_id` / `message_id` / `event_id` / `target_id` / `instance_id` / `assignment_id` / `execution_id` 等字段，不记录凭证与宿主路径；出站按批次告警、终态/死信单次告警，避免重试风暴刷屏。

## 7. 验证与验收 {#verification}

在 NeoTask 源码仓库内可运行完整验证：

```bash
# 1.x 全量与 2.0 单元/集成测试
PYTHONPATH=src pytest tests/ -q

# 仅 v2.0 相关
PYTHONPATH=src pytest tests/unit/test_flow_*.py tests/integration/test_flow_*.py -q

# 混合传输与降级示例
PYTHONPATH=src python examples/40_flow_mixed_transport.py
PYTHONPATH=src python examples/41_flow_port_resilience.py
```

- 混沌恢复：提交前/提交后 ACK 前崩溃、发布后 ACK 前崩溃回收、单端口故障降级矩阵见 `tests/integration/test_flow_resilience.py`；
- 性能：未启用 2.0 时不导入 `neotask.flow`、不创建流组件，入站积压与出站批量排空见 `tests/integration/test_flow_performance.py`；
- 真实 NeoFlow 联调（Postgres + Redis 7+）见 [NeoFlow 联调说明](./neoflow-integration.md#verification)；已覆盖成功/取消、Lease 续期、Checkpoint/Inventory 上报与任务级 pause-resume（`tests/integration/test_flow_neoflow_e2e.py`，5 例）。

## 8. 回退到 1.x {#rollback}

- 2.0 没有修改 1.x 核心表结构；新增的 `flow_outbound_deliveries` / `flow_outbound_cursors` 表与 Redis 键族在 1.x 中会被忽略，不会污染任务数据；
- 移除 `FlowIntegration.attach(...)` 或降级包版本后，不再启动任何 flow 后台组件；
- 已投递到外部系统的数据不会回滚，回退前请确认没有在途 Assignment 或先等待其终态；
- 注意 v2.0 创建的任务可能在 `data.__helpenx__` 携带平台元数据，1.x 读取该任务时会原样保留；
- 混合部署或从 2.x 回退到 1.x 前，必须先排空或迁移处于 `PAUSED` 状态及 flow 执行中的任务；1.x 不会接管这些任务。

## 9. 已知边界 {#known-boundaries}

- DAG 拆解、任务下发、放置策略与状态推进属于 NeoFlow 控制面，不在 NeoTask 内置；
- 全链路至少一次语义，不承诺 exactly-once；重复由 `event_id` / `task_id` / 状态机幂等收敛；
- SQLite 仅支持单节点执行与单写入者；多节点共享执行需要 Redis；
- Redis Streams 适配器需要 Redis 7+；v1.13 的 Redis 队列/锁/多进程仍可使用原有 Redis 配置；
- 沙箱策略当前 fail-closed，沙箱能力由可选伴随组件 `neotask-sandbox` 提供；
- Webhook `Content-Encoding: gzip` 协商在 {{v2.version}} 默认不开启。

## 注意事项与建议

- 生产环境当前仍建议使用 {{v1.version}} 稳定版；{{v2.version}} 仅用于验证执行面接入与收集反馈，升级前先在预发环境验证。
- 如果只使用基础任务队列能力，无需升级到 2.0；`TaskPool` / `TaskScheduler` 的公开行为与性能路径保持不变。
- 使用 `neotask[flow]` 时确认入站为 SQLite / Redis、出站已启用持久化事件；不要依赖尚未稳定冻结的 RC 默认值。
- 更多字段与语义见 [执行面配置参考](./configuration.md)、[投递语义与三端口模型](./delivery-semantics.md)、[端口协议与错误码](./ports-and-errors.md) 与 [NeoFlow 执行面接入](./neoflow-integration.md)。
