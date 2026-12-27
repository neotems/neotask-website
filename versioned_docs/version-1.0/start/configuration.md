---
title: "配置参考"
description: "TaskPoolConfig 与 SchedulerConfig 的字段、默认值、生效范围和常用配置档位。"
slug: /configuration
sidebar_label: "配置参考"
sidebar_position: 2
---

NeoTask 的配置由两个数据类提供：`TaskPoolConfig`（即时任务）与 `SchedulerConfig`（延时与周期任务）。所有字段都有默认值，直接实例化即可运行。

```python
from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig(
    storage_type="redis",
    redis_url="redis://127.0.0.1:6379/0",
    lock_type="redis",       # 手工构造时必须显式设置；redis() 工厂会自动设置
    worker_concurrency=20,
    task_timeout=60,
    max_retries=3,
)
pool = TaskPool(executor=handle, config=config)
```

## 使用场景

- 首次配置 `TaskPoolConfig` 或 `SchedulerConfig` 时查阅字段、默认值与生效范围。
- 在本地开发、单机持久化、多节点共享队列与低延迟时间轮等常用档位之间选型。
- 配置分组限流（1.5）与持久化事件（1.6）时确认各字段含义。
- 配置 1.14 的 Blackboard 容量上限（`blackboard_max_entries`）与 SQLite 组提交（`sqlite_group_commit*`）时确认默认值与生效范围。
- 排查配置冲突（如启用事件存储时 `running_persist_delay` 必须为 0），或手工构造 Redis 配置时确认 `lock_type`。

## TaskPoolConfig

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `storage_type` | `"memory"` | `memory` / `sqlite` / `redis` |
| `sqlite_path` | `"/data/neotask.db"` | SQLite 数据库路径 |
| `sqlite_group_commit` | `False` | 1.14 SQLite 组提交开关（默认关闭）；开启后并发 `run_transaction` 合并提交，失败整批回滚并按序逐条重放，详见 [SQLite 组提交](../reliability/sqlite-group-commit.md) |
| `sqlite_group_commit_max_batch` | `16` | 1.14 单批最多合并事务数；必须为正整数，非法值抛 `ValueError` |
| `sqlite_group_commit_window_ms` | `1.0` | 1.14 合并窗口（毫秒）；非负有限数，`0` 立即提交 |
| `redis_url` | `None` | Redis 连接串；使用 Redis 时必填 |
| `executor_type` | `ExecutorType.ASYNC` | 内置枚举，或 1.8 注册的自定义执行器名称 |
| `executor_options` | `{}` | 1.8 构造期不透明选项，原样交给执行器工厂；内置执行器忽略 |
| `max_workers` | `10` | 执行器内部线程/进程数，取决于执行器实现 |
| `worker_concurrency` | `10` | 同时执行的任务数 |
| `prefetch_size` | `20` | 每次预取任务数；同时决定本地队列容量（5 倍） |
| `task_timeout` | `None` | 单任务执行超时（秒），默认不限制 |
| `queue_max_size` | `10000` | 队列上限，满时提交抛出 `QueueFullError` |
| `priority_levels` | `4` | 优先级级数，当前实现固定为四级 |
| `event_queue_max_size` | `None` | 待处理事件队列上限；`None` 表示无界 |
| `event_overflow_policy` | `"drop"` | 队列满时的策略；当前仅支持丢弃新事件 |
| `event_slow_handler_threshold` | `1.0` | 单个事件回调超过该秒数时计数并告警 |
| `lock_type` | `"memory"` | `memory` / `redis`；`TaskPoolConfig.redis()` 会自动设为 `redis` |
| `lock_timeout` | `30` | 任务锁 TTL（秒） |
| `enable_metrics` | `True` | 采集任务指标 |
| `enable_health_check` | `True` | 启用存储、队列、系统健康检查 |
| `enable_reporter` | `False` | 每 60 秒输出一次控制台指标摘要 |
| `max_retries` | `3` | 失败后的自动重试次数 |
| `retry_delay` | `1.0` | 重试延迟基数；默认线性 `retry_delay × n`，1.11 起可用任务级 `RetryPolicy` 覆盖退避方式与上限 |
| `enable_checkpoint` | `True` | 启用断点续跑；关闭后 checkpoint 仓储不创建，相关 API 返回 0 / `False` |
| `checkpoint_keep_versions` | `5` | 单个任务保留的 checkpoint 版本数；0 表示不保留 |
| `blackboard_max_entries` | `None` | 1.14 Blackboard 全局条目上限（跨全部 scope 的 LRU 淘汰）；`None` 不限制，正整数生效，非法值抛 `ValueError`；自动创建的 Memory / SQLite / Redis 后端使用该值 |
| `enable_prefetch` | `True` | 启用批量预取 |
| `prefetch_min_threshold` | `5` | 当前版本未生效，阈值由 `prefetch_size` 推导 |
| `enable_terminal_cleanup` | `True` | 周期清理成功、失败与取消的终态任务 |
| `terminal_cleanup_interval` | `60.0` | 终态清理扫描间隔（秒）；≤ 0 时不启动 |
| `terminal_retention_seconds` | `0` | 终态保留时长；0 表示使用任务自身 `ttl` |
| `enable_reclaimer` | `True` | Redis 模式下启用任务回收器；关闭后不创建 |
| `enable_heartbeat` | `True` | Redis 模式下启用节点心跳；关闭后不创建 |
| `drain_delayed_on_shutdown` | `False` | 停机时把未到期延时任务立即转入优先队列并等待执行 |
| `reclaimer_interval` | `30.0` | Redis 模式下回收器扫描间隔（秒） |
| `heartbeat_interval` | `5` | Redis 模式下心跳间隔（秒） |
| `heartbeat_timeout` | `20` | 节点心跳超时（秒） |
| `enable_dead_letter` | `True` | Redis 模式下启用死信队列 |
| `dead_letter_max_size` | `10000` | 死信队列容量 |
| `dead_letter_ttl` | `604800` | 死信保留时间（秒，默认 7 天） |
| `group_limits` | `{}` | 分组准入上限：`{组名: GroupLimit}`；空表示不限流 |
| `group_limit_default` | `None` | 未登记分组的默认上限；`None` 表示不限流 |
| `strict_groups` | `False` | 为 `True` 时提交未登记分组抛 `UnknownGroupError` |
| `rate_limit_defer_interval` | `0.05` | 未准入任务的重新入队延迟（秒） |
| `waiting_timeout` | `None` | 等待信号的默认超时（秒）；`None` 表示不超时 |
| `waiting_scan_interval` | `30.0` | 等待超时扫描间隔（秒）；≤ 0 关闭扫描 |
| `idempotency_ttl` | `86400` | 幂等记录保留秒数，与任务 TTL 解耦 |
| `metadata_index_keys` | `[]` | 可索引 `metadata` 键白名单；未登记键查询抛 `UnsupportedQueryError` |
| `error_traceback_max_bytes` | `4096` | 失败堆栈写入 `error_info` 的字节上限；0 表示不记录堆栈 |
| `running_persist_delay` | `0.0` | `RUNNING` 落库延迟；开启事件存储时必须为 0 |
| `event_store` | `EventStoreConfig(enabled=False)` | 持久化事件配置，见下文与 [可靠持久化事件](../reliability/event-store.md) |
| `maintenance_enabled` | `True` | 1.9 维护类任务总开关：终态清理、等待超时扫描、事件清理 |
| `event_dispatcher_enabled` | `True` | 1.9 是否启动持久化事件消费者投递 |
| `startup_recovery_enabled` | `True` | 1.9 启动时恢复 `PENDING` 与遗留 `RUNNING` |
| `shutdown_drain_scope` | `"shared"` | 1.9 排空范围：`shared` 等待共享队列清空，`local` 只排在途任务；非法值构造时抛 `ValueError` |
| `node_id` | 主机名 | 节点标识；分布式部署时必须唯一 |

:::note

**开关在 1.0.8 起生效：**`enable_reclaimer` 与 `enable_heartbeat` 现在会直接决定是否创建回收器与心跳组件，仅在 `storage_type="redis"` 且配置了 `redis_url` 时有效。关闭心跳会同时失去节点存活视图，孤儿回收将被跳过。

:::

## SchedulerConfig

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `storage_type` | `"memory"` | 与底层 TaskPool 共用 |
| `sqlite_path` / `redis_url` | 同 TaskPoolConfig | 存储连接参数 |
| `sqlite_group_commit` / `sqlite_group_commit_max_batch` / `sqlite_group_commit_window_ms` | `False` / `16` / `1.0` | 1.14 SQLite 组提交配置，透传给内部 TaskPool |
| `blackboard_max_entries` | `None` | 1.14 Blackboard 全局条目上限，透传给内部 TaskPool |
| `worker_concurrency` | `10` | 同时执行的任务数 |
| `max_retries` / `retry_delay` | `3` / `1.0` | 失败重试策略 |
| `enable_checkpoint` / `checkpoint_keep_versions` | `True` / `5` | 断点续跑开关与版本保留数，传入内部 TaskPool |
| `event_queue_max_size` / `event_overflow_policy` | `None` / `"drop"` | 与 TaskPoolConfig 相同，传入内部 TaskPool |
| `event_slow_handler_threshold` | `1.0` | 慢事件回调告警阈值（秒） |
| `enable_persistence` | `True` | 周期任务写入 SQLite / Redis，重启后可恢复 |
| `scan_interval` | `1.0` | 调度循环扫描间隔（秒） |
| `enable_periodic_manager` | `True` | 关闭后退化为内存中的简易周期调度 |
| `enable_time_wheel` | `False` | 启用时间轮处理延时任务 |
| `time_wheel_slots` | `60` | 时间轮槽位数 |
| `time_wheel_tick` | `1.0` | 时间轮滴答间隔（秒） |
| `default_max_runs` | `None` | 周期任务默认最大执行次数 |
| `default_missed_policy` | `"skip"` | 错过执行的默认策略 |
| `group_limits` / `group_limit_default` | `{}` / `None` | 分组准入上限，透传给内部 TaskPool |
| `strict_groups` / `rate_limit_defer_interval` | `False` / `0.05` | 严格分组校验与未准入重排延迟 |
| `waiting_timeout` / `waiting_scan_interval` | `None` / `30.0` | 等待信号超时与扫描间隔 |
| `idempotency_ttl` / `metadata_index_keys` / `error_traceback_max_bytes` | `86400` / `[]` / `4096` | 1.7 幂等记录保留期、metadata 索引白名单与错误堆栈上限，透传给内部 TaskPool |
| `event_store` | `EventStoreConfig(enabled=False)` | 持久化事件配置，透传给内部 TaskPool |
| `maintenance_enabled` / `event_dispatcher_enabled` / `startup_recovery_enabled` | `True` / `True` / `True` | 1.9 维护、事件投递与启动恢复开关，透传给内部 TaskPool |
| `shutdown_drain_scope` | `"shared"` | 1.9 停机票空范围：`shared` / `local` |

:::warning

**配置只部分向下传递：**`TaskScheduler` 会把存储、`worker_concurrency`、重试、checkpoint、1.14 的 `blackboard_max_entries` 与 `sqlite_group_commit*`、进度写回、分组限流、等待超时、1.7 的幂等 / metadata 索引 / 错误堆栈字段、1.9 的维护 / 恢复 / 排空字段、1.11 的 `RetryPolicy` 任务参数、事件存储与事件总线字段传给内部 `TaskPool`，并根据存储类型设置锁类型。预取、监控、`task_timeout`、队列容量、死信等参数仍需直接构造 `TaskPool` 或修改底层配置；`SchedulerConfig` 当前没有暴露这些字段。

:::

## 分组限流（1.5）

```python
from neotask import GroupLimit, TaskPoolConfig

config = TaskPoolConfig(
    group_limits={
        "llm": GroupLimit(max_concurrency=3, rate=60, per_seconds=60),
        "email": GroupLimit(max_concurrency=8),
    },
    group_limit_default=None,
    strict_groups=False,
)
pool.submit(data, group="llm")
```

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `max_concurrency` | `None` | 同组同时执行的任务上限 |
| `rate` | `None` | 单位时间启动次数上限 |
| `per_seconds` | `1.0` | 速率窗口（秒） |
| `burst` | 等于 `rate` | 突发容量 |

两个维度同时配置时必须同时满足；都为 `None` 表示不限流。准入是非阻塞的，未准入任务带短延迟重新入队，不计入超时与重试预算。完整语义见 [分组限流与周期去重](../concepts/group-limits.md)。

## 持久化事件（1.6）

```python
from neotask import EventStoreConfig, TaskPoolConfig

config = TaskPoolConfig.sqlite("/var/lib/neotask.db")
config.event_store = EventStoreConfig(
    enabled=True,
    persist_progress=False,
    max_total_events=1_000_000,
    delivery_max_attempts=5,
)
```

`EventStoreConfig` 字段：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `False` | 总开关；关闭时不建表、不建键、无额外写入 |
| `persist_progress` | `False` | 是否持久化 `task.progress` |
| `terminal_retention_seconds` | `86400` | 生命周期事件保留期（秒） |
| `progress_retention_seconds` | `3600` | 进度事件保留期（秒） |
| `max_total_events` | `1000000` | 单节点事件总量上限 |
| `max_events_per_task` | `1000` | 单任务事件条数上限 |
| `overflow_policy` | `"reject"` | 超限策略：`reject` / `prune_terminal` |
| `prune_interval` | `60.0` | 周期清理间隔（秒）；≤ 0 关闭 |
| `prune_batch_size` | `1000` | 单批清理条数 |
| `delivery_poll_interval` | `0.5` | 消费者拉取间隔（秒） |
| `delivery_batch_size` | `100` | 单次拉取条数 |
| `delivery_max_attempts` | `5` | 单事件最大投递次数 |
| `delivery_retry_base_seconds` | `1.0` | 指数退避基数（秒） |
| `delivery_retry_max_seconds` | `300.0` | 退避上限（秒） |
| `max_dead_letters` | `10000` | 事件死信容量 |
| `dead_letter_retention_seconds` | `604800` | 死信保留期（秒） |

:::note

启用事件存储时 `running_persist_delay` 必须为 `0`（默认值即为 0），否则构造配置时抛 `ValueError`。SQLite / Redis 跨重启保留事件与消费者位点，Memory 仅进程内可重放。详见 [可靠持久化事件](../reliability/event-store.md)。

:::

## 生产配置预设（1.12） {#production-preset}

1.12 为 `TaskPoolConfig` 与 `SchedulerConfig` 增加 `production()` 工厂，作为生产环境的显式起点：

```python
from neotask import SchedulerConfig, TaskPool, TaskPoolConfig

config = TaskPoolConfig.production("sqlite", sqlite_path="/var/lib/neotask.db")
redis_config = TaskPoolConfig.production(
    "redis", redis_url="redis://127.0.0.1:6379/0"
)  # 自动 lock_type="redis"
durable = TaskPoolConfig.production(
    "sqlite", sqlite_path="/var/lib/neotask.db", durable_events=True
)
scheduler_config = SchedulerConfig.production(
    "sqlite", sqlite_path="/var/lib/neotask.db"
)

pool = TaskPool(executor=handle, config=config)
```

```python
TaskPoolConfig.production(
    storage, *, sqlite_path="/data/neotask.db", redis_url=None,
    node_id=None, durable_events=False,
)
SchedulerConfig.production(
    storage, *, sqlite_path="/data/neotask.db", redis_url=None,
    durable_events=False,
)
```

| 参数 | 说明 |
| --- | --- |
| `storage` | 仅接受 `"sqlite"` / `"redis"`（或对应 `StorageType`）；传 memory 或其他值抛 `ValueError` |
| `sqlite_path` | SQLite 路径，默认 `"/data/neotask.db"`；空字符串抛 `ValueError` |
| `redis_url` | Redis 连接串；`storage="redis"` 时必填 |
| `durable_events` | 默认 `False`；`True` 时开启 `EventStoreConfig(enabled=True)` 并固定 `running_persist_delay=0` |
| `node_id` | 仅 `TaskPoolConfig.production` 支持；未传沿用 `hostname-pid` 自动派生 |

- Redis 预设由 `TaskPoolConfig.production` 同步写入 `lock_type="redis"`；`SchedulerConfig.production` 的 Redis 锁由 `TaskScheduler` 组装内部配置时自动处理。
- 预设只覆盖存储、Redis 锁、持久化事件开关与 `running_persist_delay`；`worker_concurrency`、`max_retries`、`retry_delay`、`idempotency_ttl` 等保持既有默认，不会自动降并发或调优重试。定制请用 `dataclasses.replace(config, ...)` 或赋值。
- `durable_events=True` 有明显写入开销（SQLite 下吞吐约减半），按需开启；生产预设不改变既有 `memory()` / `sqlite()` / `redis()` 工厂行为。

## Blackboard 与 SQLite 组提交（1.14）

```python
from neotask import TaskPoolConfig

config = TaskPoolConfig.sqlite("/var/lib/neotask.db")
# Blackboard 全局 LRU 上限（跨全部 scope，自动创建的 Memory/SQLite/Redis 后端生效）
config.blackboard_max_entries = 10_000
# SQLite 可选组提交（默认关闭；并发提交多时再开启）
config.sqlite_group_commit = True
config.sqlite_group_commit_max_batch = 16
config.sqlite_group_commit_window_ms = 1.0
```

| 配置 | 适用场景 | 说明 |
| --- | --- | --- |
| `blackboard_max_entries=None` | 默认不限制 | 需要防止 Blackboard 无限增长时设置为正整数（建议先从 1000–10000 评估）；注入自定义 `blackboard_store` 时该字段不再应用 |
| `sqlite_group_commit=False` | 默认逐事务提交 | 并发提交协程多、`worker_concurrency` 较高或开启持久化事件时可开启；事务体必须可重放 |
| `sqlite_group_commit_window_ms=1.0` | 默认 1ms 合并窗口 | 低并发串行提交可调小或设为 `0`，避免等待窗口抵消收益 |

- Blackboard 后端依赖：base 包含 Memory / SQLite；Redis 后端需安装 `neotask[memory-redis]`（`neotask[memory-sqlite]` 为显式声明别名），详见 [共享上下文 Blackboard](../concepts/blackboard.md)。
- SQLite 组提交的配置也可通过 `StorageConfig.sqlite(..., group_commit=True, group_commit_max_batch=16, group_commit_window_ms=1.0)` 传入；`EngineConfig` 同样提供 `sqlite_group_commit*` 字段。
- 详细语义、基准与失败隔离见 [SQLite 组提交](../reliability/sqlite-group-commit.md)。

## 常用档位

| 场景 | 配置 |
| --- | --- |
| 本地开发 | `TaskPoolConfig.memory()` |
| 单机持久化 | `TaskPoolConfig.sqlite("/var/lib/neotask.db")`；写入已串行化，仍建议单写入者 |
| 单机并发写较多 | SQLite + `sqlite_group_commit=True`（默认 `max_batch=16`、`window_ms=1.0`）；事务体须可重放 |
| 多节点共享队列 | `TaskPoolConfig.redis("redis://host:6379/0", node_id="worker-1")` |
| 生产起点（1.12） | `TaskPoolConfig.production("sqlite", sqlite_path=...)` 或 `production("redis", redis_url=...)`；按需 `durable_events=True` |
| 定时任务 | `SchedulerConfig.redis("redis://host:6379/0")` 或 `SchedulerConfig.sqlite(path)`；生产可用 `SchedulerConfig.production(...)` |
| 低延迟延时任务 | `SchedulerConfig.high_performance()`（启用时间轮） |

## 环境变量 {#env-vars}

该版本不读取环境变量，所有配置均通过代码传入。容器化部署时请在启动脚本中显式构造配置对象。

## 注意事项与建议

- 该版本不读取环境变量，所有配置均通过代码传入；容器化部署时需在启动脚本中显式构造配置对象，不要依赖外部环境注入。
- 手工构造 `TaskPoolConfig(storage_type="redis", ...)` 时 `lock_type` 默认仍是 `"memory"`；跨节点部署须显式设为 `"redis"`，或直接使用 `TaskPoolConfig.redis()` / `TaskPoolConfig.production("redis", ...)`。
- 生产预设 `production()` 仅接受 sqlite / redis 且只覆盖存储、Redis 锁、持久化事件开关与 `running_persist_delay`；它是起点配置，不会自动降低并发或调整重试 / TTL，其余字段需用 `dataclasses.replace` 或赋值定制。
- `durable_events=True` 开启持久化事件并固定 `running_persist_delay=0`，在 SQLite 下写入开销明显（吞吐约减半），按需开启。
- 启用事件存储时 `running_persist_delay` 必须为 `0`，否则构造配置时抛 `ValueError`。
- `priority_levels` 当前实现固定为四级；`queue_max_size` 满时提交抛出 `QueueFullError`。
- `prefetch_size` 同时决定本地队列容量（5 倍），其余预取参数由它推导而无法单独设置。
- 长任务除 `task_timeout` 外还需调大任务级 `ttl`；SQLite 写入已串行化，仍建议单写入者，并发提交多时可评估开启 `sqlite_group_commit`。
- `blackboard_max_entries` 必须是正整数或 `None`（拒绝 `bool`）；`sqlite_group_commit_max_batch` 必须 ≥ 1，`sqlite_group_commit_window_ms` 必须为非负有限数，非法值在配置构造时抛 `ValueError`。
- 注入自定义 `blackboard_store` 时，`blackboard_max_entries` 由自定义实现自行处理；默认自动创建的 Blackboard 后端按存储类型选择 Memory / SQLite / Redis。
