---
title: "执行面配置参考（2.0）"
description: "NeoTask 2.0 执行面接入的 FlowConfig、InboundConfig、OutboundConfig、RegistryConfig 与 NeoFlowAdapterConfig 字段、默认值、校验规则与生命周期钩子。"
slug: /flow-configuration
sidebar_label: "执行面配置参考"
sidebar_position: 3
---

> 状态：**2.0 开发中（未发布 PyPI）**
>
> 2.x 分支已实现本页所述的配置模型与默认值；版本号尚未升级为 2.x，安装包未发布。字段与默认值仍可能调整。

## 安装与依赖 {#installation}

2.x 分支在 `pyproject.toml` 中为执行面接入新增可选依赖 extra：

```bash
# 2.x 分支源码/发行包使用（PyPI 尚未发布 2.0）
pip install "neotask[flow]"
```

| 项 | 说明 |
| --- | --- |
| extra 名称 | `neotask[flow]`，依赖 `redis>=4.5.0,<8` |
| 组合 extra | `full` 包含 `ui,redis,sqlite,monitor,color,metrics,flow` |
| 模块入口 | `neotask.flow`（适配器在 `neotask.flow.adapters`）；**不从** `neotask/__init__.py` 导出 |
| 零开销 | 未调用 `FlowIntegration.attach` 时不启动任何后台循环、不建立 Redis 连接 |

## 启用约束与生命周期 {#lifecycle}

入口为 `FlowIntegration.attach(pool_or_scheduler, FlowConfig(...))`：

| 约束 | 行为 |
| --- | --- |
| 支持对象 | 仅 `TaskPool` 或 `TaskScheduler`；`TaskEngine` 不支持（E3） |
| 调用时机 | 必须在 `pool.start()` 之前 attach；运行中或重复 attach 抛 `RuntimeError` |
| 空配置 | `FlowConfig` 的 `inbound` / `outbound` / `registry` 全为 `None` 时抛 `ValueError` |
| 入站存储 | 仅支持 SQLite / Redis；`memory` 抛 `ValueError` |
| 出站事件存储 | 默认要求 `EventStoreConfig.enabled=True`（E6 fail-fast，不做降级） |
| 注册后端 | 无存储后端限制 |
| 资源采集 | `collect_resources=True` 且缺少 `psutil` 时忽略 resources 字段，不阻塞注册 |
| 端口校验 | attach 时校验端口方法齐备：入站需 `start/stop/receive/ack/retry/dead_letter/list_dead_letters/replay_dead_letter`，出站 sink 需 `start/stop/publish`，注册需 `start/stop/report` |

生命周期钩子（E4）：`TaskPool.add_pool_component(component)` 提供三阶段钩子 `on_start`、`on_shutdown_begin`、`on_stop`；按注册顺序启动、逆序停止。`FlowIntegration` 作为组件挂载：

1. `on_start`：启动物理端口，再构建并启动 `TaskConsumer`、`EventReporter`、`RegistryReporter`；任一步失败执行回滚。
2. `on_shutdown_begin`：通知开始停机。
3. `on_stop`：按与启动相反的顺序停止各组件与端口。

Delivery State 仓储按 `TaskPool` 存储类型自动选择：

| TaskPool 存储 | Delivery 仓储 |
| --- | --- |
| Memory | `MemoryOutboundDeliveryRepository`（测试 / 单进程） |
| SQLite | `SQLiteOutboundDeliveryRepository`（与任务同库） |
| Redis | `RedisOutboundDeliveryRepository`（独立键族 + 原子领取 Lua） |

## 配置模型 {#config-models}

### FlowConfig

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `inbound` | `InboundConfig \| None` | `None` | 入站任务与控制消息 |
| `outbound` | `OutboundConfig \| None` | `None` | 出站事件上报 |
| `registry` | `RegistryConfig \| None` | `None` | 实例注册与心跳 |

三者至少启用一个，全为 `None` 抛 `ValueError`。

### InboundConfig

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `source` | 必填 | `TaskSource` 实现 |
| `batch_size` | `10` | 单次 `receive` 最多拉取消息数 |
| `block_seconds` | `1.0` | 拉取阻塞时长；联调示例压到 `0.1` 降低延迟 |
| `control_retry_max_attempts` | `5` | 单任务控制消息早到的最大退避次数（D4） |
| `control_retry_window_seconds` | `60.0` | 控制消息早到的重试窗口（D4） |

### OutboundConfig

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `sink` | 必填 | `EventSink` 实现 |
| `target_id` | `"neoflow"` | 目标标识；Delivery State 唯一键的一部分 |
| `batch_max_events` | `50` | 单批最多事件数（D10） |
| `batch_max_bytes` | `1_048_576` | 单批字节上限 1 MiB（D10） |
| `flush_interval_seconds` | `1.0` | 批量刷新间隔（D10） |
| `retry_base_delay` | `1.0` | 指数退避基础延迟（秒） |
| `retry_max_delay` | `60.0` | 退避上限（秒） |
| `retry_max_attempts` | `10` | 最大尝试次数，耗尽写 `DELIVERY_MAX_ATTEMPTS` |
| `retry_jitter` | `0.2` | ±20% 抖动 |
| `relay_lease_ttl` | `30.0` | 多进程转发租约 TTL（D7） |
| `poll_interval` | `0.5` | 扫描事件源间隔 |
| `extra_sources` | `()` | 额外 `EventSource`（如沙箱独立事件流，D5） |

### RegistryConfig

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `transport` | 必填 | `InstanceRegistry` 实现 |
| `instance_id` | `None` | 实例 ID；缺省时由实现生成 |
| `heartbeat_interval_seconds` | `10.0` | 心跳间隔 |
| `resources_ttl_seconds` | `30.0` | 注册与资源信息有效期 |
| `task_capabilities` | `()` | 声明的任务能力列表 |
| `labels` | `{}` | 实例标签 |
| `collect_resources` | `True` | 是否采集本机资源画像 |

## NeoFlow 适配器配置 {#neoflow-adapter}

`NeoFlowAdapter(NeoFlowAdapterConfig(...))` 一次构造 `task_source`、`event_sink`、`instance_registry` 三个端口，共享同一 Redis Streams 传输并以引用计数启停。

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `redis_url` | 必填 | Redis 连接串；不能为空，否则 `ValueError` |
| `worker_instance_id` | 必填 | Worker 实例标识；不能为空，否则 `ValueError`；用于主题 `out:execution.assign.<worker_instance_id>` 等 |
| `capability_types` | 必填 | 可执行的任务能力类型列表（如 `["noop"]`）；不能为空，否则 `ValueError` |
| `worker_id` | 空 → `worker_instance_id` | Worker 标识 |
| `neotask_instance_id` | 空 → `worker_instance_id` | NeoTask 实例标识；用于出站 `message_id` |
| `agent_id` | `"neotask"` | Agent 标识；需与工作流节点 `agent` 对齐 |
| `agent_version` | `"1.0.0"` | Agent 版本 |
| `runtime_version` | 空 → `neotask.__version__` | 上报的运行时版本 |
| `contract_version` | `protocol.CONTRACT_VERSION` | 共享契约版本（与 Shared Contracts 0.4.0 对齐） |
| `prefix` | `"neoflow"` | NeoFlow Redis Stream 前缀 |
| `environment` | `"development"` | NeoFlow 环境名 |
| `consumer_group` | `None` | 入站消费组；缺省由适配器生成 |
| `consumer_name` | `None` | 入站消费者名；缺省由适配器生成 |
| `max_stream_len` | `10000` | Stream 最大长度裁剪阈值 |
| `max_connections` | `16` | Redis 连接池上限 |
| `claim_idle_ms` | `30000` | 认领空闲待处理消息的阈值 |
| `sandbox_support` | `None` | 沙箱能力声明；当前沙箱策略 fail-closed |
| `metadata` | `{}` | 附加注册元数据 |
| `registration_expires_seconds` | `None` | 注册过期时间；缺省由控制面/协议决定 |
| `advertised_replay_safety` | `None` | 对外声明的重放安全性 |

## 最小接入示例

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

pool.start()  # attach 必须在 start 之前
```

消息主题、入站校验与联调命令见 [NeoFlow 执行面接入](./neoflow-integration.md)。

## 注意事项与建议

- 2.0 尚未发布到 PyPI：不要把 `neotask[flow]` 写入生产依赖，也不要依赖当前默认值不会变化。
- attach 必须在 `pool.start()` 前完成；attach 之后修改 `FlowConfig` 不会重新生效。
- 入站要求 SQLite / Redis；若使用 Memory 仅可用于不含入站的本地调试，且不承诺崩溃恢复。
- 出站默认要求开启持久化事件；`durable_events=True` 在 SQLite 下写入开销明显，按吞吐需求评估。
- 多节点共享执行必须使用 Redis（D8）；SQLite 单节点场景下控制面重派依赖 `assignment_generation`。
- 其他 `TaskPoolConfig` / `SchedulerConfig` 字段见 [配置参考](../start/configuration.md)。
