---
title: "投递语义与三端口模型（2.0）"
description: "NeoTask 2.0 执行面的不变量、入站信封与崩溃窗口、控制消息、出站 Delivery State 状态机、重试分类、部署模式与已确认决策 D1–D11。"
slug: /flow-delivery-semantics
sidebar_label: "投递语义与三端口"
sidebar_position: 2
---

> 状态：**{{v2.version}} 预发布（已发布 PyPI）**
>
> 本页对应 {{v2.version}} 已实现的执行面语义：三端口 + `ExecutionChannel` 主动端口、Redis Streams 与 HTTPS Webhook 适配器、多目标出站、任务级暂停/恢复、可观测性、混沌 / 性能验证。升级与安装见 [2.0 升级指南](./upgrade-guide.md)。

执行面接入要解决的核心问题是：**任务只执行一次、事件至少送达一次、状态不因崩溃或重派错乱**。2.0 用三端口把传输细节与核心调度解耦，并用一组不变量约束入站、出站与注册行为。接入方式见 [NeoFlow 执行面接入](./neoflow-integration.md)。

## 三端口模型 {#three-ports}

端口均为 `@runtime_checkable` 的 `Protocol`，传输无关；{{v2.version}} 提供 Redis Streams 适配器（入站/出站/注册/执行协调）与 HTTPS Webhook 适配器（出站与注册），四个端口可以混合使用不同传输。

| 端口 | 方向 | 关键方法 | 说明 |
| --- | --- | --- | --- |
| `TaskSource` | 入站 | `start` / `stop` / `receive` / `ack` / `retry` / `dead_letter` / `list_dead_letters` / `replay_dead_letter` | 接收任务与控制消息；提供死信查询与重放 |
| `EventSink` | 出站 | `start` / `stop` / `publish(events, target_id)` | 批量发布事件，返回 `PublishResult` |
| `EventSource` | 出站 | `list_after(after_sequence, limit)` / `latest_sequence()` | 可合并的事件源：核心 EventStore 或沙箱独立事件流（D5） |
| `InstanceRegistry` | 注册 | `start` / `stop` / `report(payload)` | 上报能力、资源、用量与心跳 |
| `ExecutionChannel` | 主动上报 | `publish_lease_renewal` / `publish_checkpoint` / `publish_inventory` / `receive_responses` / `ack_response` / `dead_letter_response` | Lease 续期、Checkpoint 与 Inventory 上报及响应回执 |

核心 DTO：

| 类型 | 字段要点 |
| --- | --- |
| `SourceMessage` | `delivery_id`、`body`、`redelivered` |
| `OutboundEvent` | `event_id`、`sequence`、`event_type`、`task_id`、`data`、`timestamp`、`node_id`、`schema_version`，以及可选 `execution_id` / `sandbox_id` / `workspace_id` / `assignment_id` / `assignment_generation` |
| `PublishResult` | `acked_event_ids`、`retryable`、`permanent` |
| `DeliveryRecord` | 投递状态、尝试次数、下次重试、租约与最近错误 |
| `RegistrationPayload` | 实例身份、能力、资源、用量与状态 |

## 不变量 {#invariants}

| 不变量 | 含义 |
| --- | --- |
| 先持久化，后 ACK | 任务持久化接收（任务 + 入队 [+ `task.created` 事件]）完成后才确认消息；ACK 不等于执行完成，执行期不占消息租约 |
| 终态唯一 | 状态 CAS 先于事件写入；重复或并发终态只有一方成功，失败方不写事件 |
| 事件源唯一 | 出站事实来源是可靠持久化事件（EventStore）；传输层只是转发器 |
| 投递状态独立 | 每目标独立的 Delivery State 与消费者位点分离，一个目标死信不影响其他目标 |
| 顺序按任务 | 同一任务事件带单调 `sequence`；跨任务不保证全局顺序 |
| 三层分离 | Capability（能执行什么）、Resource（还剩多少）、Usage（已用多少）分开上报，不混为一个状态 |
| 端口隔离 | 入站、出站、注册、执行协调互不阻塞；单端口故障或降级不拖垮其他端口 |
| 主动协调 | 租约约 2/3 有效期续期；Checkpoint 保存后上报并重试至确认；Inventory 覆盖活动与窗口内终态任务 |

## 入站语义 {#inbound}

### 信封与消息类型

通用 C1 信封字段：`message_id`、`message_type`、`schema_version=1`、`sent_at`、`trace_id`、`partition_key`、`idempotency_key`。

- 任务提交：`task.submit`；控制消息：`control.cancel`、`control.pause`、`control.resume`。
- `task_id` 同时作为分区键，保证同一任务的消息顺序。
- `task.submit` 的 JSON 映射到 `TaskPool.submit` 参数：`task_id`、`data`（JSON 字符串）、`priority`（0–3）、`ttl`、`task_group`（映射为 `group`）、`task_type`、`batch_id`、`tags`、`metadata`、`max_retries` / `retry_delay`、`retry_backoff` / `retry_max_delay`（映射为 `RetryPolicy`）、`parent_task_id` / `parent_trigger`、`max_cost` / `max_tokens`、`executor_options`、`idempotency_key`。
- 只读字段被忽略；`delay` 不支持。

### 崩溃窗口

| 崩溃点 | 消息行为 | 本地状态 | 结果 |
| --- | --- | --- | --- |
| 校验后、提交前 | 重投 | 无任务 | 重新接收 |
| 提交中 | 事务回滚或提交；未提交则重投 | 无或完整任务 | 原子，不出现半任务 |
| 提交后、ACK 前 | 重投 | 任务已存在 | 查重后 ACK，不重复创建 |
| 执行中 | 不重投（已 ACK） | `pending` / `running` / `waiting` | SQLite 恢复本机已退出的 `running`；Redis 依赖共享队列与心跳；Memory 不承诺 |
| 终态提交中 | 不重投 | 原子终态 + 事件 | 不会出现“状态已变但事件缺失” |
| 终态后、出站前 | 不重投 | 事件在 EventStore | 出站转发器补发 |

### 失败分类

| 失败 | 处理 | 是否 ACK |
| --- | --- | --- |
| 信封 / 字段非法、版本不支持 | 入站死信 | ACK（避免毒消息循环） |
| 容量拒绝、存储暂时不可用 | 退避重试；超限入死信 | 不 ACK |
| 同键不同参数 | 幂等冲突，记录审计 | ACK |
| Handler 抛异常 | 本地按既有策略重试或转 `failed` | 已 ACK（入站阶段已确认） |
| 等待人工信号 | 本地 `waiting`，释放槽位 | 已 ACK |
| 本地重试排期 | 持久化 `pending` + 延迟队列 | 已 ACK |

原则：业务失败是任务级事件，不是消息 nack；消息级失败只包括“无法交付给执行面”的情况。

### 控制消息

- `control.cancel`：仅对 `pending` / `running` / `waiting` 生效，语义与 `pool.cancel()` 一致；终态任务重复投递返回成功并对齐状态，不产生副作用。
- `control.pause` / `control.resume`：携带 `task_id` 时走任务级语义，将任务持久化为 `PAUSED`、确保可恢复检查点并中断当前执行，恢复时注入最近检查点、回到 `PENDING` 并按内部高优先级重新入队；省略 `task_id` 时为实例级队列暂停/恢复，只影响本地拉取与准入，不取消在途任务。任务级控制按 `assignment_id + fencing_token` 校验代次。
- 幂等键为 `message_id`；重复投递不重复执行。
- 单任务控制消息早到（任务尚不存在）：有界退避重试（默认最多 5 次、窗口 60 秒），超过上限进入控制死信并告警（`CONTROL_UNKNOWN_TASK`），不预写 tombstone。
- 不支持的控制消息 ACK 后告警（`CONTROL_UNSUPPORTED`），不重投。

```mermaid
stateDiagram-v2
  state "接收消息" as Received
  state "校验信封与版本" as Validating
  state "入站死信" as Dead
  state "退避重试" as Retrying
  state "落库（任务 + 入队 + 事件）" as Persisted
  state "已确认（ACK）" as Acked
  state "执行与终态 CAS" as Running
  state "EventReporter 出站" as Reporting
  [*] --> Received
  Received --> Validating
  Validating --> Dead: SCHEMA_INVALID / UNSUPPORTED_VERSION
  Validating --> Retrying: CAPACITY_REJECTED / 存储不可用
  Retrying --> Received: 退避后重投
  Retrying --> Dead: INBOUND_RETRY_EXHAUSTED
  Validating --> Persisted
  Persisted --> Acked
  Acked --> Running
  Running --> Reporting
```

### 背压与死信

- 入站并发与预取有界；达到上限时暂停消费或降低预取，不无界占用内存。
- 死信终止码：`SCHEMA_INVALID`、`UNSUPPORTED_VERSION`、`CAPACITY_REJECTED`、`INBOUND_RETRY_EXHAUSTED`、`CONTROL_UNKNOWN_TASK`。
- `IDEMPOTENCY_CONFLICT` 只记录审计，不重放；`CONTROL_UNSUPPORTED` ACK 后告警，不进死信。
- 死信可查询、可重放；重放必须重新走完整校验与去重。

## 出站与投递状态 {#outbound}

### Outbox / 事件源与 Publisher 分离

可靠持久化事件（EventStore）是出站的事实来源：任务状态变更与事件在同一事务写入。`EventReporter` 作为转发器扫描事件源，先写 Delivery State 再调用 `EventSink.publish`。

- 源已持久化，转发器可以滞后，但不得丢源。
- 终态事件不得因队列满被静默丢弃。
- `EventReporter` 读取 `EventStore` 与 `EventSource`（D5：沙箱伴随组件的独立持久化事件流），在报告层合并多来源，核心 EventStore 保持 task-only。

### Delivery State

| 字段 | 说明 |
| --- | --- |
| `target_id` | 目标（控制面实例、Webhook、MQ topic） |
| `event_id` | EventStore 事件 ID；与 target 组成唯一键 |
| `task_id` / `sequence` | 关联与排序 |
| `state` | `PENDING` / `INFLIGHT` / `ACKED` / `DEAD` |
| `attempt` | 已尝试次数 |
| `next_retry_at` | 下次重试时刻 |
| `lease_owner` / `lease_expires_at` | 多进程转发租约 |
| `last_error` | 最近一次失败原因（结构化） |
| `created_at` / `updated_at` / `acked_at` | 生命周期 |

状态机：

```text
PENDING → INFLIGHT → ACKED
   ↑          │
   │          ├─ retryable error → PENDING（退避）
   │          └─ permanent error / max attempts → DEAD
   └─ lease expired / relay crash
```

- 转发器领取时写 `INFLIGHT` + 租约；租约过期后可被其他转发器接管（D7：默认 `lease_ttl=30s`）。
- 只有目标确认后才写 `ACKED`；确认失败不得提前标记。
- `DEAD` 可查询、可手工重放；重放回到 `PENDING` 并保留原 `event_id`。
- 接收方按 `event_id` 去重，并按 `task_id` + 状态机推进，重复或乱序事件不得回退状态；发现序号倒退时丢弃并告警。

### 批量、重试与错误分类

默认值（D10，可按目标配置）：批量 `batch_max_events=50`、`batch_max_bytes=1 MiB`、`flush_interval=1.0s`（达到任一批量或间隔即发送，终态事件可立即刷新）；2.0.0 默认不启用压缩，保留 `Content-Encoding: gzip` 协商。重试 `base_delay=1.0s`、指数 ×2、`max_delay=60s`、`max_attempts=10`、±20% 抖动。

| 类别 | 错误码 | 处理 |
| --- | --- | --- |
| 可重试 | `TARGET_NETWORK_ERROR`、`TARGET_TIMEOUT`、`TARGET_RATE_LIMITED`、`TARGET_SERVER_ERROR` | 指数退避，耗尽后 `DEAD` 并写 `DELIVERY_MAX_ATTEMPTS` |
| 永久失败 | `TARGET_AUTH_ERROR`、`TARGET_CLIENT_ERROR`、`TARGET_REDIRECT_REJECTED`、`TARGET_TLS_ERROR`、`DELIVERY_MAX_ATTEMPTS` | 直接 `DEAD` 并告警 |

### 事件范围

| 级别 | 事件 |
| --- | --- |
| 必投 | `task.created`、`started`、`completed`、`failed`、`cancelled`、`retry`、`status_changed`、`waiting`、`signal_received`、`signal_reverted`、`deleted`、`reclaimed` |
| 尽力而为 | `checkpointed`、`cost_reported`（成本已随终态事件携带） |
| 可节流 / 关闭 | `progress`（不作为可靠上报范围） |

### 已确认决策（D1–D11）

| 编号 | 决策 |
| --- | --- |
| D1 | 先持久化再 ACK；ACK 不等于完成，执行期不占消息租约 |
| D2 | 入站首个适配器为 Redis Stream（消费组 + PEL + XACK），端口保持传输无关 |
| D3 | 出站适配器包含 HTTPS webhook（TLS 校验、防 SSRF、凭证不入载荷）与 Redis Streams，可混合使用 |
| D4 | 控制消息早到：有界退避（默认最多 5 次 / 60 秒）+ 控制死信（`CONTROL_UNKNOWN_TASK`），不预写 tombstone |
| D5 | 沙箱事件采用方案 A：伴随组件独立持久化事件流经 `EventSource` 并入 `EventReporter`，核心 EventStore 保持 task-only |
| D6 | `task.reclaimed` 纳入 EventStore 持久化生命周期集合（与状态同事务，只增不改；未启用 EventStore 的 1.x 行为不变） |
| D7 | 多进程转发按 `target_id` 分片，复用 Redis 锁原语 + fence，默认租约 30 秒；SQLite 单写入者单转发器 |
| D8 | 多节点共享执行要求共享 Redis；SQLite 仅单节点；Memory 仅进程内 / 测试 |
| D9 | `pause` / `resume` 同时支持实例级与任务级：携带 `task_id` 时任务进入非终态 `PAUSED`，省略时为实例级队列暂停/恢复 |
| D10 | 批量、压缩与重试默认值见上表 |
| D11 | `data.__helpenx__.assignment_id`（1–255 字符）与 `assignment_generation`（int ≥ 1）成对出现；出站事件信封与结果视图原样回传，控制面拒绝旧代次；本地仍按 `task_id` 唯一 |

### 安全边界

- HTTPS 出站校验证书与主机名；受宿主出口策略约束，防 SSRF。
- 认证凭证按目标最小化，不进入事件负载；不传输容器 ID、挂载路径或宿主凭证。
- 控制面应对上报做鉴权与重放保护，`event_id` 去重窗口覆盖最大重试周期。

## 注册：能力、资源与心跳 {#registration}

`RegistryReporter` 通过 `InstanceRegistry` 上报注册信息与心跳：

- **Capability**：可执行的 `task_type` 与调度能力声明（例如本实例支持的能力列表）。
- **Resource**：可分配的资源画像（CPU / 内存等）。`collect_resources=True` 时采集，`psutil` 缺失时忽略资源字段而不阻塞注册。
- **Usage**：已占用 / 已提交的用量，与 Resource 分开上报。
- **心跳**：启动注册 + 周期心跳，停机发送 `draining` / `stopped`。注册带 TTL（`RegistryConfig.resources_ttl_seconds`，默认 30 秒）；心跳续期注册有效期，避免控制面误判失联。

## 执行协调主动端口 {#execution}

`ExecutionReporter` 通过 `ExecutionChannel` 主动上报（NeoFlow Redis Streams 的 `NeoFlowExecutionChannel` 已实现，`ExecutionConfig` 可配置周期与批大小）：

| 上报 | 触发与重试 | 说明 |
| --- | --- | --- |
| Lease 续期 | 本地任务租约有效期约 2/3 处发送；重试使用新信封 `message_id`、保持同一 `renewal_id` | 响应拒绝或租约过期时更新本地状态并告警；`PAUSED` 任务继续续期 |
| Checkpoint 上报 | 保存新检查点版本后上报 `execution.checkpoint.persisted`，确认前按周期重试 | `message_id` 作为 `report_id`；确认后推进已上报版本 |
| Inventory 上报 | 启动后立即上报一次，之后按 `inventory_interval_seconds` 周期上报 | 包含 `PENDING / RUNNING / WAITING / PAUSED` 以及窗口内终态任务 |

`ExecutionReporter` 在组件生命周期内与 `TaskConsumer` / `EventReporter` / `RegistryReporter` 一起启动与停止；响应处理失败按通道契约记录或进入对应死信，不影响本地任务执行。字段与默认值见 [执行面配置参考](./configuration.md#config-models)。

## 多目标出站与混合传输 {#mixed-transport}

- `FlowConfig.outbound` 是主目标，`extra_outbounds` 追加更多目标且 `target_id` 必须唯一；每个目标拥有独立 `EventReporter`、Delivery State 与死信空间，单目标故障不影响其他目标与本地执行。
- 端口之间没有传输绑定：入站可使用 Redis Streams，出站与注册可使用 HTTPS Webhook，执行协调可使用 NeoFlow Redis Streams 或其他 `ExecutionChannel` 实现。
- HTTPS Webhook 默认只允许 HTTPS，校验证书链与主机名，拒绝私网/回环/链路本地/保留/组播地址并在 DNS 解析后固定到已校验地址，不自动跟随 3xx，凭证仅放请求头。详见 [NeoFlow 执行面接入](./neoflow-integration.md#adapters)。

## 部署模式 {#deployment}

D8 明确不同存储后端的部署边界：

| 模式 | 存储 | 入站去重 | 跨节点重复执行 | 节点死亡 |
| --- | --- | --- | --- | --- |
| 共享存储 | Redis | 共享唯一键 | 共享锁 + fence | 任务仍在共享队列，控制面重派 |
| 本地存储 | SQLite | 本地唯一键 | 单节点运行；重派依赖 assignment generation | 控制面心跳过期后重派 |
| 进程内 | Memory | 仅进程内 | 不承诺 | 仅用于测试 / 单进程 |

## 注意事项与建议

- {{v2.version}} 为预发布版本：生产环境请继续使用 {{v1.version}} 稳定版；RC 默认值与边界可能根据反馈调整。
- Handler 必须幂等：重派与原节点恢复可能造成重复执行；fence 与 assignment generation 只拒绝旧结果覆盖，不回滚副作用。
- 出站至少一次：接收方按 `event_id` 去重；状态推进按 `task_id` + 单调 `sequence`，不要依赖到达顺序。
- 控制命令按 `assignment_id + fencing_token` 校验；任务级暂停/恢复作用于单个任务并持久化 `PAUSED`，省略 `task_id` 的实例级暂停/恢复只影响本地拉取与准入。
- 详细字段、默认值与错误码见 [执行面配置参考](./configuration.md) 与 [端口协议与错误码](./ports-and-errors.md)；安全与回退见 [2.0 升级指南](./upgrade-guide.md)。
