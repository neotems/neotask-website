---
title: "持久化存储"
description: "Memory、SQLite、Redis 三种后端的适用场景、数据语义与切换方式。"
slug: /persistence
sidebar_label: "持久化存储"
sidebar_position: 7
---

存储后端决定任务记录、队列、周期定义和共享上下文在进程退出后是否保留。NeoTask 1.x 提供 memory、SQLite、Redis 三种实现，通过 `storage_type` 选择；1.6 的持久化事件复用同一后端，1.14 起 Blackboard 也按后端提供对应的共享存储实现。

## 使用场景

- 在开发测试、单机持久化与多节点对等部署之间选型，对照 memory / SQLite / Redis 的能力与限制。
- 需要进程重启后保留任务、队列、周期定义或 checkpoint 时，确认哪些数据实际会持久化。
- 开启 `event_store` 时了解持久化事件与消费者位点沿用同一后端的保留规则。
- 从 1.0.x 升级老 SQLite 库，或规划终态清理与归档策略时，参考自动升级与清理规则。

## 对比

|  | memory | SQLite | Redis |
| --- | --- | --- | --- |
| 依赖 | 无 | `aiosqlite`（基础依赖） | `neotask[redis]` |
| 任务记录 | 进程内 | 单文件 | Redis 键 |
| 队列 | 堆 | 表 | ZSET |
| 跨进程共享 | 否 | 有限（同一文件） | 是 |
| 故障回收 | 无 | 无 | 有 |
| 持久化事件（1.6） | 进程内 | 跨重启 | 跨重启 |
| 适用规模 | 开发与测试 | 单机低频 | 多节点、高并发 |

## memory

```python
from neotask import TaskPool, TaskPoolConfig

pool = TaskPool(executor=handle, config=TaskPoolConfig.memory())
```

任务、队列、周期定义都只存在当前进程。进程退出后全部丢失，也不会创建心跳、回收器或死信队列。memory 后端的 Blackboard 使用 `MemoryBlackboardStore`，同样只存在进程内、不持久化；需要跨重启或跨进程共享请使用 SQLite / Redis 后端（详见 [共享上下文 Blackboard](./blackboard.md)）。

## SQLite

```python
config = TaskPoolConfig.sqlite("/var/lib/neotask/neotask.db")
pool = TaskPool(executor=handle, config=config)
```

数据库包含四组表：

| 表 | 内容 |
| --- | --- |
| `tasks` | 任务数据、状态、优先级、节点、重试次数、结果、进度、失败原因、父子关联、成本与耗时、`session_id`、`evaluation`（1.14） |
| `queue` | 待执行任务的 ID、优先级、入队时间 |
| `task_checkpoints` | 断点续跑状态，按 `(task_id, version)` 保存 |
| `periodic_tasks` / `periodic_executions` | 周期任务定义与执行记录（启用持久化时） |
| `blackboard` | 1.14 Blackboard 共享上下文（`scope` / `key` / JSON `value` / `expires_at` / `accessed_at`），按需自动建表 |

开启 `event_store` 后额外创建事件表，关闭时不会创建：

| 表 | 内容 |
| --- | --- |
| `task_events` | 持久化事件主体，`sequence` 全局单调，`event_id` 为 `evt_{sequence}` |
| `event_store_meta` | 序号水位、已清理水位与事件计数 |
| `task_event_meta` | 单任务事件计数，用于 `max_events_per_task` |
| `event_consumer_offsets` | 每个消费者已提交的位点 |
| `event_delivery_retries` | 待重试的投递记录与下次尝试时间 |
| `event_dead_letters` | 投递重试耗尽的事件快照 |

:::warning

**并发写入限制**：SQLite 单连接写入已串行化，同一进程内的多个 Worker 并发提交不会报 `database is locked`，但写入仍是一个接一个执行，多 Worker 不会带来线性扩展。1.2.1 端到端对照中，1,000 任务、4 Worker 为 519 tasks/s、P50 1.0 s；Memory 同路径为 4,761 tasks/s。生产环境仍建议单写入者；需要高并发写入时改用 Redis。

:::

1.14 起可在 SQLite 上显式开启[组提交](../reliability/sqlite-group-commit.md)（`sqlite_group_commit`，默认关闭），把并发 `run_transaction` 合并为更少的 `BEGIN/COMMIT`，并在批内失败时整批回滚后按序逐条重放；它只降低提交次数，不改变单写入者边界。

路径必须可写，目录需提前存在。容器中建议挂载持久卷，不要放在容器临时层。

## Redis

```python
config = TaskPoolConfig.redis(
    "redis://127.0.0.1:6379/0",
    node_id="worker-1",
)
pool = TaskPool(executor=handle, config=config)
```

主要键空间：

| 键 | 类型 | 用途 |
| --- | --- | --- |
| `task:{task_id}` | String / JSON | 任务记录 |
| `neotask:ckpt:{task_id}` | Hash | checkpoint 版本，field 为版本号 |
| `queue:priority` | ZSET | 优先队列，score 为优先级 |
| `queue:delayed` | ZSET | 仓储层延时索引 |
| `lock:task:{task_id}` | String | 任务级互斥锁 |
| `neotask:nodes` | Set | 节点集合 |
| `neotask:node:{node_id}` | Hash | 节点信息与心跳 |
| `neotask:dead_letter` | List | 死信队列 |
| `neotask:events:*` | String / Hash / ZSET | 1.6 持久化事件：序号、事件体、索引、时间索引、消费者与死信 |
| `neotask:blackboard*` | Hash / ZSET | 1.14 Blackboard 共享上下文、LRU 访问序与过期索引（由 Lua 脚本原子维护） |
| `periodic_task:{id}` | String | 周期任务定义 |
| `periodic_tasks` | Set | 周期任务 ID 集合 |

所有节点必须连接同一个 Redis 数据库，并使用唯一的 `node_id`。Redis 模式下会启用节点心跳、任务回收、死信队列与分布式锁。`TaskPoolConfig.redis()` 会自动把 `lock_type` 设为 `"redis"`；如果手工构造 `TaskPoolConfig(storage_type="redis", ...)`，`lock_type` 仍默认为 `"memory"`，跨节点部署必须显式改为 `"redis"`。

## 实际持久化范围

| 数据 | 是否持久化 | 说明 |
| --- | --- | --- |
| 任务记录与结果 | 是（SQLite / Redis） | 写入后跨重启保留；终态记录会按保留期清理 |
| 优先队列 | 是（SQLite / Redis） | 未出队任务可恢复 |
| 周期任务定义 | 是（需启用持久化） | memory 模式除外 |
| Checkpoint | 是（SQLite / Redis） | memory 仅进程内；任务删除或终态清理时一并删除 |
| Blackboard 上下文 | 是（SQLite / Redis） | 1.14 起三后端各自存储；memory 仅进程内，SQLite / Redis 跨重启保留 |
| 延时堆 / 时间轮 | 否 | 仅进程内，重启后等待中的任务不会自动入队 |
| EventBus 实时事件 | 否 | 进程内尽力而为，不跨重启 |
| 持久化事件与消费者位点 | 是（SQLite / Redis，需启用 `event_store`） | memory 仅进程内；事件有独立保留期，不随任务删除 |
| 指标、进度回调 | 否 | 运行时数据；进度事件在 `persist_progress=True` 时才持久化 |

## 老库自动升级（1.1）

1.1.0 为任务记录新增 `failure_reason`、`checkpoint_version`、`parent_task_id`、`estimated_cost`、`cost_tracking`、`queue_wait_ms`、`duration_ms` 七列，并新增 `task_checkpoints` 表。从 1.0.x 升级不需要手工执行迁移：

- 打开已有 SQLite 文件时，启动流程逐条 `ALTER TABLE ADD COLUMN` 补齐缺失列，缺失的 `task_checkpoints` 表会自动创建；
- 1.1.1 新增 `TaskRepository.ensure_ready()`，`TaskPool.start()` 在 schema 就绪后才返回，避免启动瞬间查询缺列；
- 多个仓储或进程同时打开同一个老库时，重复补列按幂等处理，不再因 `duplicate column name` 崩溃；其它错误仍会抛出。

自动升级只做“新增列 + 默认值”，不搬运数据，也不替代跨后端迁移脚本。升级前仍建议备份 SQLite 文件；新列在旧记录上按默认值读取，无需回填。

## 清理

1.0.8 默认启用终态清理：每 `terminal_cleanup_interval`（默认 60 秒）扫描一次，删除超过保留期的 `success` / `failed` / `cancelled` 记录。保留期由 `terminal_retention_seconds` 决定，0 表示沿用任务自身 `ttl`（默认 3600 秒）。

```python
config = TaskPoolConfig(
    enable_terminal_cleanup=True,
    terminal_cleanup_interval=60.0,
    terminal_retention_seconds=7 * 24 * 3600,  # 终态保留 7 天
)

# 手动触发一次清理，返回删除数量
pool.cleanup_terminal_tasks()

# 按时间/状态清理（1.10）
from datetime import datetime, timezone
pool.purge_completed(
    before=datetime.now(timezone.utc),
    statuses=("success",),
)
```

任务级 `ttl` 是**结果保留期**（完成时间 + `ttl`），不是执行超时；执行超时由 `task_timeout` 控制。需要长期保留审计记录时，应关闭自动清理或设置更大的 `terminal_retention_seconds`，并自行归档。被清理任务的 checkpoint 会一并删除；死信队列仍按 `dead_letter_ttl`（默认 7 天）过期，不受终态清理影响。SQLite 空间整理见[存储维护](../reference/storage-maintenance.md)。

持久化事件有独立的清理循环：生命周期事件按 `terminal_retention_seconds`、进度事件按 `progress_retention_seconds`，每 `prune_interval` 清理一批。**删除任务或终态清理不会删除事件**，事件按自身策略保留；需要立即移除时调用 `purge_task_events(task_id)`。上限由 `max_total_events` 与 `max_events_per_task` 控制，超限行为见 [可靠持久化事件](../reliability/event-store.md)。

## 注意事项与建议

- memory 后端进程退出即丢失全部任务、队列与周期定义，也不会创建心跳、回收器或死信队列，仅用于开发与测试。
- SQLite 写入已串行化，多 Worker 不会线性扩展；生产环境建议单写入者，需要高并发写入时改用 Redis。
- 使用 Redis 时所有节点必须连接同一数据库并使用唯一 `node_id`；手工构造配置时需显式把 `lock_type` 设为 `"redis"`。
- 任务级 `ttl` 是结果保留期而不是执行超时，执行超时由 `task_timeout` 控制；长期保留审计记录需关闭自动清理或调大 `terminal_retention_seconds` 并自行归档。
- 延时堆、EventBus 实时事件与指标不持久化，重启后等待中的延时任务不会自动重新入队；Blackboard 是否持久化取决于后端（memory 不持久化，SQLite / Redis 保留）。
- SQLite 并发写明显时可显式开启 `sqlite_group_commit` 减少提交次数，但事务体必须可重放，且仍需保持单写入者部署边界。
- 删除任务或终态清理不会删除持久化事件，需要立即移除时调用 `purge_task_events(task_id)`。
