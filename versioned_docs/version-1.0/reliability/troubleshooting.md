---
title: "问题排查"
description: "常见问题、日志分析、错误诊断、部署与性能问题排查。"
slug: /troubleshooting
sidebar_label: "问题排查"
sidebar_position: 8
---

排查 NeoTask 问题有一条固定顺序：先确认任务处于哪个状态，再看这个状态由哪一层负责，最后检查那一层的输入（提交参数、配置、存储与上游依赖）。本文按现象组织，便于直接对照。

## 使用场景

- 任务卡在 `pending` / `running`、提交报错、结果为空或重复执行时，按现象对照常见原因与处理。
- 需要分析日志关键字、查看错误诊断与全局快照时查阅本文。
- 排查部署与性能问题（吞吐、延迟、内存增长），以及确认 `waiting` 超时、事件重复投递等常见行为疑问。

## 常见问题 {#common-issues}

| 现象 | 常见原因 | 处理 |
| --- | --- | --- |
| 任务一直 `pending` | 池未启动、并发为 0、队列被其他任务占满、延时任务尚未到期 | 显式 `pool.start()`；检查 `worker_concurrency`；用 `get_queue_size()` 与 `get_metrics()` 观察 |
| 任务一直 `running` | 执行器阻塞、等待外部 IO、未设置超时 | 设置 `task_timeout`；检查执行器内是否有阻塞调用 |
| 提交时报 `QueueFullError` | 队列达到 `queue_max_size` | 提高消费能力、降低提交速率或调大容量 |
| `database is locked` | 多进程同时写同一 SQLite 文件 | 保持单写入者，或改用 Redis 后端 |
| Redis 连接失败 | 未安装 `neotask[redis]`、地址错误、密码 / TLS 不匹配 | 安装扩展；核对 URL；检查安全组与证书 |
| 任务结果为空 / 序列化失败 | 返回值不可 JSON 序列化，或任务仍在执行 | 只返回 JSON 原生类型；先查 `get_status()` |
| 同一任务被执行两次 | 业务非幂等；锁失效或跨节点未使用 Redis 锁 | 业务去重；Redis 模式使用 `TaskPoolConfig.redis()` |
| 周期任务不触发 | Memory 后端未持久化、Cron 非法、调度实例已停止 | 使用 SQLite / Redis；启动时校验表达式；确认调度进程存活 |
| 查不到历史任务 | 终态清理已删除，或 `ttl` 过短 | 调大保留期；需要审计时在完成事件中导出 |
| 提交报 `EventStoreFullError` | 事件总量、单任务或死信容量超限（开启 `event_store` 时） | 调大 `max_total_events` / `max_events_per_task`，或改 `overflow_policy="prune_terminal"` |
| 消费事件报 `EventCursorExpiredError` | 游标早于清理水位 | 从 `oldest_sequence` 重新开始，或调大保留期 |
| 事件死信持续增长 | 消费者回调长期失败 | 查 `list_dead_letters()` 的 `reason`；修复后 `replay_dead_letter()` |
| 事件接口返回 `501` | `event_store.enabled=False` | 启用 `EventStoreConfig(enabled=True)` 后重建池 |

## 日志分析 {#log-analysis}

NeoTask 使用标准库 `logging`，默认 logger 名为 `NeoTask`。应用可以接管其 handler 与级别：

```python
import logging

logging.getLogger("NeoTask").setLevel(logging.DEBUG)
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
```

排查时重点关注以下关键字：

| 关键字 | 含义 | 下一步 |
| --- | --- | --- |
| `Task execution timeout` | 单次执行超过 `task_timeout` | 查执行器耗时与外部依赖 |
| `Queue is full` | 队列容量耗尽 | 扩容或限流 |
| `Failed to initialize distributed components` | Redis 组件初始化失败 | 检查 Redis 连通性与依赖安装 |
| `slow handler` / 事件丢弃计数 | 事件回调超过阈值或有界队列溢出 | 异步化回调，设置合理上限 |
| `reclaim` | 回收器接管失联或超时任务 | 检查节点存活与 `ttl` |
| `database is locked` | SQLite 写锁竞争 | 改为单写入者或迁移 Redis |

日志中同时记录任务 ID 时，优先用 `task_id` 串联提交、执行、重试与完成记录。需要结构化日志时，在应用侧添加 JSON formatter，而不是修改库内日志格式。

## 错误诊断 {#diagnosis}

### 先看状态，再看字段

```python
result = pool.get_result(task_id)
print(pool.get_status(task_id))
print(result)
print(pool.get_task(task_id))
```

| 字段 | 诊断价值 |
| --- | --- |
| `status` | 确定任务处于哪一阶段 |
| `error` | 系统异常摘要；为空不代表成功，需结合状态 |
| `failure_reason` | 业务失败原因，与系统异常区分 |
| `retry_count` | 是否反复失败；达到上限说明需要修业务或上游 |
| `queue_wait_ms` | 排队时间；远大于执行时间说明容量不足 |
| `duration_ms` | 执行耗时；接近超时阈值说明需要调参或优化 |
| `node_id` | 定位是哪个节点执行 / 失联 |

### 再看全局快照

```python
import json

print(json.dumps(pool.get_metrics(), ensure_ascii=False, indent=2))
print(json.dumps(pool.get_health_status(), ensure_ascii=False, indent=2))
```

`queue_depth_by_priority` 持续增长说明消费不足；`oldest_pending_age_seconds` 上升说明排队恶化；`retry_queue_size` 上升说明上游不稳定；`storage_healthy=False` 直接指向存储层。

### 常见异常对照

| 异常 | 含义 | 处理 |
| --- | --- | --- |
| `TaskNotFoundError` | ID 不存在或已被清理 | 核对 ID；调大保留期 |
| `TaskAlreadyExistsError` | 显式 `task_id` 重复 | 改用自动 ID 或先查询 |
| `BatchSubmitError` | 批量提交存在失败项且已回滚 | 读取 `index` / `cause` 修复该条数据 |
| `TimeoutError` | 等待结果超时，不代表任务失败 | 查询状态；任务可能仍在执行 |
| `UnsupportedFeatureError` | 后端不支持该能力（如事件存储未启用，或注入了不支持该能力的自定义组件） | 开启对应配置或切换支持的组件/后端 |
| `EventStoreFullError` | 事件存储达到总量 / 单任务 / 死信上限 | 调大容量、开启 `prune_terminal` 或先清理死信 |
| `EventCursorExpiredError` | 请求的 `after_sequence` 已被清理 | 用异常的 `oldest_sequence` 重新拉取；不要复用旧游标 |

## 常见部署问题 {#deployment-issues}

| 场景 | 原因 | 修复 |
| --- | --- | --- |
| 容器重启后任务全丢 | 使用 Memory 后端，或 SQLite 未挂载持久卷 | 切换 SQLite 并挂载 `/data`，或使用 Redis |
| 滚动更新后出现重复执行 | 旧容器未优雅退出，任务被回收重排 | 延长 `stop_grace_period`；业务幂等 |
| 多副本周期任务重复触发 | 每个副本都注册了周期任务 | 只保留一个调度实例，或使用 Redis 持久化与互斥 |
| SQLite 写入变慢 / 报锁 | 多进程写同一文件，或落在网络盘 | 单写入者；本地磁盘；必要时迁 Redis；并发提交多时可在 SQLite 上评估开启 `sqlite_group_commit`（见 [SQLite 组提交](./sqlite-group-commit.md)） |
| Redis 内存持续增长 | 终态记录或死信未清理 | 检查 `ttl`、清理开关与死信容量 |
| K8s 探针导致 CPU 偏高 | 用 `get_stats()` 高频探针 | 改用 `get_health_status()` 并降低频率 |
| 进程退出卡住 | 执行中任务未在关闭超时内完成 | 缩短任务或调大 `shutdown(timeout)`，并让编排宽限期更长 |
| 多副本重复消费事件 | 共享 SQLite / Redis 时使用相同消费者名 | 每个进程用唯一消费者名；1.6 不支持同名分摊 |

## 性能问题 {#performance-issues}

### 吞吐上不去

1. 确认 `worker_concurrency` 与节点数；总并发是各节点并发之和。
2. 检查执行器是否阻塞事件循环；CPU 密集任务改用进程执行器。
3. 检查事件回调耗时；慢回调会拖慢事件消费并可能触发丢弃。
4. 检查存储：SQLite 串行写入吞吐有限，Redis 受网络往返影响。
5. 批量场景改用 `submit_batch()`，避免逐条跨事件循环往返。
6. 开启 `event_store` 后每条生命周期事件多一次同事务写入，SQLite 吞吐会明显下降（实测约 1.8 倍耗时）；不需要重放时保持关闭，或只对关键任务开启；1.14 起并发提交多的 SQLite 场景可评估开启 `sqlite_group_commit`（参考 [SQLite 组提交](./sqlite-group-commit.md)）。

### 延迟变高

- `queue_wait_ms` 高：排队问题，扩容或提高优先级。
- `duration_ms` 高：执行问题，查外部调用与锁等待。
- 稀疏任务延迟敏感：考虑关闭预取或减小 `prefetch_size`；预取提高吞吐但会拉高单任务延迟。
- 调度延迟：检查 `scan_interval` 与系统负载；大量延时任务可启用时间轮。

### 内存持续增长

- 事件总线默认无界：设置 `event_queue_max_size`，并确认回调不堆积。
- 终态记录未清理：确认 `enable_terminal_cleanup=True` 与保留期。
- 进度或结果过大：缩小 `result`，大对象外置存储。
- 预取过大：降低 `prefetch_size`。
- 持久化事件：确认 `max_total_events`、`prune_interval` 与死信容量；事件与任务记录各自独立保留。

## FAQ {#faq}

### 为什么没有 `neotask start` 命令？

NeoTask 是嵌入式库，不提供独立守护进程。应用启动时创建 `TaskPool` 或 `TaskScheduler`，任务随进程运行。CLI 只提供版本查询、轻量基准与 `neotask events` 事件巡检。

### 持久化事件和 EventBus 有什么区别？

`EventBus` 是进程内实时通知，尽力而为、可丢弃，不跨重启；持久化事件与任务状态同事务写入，可查询、可重放、可跨重启续读，但只保证至少一次投递。需要审计或补偿时用持久化事件，需要低延迟通知时用 EventBus。详见 [可靠持久化事件](./event-store.md)。

### 事件会被投递两次吗？

会。消费者提交位点前崩溃、死信重放或 `reset_event_consumer()` 回退都会导致重复投递。请按 `event_id` 或业务键做幂等，不要假设恰好一次。

### `waiting` 任务会一直等下去吗？

不会自动超时，除非设置了 `waiting_timeout`。超时后按失败处理；也可以调用 `cleanup_expired_waiting()` 或 `cancel()` 结束。等待中的任务不占用 Worker 槽位。

### `wait_for_result` 超时了，任务还在跑吗？

可能仍在执行。等待超时只影响调用方，不会取消任务。用 `get_status()` 确认，必要时调用 `cancel()`。

### 同步函数会阻塞事件循环吗？

直接传入普通同步函数时，默认执行器会包装为异步调用，避免阻塞。但协程内部如果调用同步阻塞代码，仍会阻塞整个循环；这类逻辑应放入 `ThreadExecutor` 或 `ProcessExecutor`。

### 为什么 Redis 模式才有自动回收？

心跳与回收依赖跨节点视图和共享存储。Memory / SQLite 是单进程语义，没有可靠的节点注册与任务归属信息，因此不启用回收器。生产环境需要自动接管时使用 Redis 后端。

### `ttl` 和 `task_timeout` 都要设吗？

建议都设。前者控制记录保留与回收判定，后者强制中断超长执行。只设其中一个都会留下盲区。

### 如何确认任务没有被执行两次？

锁只能降低概率，不能替代业务幂等。使用稳定的业务键做去重或 upsert，并在任务数据里携带幂等键；跨节点部署时确保使用 Redis 锁。

### 可以直接删除任务记录吗？

可以调用 `delete(task_id)`，但它不撤销已经发生的副作用。排队中的任务应先 `cancel()`；执行中的删除不会中断执行。

### 升级后需要迁移数据吗？

SQLite 会在启动时自动补齐缺失列；跨后端或跨大版本迁移请先备份并在预发验证脚本。

:::note

**仍未解决**：带上 `neotask.__version__`、后端类型、任务状态、`get_metrics()` 快照与相关日志，在 [GitHub Issues](https://github.com/neopen/neotask/issues) 提问。请勿公开粘贴包含密钥或业务数据的日志。

:::

## 注意事项与建议

- 排查顺序固定：先看任务状态与 `get_task()` / `get_result()` 字段，再看 `get_metrics()` 全局快照，最后检查提交参数、配置、存储与上游依赖。
- `wait_for_result()` 超时只影响调用方、不会取消任务；`waiting` 任务除非设置 `waiting_timeout` 否则不会自动超时，也可调用 `cleanup_expired_waiting()` 或 `cancel()` 结束。
- 直接传入的同步函数会被包装为异步调用，但协程内调用阻塞代码仍会阻塞整个事件循环；这类逻辑应放入 `ThreadExecutor` 或 `ProcessExecutor`。
- 锁只能降低重复执行概率，不能替代业务幂等；跨节点部署需使用 Redis 锁，并用稳定的业务键做去重或 upsert。
- `delete(task_id)` 不撤销已发生的副作用也不中断执行，排队中的任务应先 `cancel()`。
- 提问前准备 `neotask.__version__`、后端类型、任务状态、`get_metrics()` 快照与相关日志，不要公开粘贴包含密钥或业务数据的日志。
