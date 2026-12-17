---
title: "可靠持久化事件"
description: "v1.6 持久化事件存储：与状态同事务写入、查询与游标、消费者位点、重试与死信、保留策略与只读视图。"
slug: /event-store
sidebar_label: "可靠持久化事件"
sidebar_position: 2
---

1.6 新增可选的持久化事件存储（Outbox）：任务生命周期事件与任务状态在**同一次本地存储事务**内写入，事件带稳定 ID 与全局序号，可查询、可重放、可补偿；消费者按位点续读，失败进入指数退避与死信。默认关闭，关闭时行为与 1.5.x 完全一致。

## 使用场景

- 需要可靠消费任务生命周期事件做计费、通知或审计：事件与状态同事务写入，可查询、可重放，消费者按位点续读。
- 排查崩溃窗口并做补偿：进程在终态提交后、EventBus 发布前被杀，重启后仍可从事件存储重放。
- 用 `neotask events` 或 Web 只读事件视图做排障与审计，无需启动任务池。
- 需要按游标增量拉取某个任务或全局事件时，配合 `after_sequence` 与持久化消费者使用。

## 两条事件通道

| 通道 | 用途 | 投递语义 | 生命周期 |
| --- | --- | --- | --- |
| `EventBus` | 进程内实时通知 | 尽力而为，队列满可丢弃 | 仅当前进程 |
| 持久化事件存储 | 重放、恢复、补偿 | 与状态同事务写入；按消费者至少一次 | SQLite / Redis 跨重启；Memory 仅进程内 |

两者互不替代：启用持久化事件不会改变 EventBus 的丢弃策略，持久化事件也不会自动转发到 EventBus。需要可靠消费的业务方应注册持久化消费者，而不是依赖实时订阅。

## 启用与配置

```python
from neotask import EventStoreConfig, TaskPool, TaskPoolConfig

config = TaskPoolConfig.sqlite("/var/lib/neotask.db")
config.event_store = EventStoreConfig(enabled=True)

with TaskPool(executor=handle, config=config) as pool:
    pool.register_event_consumer("billing", billing_handler, start_from="earliest")
    task_id = pool.submit({"order": "A-1"})
    pool.wait_for_result(task_id)
```

`EventStoreConfig` 挂在 `TaskPoolConfig`、`SchedulerConfig` 与 `EngineConfig` 上，全部字段如下：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `False` | 总开关；关闭时不建表、不建键、无额外写入 |
| `persist_progress` | `False` | 是否持久化 `task.progress`，独立保留策略 |
| `terminal_retention_seconds` | `86400` | 生命周期事件保留期（秒）；0 表示不按时间清理 |
| `progress_retention_seconds` | `3600` | 进度事件保留期（秒）；仅 `persist_progress` 时生效 |
| `max_total_events` | `1000000` | 单节点事件总量上限 |
| `max_events_per_task` | `1000` | 单任务事件条数上限 |
| `overflow_policy` | `"reject"` | 总量超限策略：`reject` 直接拒绝；`prune_terminal` 先清理最旧生命周期事件再重试 |
| `prune_interval` | `60.0` | 周期清理间隔（秒）；≤ 0 关闭周期清理 |
| `prune_batch_size` | `1000` | 单批清理条数 |
| `delivery_poll_interval` | `0.5` | 消费者拉取间隔（秒） |
| `delivery_batch_size` | `100` | 单次拉取条数 |
| `delivery_max_attempts` | `5` | 单事件最大投递次数 |
| `delivery_retry_base_seconds` | `1.0` | 指数退避基数（秒） |
| `delivery_retry_max_seconds` | `300.0` | 退避上限（秒） |
| `max_dead_letters` | `10000` | 事件死信容量 |
| `dead_letter_retention_seconds` | `604800` | 死信保留期（秒）；0 表示不按时间清理 |

启用时的约束：

- `running_persist_delay` 必须为 `0`，否则构造配置时直接抛 `ValueError`。延迟落库会跳过 `started` 状态写入，无法与 `task.started` 同事务。
- SQLite / Redis 跨进程重启保留事件与位点；Memory 仅进程内可重放，重启即丢失，不能用于崩溃恢复承诺。
- 启用前的历史事件无法回填，从启用时刻开始记录。
- 关闭开关后表与键保持惰性，不再写入；可用 `purge_task_events()` 或存储迁移脚本清理。

## 原子写入

```mermaid
flowchart TB
    A["生命周期方法调用"] --> B["校验状态与事件容量"]
    B --> C["写入任务状态"]
    C --> D["追加事件并分配 sequence"]
    D --> E["提交事务"]
    B -. "容量或校验失败" .-> F["EventStoreFullError<br/>状态与事件都不写入"]
    D -. "写入失败" .-> G["整体回滚"]
```

三种后端保证同一语义：

| 后端 | 原子范围 |
| --- | --- |
| Memory | 任务仓储与事件仓储共享同一把锁 |
| SQLite | 状态写入与事件插入在同一个 `run_transaction` 内 |
| Redis | 任务脚本内嵌事件写入，同一条 Lua 完成 |

- 事件写入失败（含容量拒绝）时状态迁移一起失败，不会出现“状态已变但事件不存在”。
- 状态提交后、进程在 EventBus 发布前崩溃：持久化事件已存在，重放可恢复；实时通知丢失符合 EventBus 的尽力而为语义。
- 重复创建被存储唯一键拒绝时不写 `task.created`，与周期 slot 去重叠加后仍只有一条创建事件。

## 持久化范围

| 事件 | 是否持久化 | 说明 |
| --- | --- | --- |
| `task.created` | 是 | 与创建（含原子创建入队）同事务 |
| `task.started` | 是 | 与 `PENDING → RUNNING` 同事务 |
| `task.completed` / `task.failed` / `task.cancelled` | 是 | 与终态写入同事务 |
| `task.retry` | 是 | 手动与自动重试均覆盖 |
| `task.status_changed` | 是 | 通用状态更新接口 |
| `task.waiting` / `task.signal_received` / `task.signal_reverted` | 是 | 1.3 人工介入 |
| `task.deleted` | 是 | 与删除同事务；事件独立于任务保留 |
| `task.progress` | 可选 | `persist_progress=True` 时独立追加，不参与状态事务 |
| `task.reclaimed` | 否 | 回收重排跨多个事务，仍只走 EventBus |
| `task.cost_reported` / `task.checkpointed` | 否 | 非状态迁移，仍只走 EventBus |

## 标识与游标

- `sequence`：单节点事件存储内全局单调递增，跨任务共享一个计数器；同时作为重放与消费者位点的游标。
- `event_id`：格式 `evt_{sequence}`，在同一存储内唯一且稳定；重新投递、重放与死信恢复都复用同一 ID，消费者以它去重。
- `after_sequence`：只返回 `sequence > after_sequence` 的事件；`0` 表示从当前可见最早事件开始。
- 请求区间内事件已被清理时抛 `EventCursorExpiredError`，并携带 `last_pruned_sequence` 与当前最早序号，**不静默跳回最早事件**。
- `after_sequence < 0` 抛 `ValueError`；`limit ≤ 0` 返回空列表，上限 1000；游标超过最新序号返回空列表而不是错误。
- 存储被清空（删库 / flush）后序号从 1 重新开始；位点与事件必须一起清理，不允许旧位点读新存储。

## 查询 API

以下方法同时提供同名的 `_async` 版本：

| 方法 | 返回 | 说明 |
| --- | --- | --- |
| `list_task_events(task_id, after_sequence=0, limit=100, event_types=None)` | `list[EventRecord]` | 按任务查询，`sequence` 升序 |
| `list_events(after_sequence=0, limit=100, event_types=None)` | `list[EventRecord]` | 跨任务查询，用于重放 |
| `get_event(event_id)` | `EventRecord \| None` | 按 ID 读取单条 |
| `latest_event_sequence()` | `int` | 已分配的最大序号 |
| `purge_task_events(task_id)` | `int` | 删除某任务的全部事件，返回条数 |

```python
for record in pool.list_task_events(task_id, event_types=["task.completed"]):
    print(record.sequence, record.event_id, record.event_type, record.data)
```

`EventRecord` 字段：`event_id`、`sequence`、`event_type`、`task_id`、`timestamp`、`node_id`、`schema_version`、`data`；`event_class` 由类型派生（`task.progress` 为 `progress`，其余为 `lifecycle`），用于两套保留策略。

事件存储未启用时，上述接口抛 `UnsupportedFeatureError`。

## 消费者与投递语义

| 方法 | 说明 |
| --- | --- |
| `register_event_consumer(name, handler, start_from="latest")` | 注册消费者；`start_from` 支持 `latest` / `earliest`，已有持久位点时以位点为准 |
| `unregister_event_consumer(name)` | 注销并保留位点，重新注册可续读 |
| `reset_event_consumer(name, sequence)` | 显式回退或前跳位点；超过最新序号抛 `ValueError` |

- `handler(record)` 返回即视为成功并提交位点；抛异常视为失败。处理器运行在事件分发循环上，禁止阻塞调用，慢处理应自行卸载到线程或进程。
- **至少一次**：位点提交前崩溃，重启后会再次收到同一事件；消费者必须按 `event_id` 幂等。
- **按消费者有序**：单个消费者按 `sequence` 串行处理，前一条重试期间不跳过它处理后续事件。头阻塞是显式语义，超过重试上限后转入死信并前进。
- 消费者名在同一存储内唯一。共享 SQLite / Redis 的多进程部署必须使用不同消费者名——1.6 不支持同名消费者跨进程分摊，也没有消费者组或租约。

## 重试与死信

```mermaid
stateDiagram-v2
    [*] --> Delivering
    Delivering --> Committed: 处理正常返回
    Delivering --> Retrying: 抛异常且未达上限
    Retrying --> Delivering: 退避到期
    Retrying --> DeadLetter: 达到最大次数
    DeadLetter --> Retrying: replay 死信
    Committed --> [*]
    DeadLetter --> [*]: purge 死信
```

- 第 `n` 次失败后的重试间隔为 `min(base × 2^(n-1), max)`，对应 `delivery_retry_base_seconds` 与 `delivery_retry_max_seconds`。
- 达到 `delivery_max_attempts` 后移入死信并提交位点越过该事件，后续事件继续；死信保存完整事件快照，事件本体被清理后仍可重放。
- 死信容量达到 `max_dead_letters` 时停止该消费者推进位点并告警（背压），不丢弃事件；清理或重放后自动恢复。
- 事件死信与任务执行死信是两套结构，语义与生命周期都不同。

| 方法 | 说明 |
| --- | --- |
| `list_dead_letters(consumer=None, limit=100, offset=0)` | 查询死信，按创建时间升序 |
| `replay_dead_letter(event_id, consumer=None)` | 把死信放回投递队列；返回是否命中 |
| `purge_dead_letters(consumer=None)` | 删除死信，返回条数 |

重放不改变已提交位点，可能产生重复投递；消费者仍须按 `event_id` 幂等。

## 保留与容量

- 生命周期事件按 `terminal_retention_seconds`、进度事件按 `progress_retention_seconds` 独立清理；保留期取 0 表示不按时间清理，但仍受容量上限约束。
- 写入前检查 `max_total_events` 与 `max_events_per_task`，超限抛 `EventStoreFullError`，状态迁移一起失败。
- `overflow_policy="prune_terminal"` 时先按批清理最旧生命周期事件再重试一次，仍不足则报错；滞后消费者随后可能收到 `EventCursorExpiredError`，这是显式结果。
- 清理循环每 `prune_interval` 运行，单批 `prune_batch_size`，直到没有可清理项。
- 任务删除与终态清理**不删除事件**，事件按自身保留策略独立存在；任何“满了静默丢最旧事件”的行为都不会发生。

## 进度事件持久化

`persist_progress=True` 时，`update_progress()` 产生的 `task.progress` 会独立追加到事件存储：

- 最小间隔 1 秒节流，进度达到 100% 时强制写入；
- 不参与状态事务，容量不足或写入失败只记录告警，不影响进度上报本身；
- 使用独立的保留期与容量，不与生命周期事件争用配额。

## 可观测性

`get_metrics()` 快照新增 `event_store` 段：

```json
{
  "event_store": {
    "enabled": true,
    "latest_sequence": 42,
    "oldest_sequence": 1,
    "pruned_total": 0,
    "dead_letter_count": 0,
    "consumers": {"billing": 42},
    "consumer_lag": {"billing": 0},
    "delivery": {"delivered": 42, "retried": 1, "dead_lettered": 0}
  }
}
```

未启用时该段为 `{"enabled": false}`。字段读取失败时保留 `None`，不影响整体快照。

可选 `WebUIServer` 提供只读事件视图，与查询接口复用同一语义：

| 接口 | 说明 |
| --- | --- |
| `GET /api/events` | 全局事件，支持 `after_sequence`、`limit`、`event_types` |
| `GET /api/events/{event_id}` | 单条事件 |
| `GET /api/tasks/{id}/events` | 单任务事件 |
| `GET /api/events/stream` | SSE 增量推送，游标断点续传 |

未启用事件存储返回 `501`，游标过期返回 `409`（响应体含 `oldest_sequence` / `last_pruned_sequence`），不静默跳过。命令行可直接巡检 SQLite / Redis：

```bash
neotask events --storage sqlite --sqlite-path /var/lib/neotask.db --limit 20
neotask events --storage redis --redis-url redis://127.0.0.1:6379/0 \
  --task-id ORDER-1001 --event-type task.completed --json
```

## 崩溃与故障矩阵

| 场景 | 结果 |
| --- | --- |
| 终态提交后、EventBus 发布前进程被杀 | 重启后事件可查询、可重放；实时通知丢失 |
| 状态写入前进程被杀 | 状态与事件都不存在 |
| 事件插入失败（磁盘 / 容量） | 状态写入回滚，接口返回错误 |
| 消费者处理成功、提交位点前崩溃 | 重启后重复收到同一 `event_id` |
| 提交位点后崩溃 | 不再重复投递该事件 |
| 重试期间重启 | 重试记录与下次尝试时间保留，继续退避 |
| 死信容量满 | 停止推进位点并告警，事件不丢 |
| 清理与读取并发 | 读取返回当时快照；游标落入已清理区间时抛明确错误 |

## 边界

- 只保证单节点语义，不做跨节点事件转发、消费者组、分布式租约或远程 Webhook。
- 不实现恰好一次投递；幂等键由消费者维护。
- 不持久化 `reclaimed`；回收重排的原子化留待后续版本。
- 默认关闭，开启后只支持 `running_persist_delay=0`。

完整可运行示例见仓库 `examples/26_reliable_events.py`，演示原子写入、进度节流、重试转死信、重放与重启续读。

## 注意事项与建议

- 默认关闭；启用时只支持 `running_persist_delay=0`，否则构造配置直接抛 `ValueError`。
- 只保证单节点语义，不做跨节点事件转发；共享 SQLite / Redis 的多进程必须为每个进程使用唯一消费者名，1.6 不支持消费者组或租约。
- 至少一次投递：位点提交前崩溃或重放死信都会重复投递同一 `event_id`，消费者必须按 `event_id` 幂等。
- 事件受 `max_total_events` 与 `max_events_per_task` 约束，超限会抛 `EventStoreFullError` 并让状态迁移一起失败；选择 `prune_terminal` 时滞后消费者可能收到 `EventCursorExpiredError`。
- 处理器运行在事件分发循环上，禁止阻塞调用；慢处理应卸载到线程或进程，单个消费者按 `sequence` 串行处理会形成头阻塞。
- Memory 后端仅进程内可重放、重启即丢失，不能用于崩溃恢复承诺；任务删除与终态清理不会删除事件，需要立即移除时调用 `purge_task_events(task_id)`。
