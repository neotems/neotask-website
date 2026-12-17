---
title: "最佳实践"
description: "执行器、并发、重试、超时、存储选型与生产部署建议。"
slug: /best-practices
sidebar_label: "最佳实践"
sidebar_position: 3
---

以下建议来自 1.x 系列的实际行为约束，不是通用最佳实践清单。每条都对应一个具体限制。

## 使用场景

- 首次从开发环境切换到生产环境，需要一份经过约束校验的配置起点。
- 上线前逐项核对执行器幂等、并发与超时、重试、存储选型与可观测性配置。
- 排查线上任务重复执行、超时回收或重启丢任务等问题时，对照对应约束逐条检查。

## 生产配置模板

下面是一份 Redis 多节点部署的起点配置，不是所有场景的通用答案。每个实例必须使用唯一 `node_id`。使用 `TaskPoolConfig.redis()` 工厂时 `lock_type` 会自动设为 `redis`；这里直接构造配置，因此需要显式指定。

```python
from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig(
    storage_type="redis",
    redis_url="redis://10.0.0.10:6379/0",
    node_id="worker-1",          # 每个实例必须唯一
    worker_concurrency=16,
    task_timeout=60,             # 单次执行上限
    max_retries=3,
    retry_delay=2.0,
    lock_type="redis",           # 直接构造默认 memory；redis() 工厂会自动设置
    enable_prefetch=True,
    prefetch_size=20,
    enable_metrics=True,
)
pool = TaskPool(executor=handle, config=config)
```

长任务需要同时调大任务级 `ttl`，否则回收器会按默认 3600 秒判定运行超时。周期任务还要确认只有一个调度实例，详见 [延时与周期任务](../concepts/delayed-tasks.md)。

## 执行器

- **保持幂等**。任务可能因重试、超时回收或节点宕机被再次执行，业务侧必须能安全重复处理。
- **输入输出可序列化**。任务数据与返回值都写入存储；返回值需可 JSON 序列化，不要返回连接、文件句柄或自定义对象。
- **数据尽量小**。任务数据随每条记录存储并参与事件传递，大对象会放大存储与网络开销。
- **同步阻塞代码使用线程执行器**。直接传同步函数时它仍运行在事件循环线程，会阻塞其他任务。
- **CPU 密集任务使用进程执行器**。注意函数需可 pickle；进度上报在进程执行器中不可用。
- **长任务保存 checkpoint**。自动重试与手动重试都会注入最近一次状态；保存点之间的工作仍会重复执行，业务步骤需幂等。进程执行器由父进程调用 `pool.save_checkpoint()`。
- **业务拒绝用 `report_failure()`**。数据校验失败、审核不通过等确定性结果直接终结任务，不要用异常触发无意义的重试。

## 并发与超时

- `worker_concurrency` 是同时执行的任务数，不是线程数。IO 密集任务可适当调大，CPU 密集任务不应超过可用核心数太多。
- `task_timeout` 控制单次执行时长；超时后任务按失败处理并进入重试流程。执行器若无法被取消（如阻塞线程），超时只停止等待，不保证底层调用已终止。
- `ttl` 是任务级参数，默认 3600 秒。Redis 模式下回收器用 `ttl` 判断 `RUNNING` 任务是否超时，因此长任务需要显式传更大的 `ttl`。

## 重试

- 自动重试只适合瞬时故障。参数错误、数据校验失败等确定性结果应使用 `report_failure()` 终结，而不是依赖重试。
- 业务判定不通过用 `report_failure()`：任务直接进入 `failed`，记录 `failure_reason`，不消耗重试预算，也不写死信队列。
- 重试会读取最近 checkpoint；需要从头执行时不要保存 checkpoint，或删除任务记录后重建。
- 第 n 次重试延迟为 `retry_delay × n`，不是指数退避。
- 手动 `retry()` 只接受终态任务；`retry_count` 会保留，不会重置自动重试预算。

## 存储选型

| 需求 | 选择 | 原因 |
| --- | --- | --- |
| 开发、单元测试 | memory | 无外部依赖，进程退出即清空 |
| 单机低频持久化 | SQLite | 端到端 519 tasks/s（1,000 任务、4 Worker、P50 1.0 s）；写入已串行化，多 Worker 不会带来线性扩展 |
| 高并发或跨节点 | Redis | 共享队列、节点心跳、故障回收与死信 |

## 预取

- 预取用批量出队换吞吐：1.2.1 基准中 `prefetch_size=20` 完成吞吐 4,241 tasks/s，关闭预取 3,156 tasks/s；代价是稀疏任务延迟从 1.1–2.2 ms 升到 12.2–26.2 ms。
- 低延迟、交互式触发或提交稀疏的场景关闭预取，或把 `prefetch_size` 降到 5 以下。
- 预取会一次取出多个任务，跨优先级的严格顺序不再成立；对顺序敏感的场景应关闭预取。
- 需要调整时优先修改 `prefetch_size`，本地队列容量和触发阈值都由它推导；1.2.1 起空队列不再叠加指数退避，稀疏任务不会被预取拖到数百毫秒。

## 事件总线

- 订阅者要快速返回。EventBus 在独立任务中异步投递，慢订阅者会延后后续事件，但不阻塞 Worker 执行。
- 默认事件队列没有上限（`event_queue_max_size=None`）。事件量大的进程应设置上限；队列满时按 `event_overflow_policy="drop"` 丢弃新事件并计数。
- 用 `pool.event_bus.get_stats()` 观察 `queue_size`、`dropped_events` 与 `slow_handler_calls`。事件只是通知，任务状态以存储为准。

## 终态清理

- 1.0.8 默认每 60 秒清理超过保留期的成功、失败与取消任务。保留期取 `terminal_retention_seconds`，为 0 时沿用任务 `ttl`（默认 3600 秒）。
- 需要事后查询任务结果或做审计时，优先调大 `terminal_retention_seconds`，而不是关闭清理后无限保留。
- 清理只作用于终态记录，不影响 `pending` / `running` 任务，也不是故障回收。

## 关闭与回收

- 服务退出使用 `shutdown(graceful=True)`，让队列中的任务执行完成；设置合理的 `timeout`，避免无限等待。
- 周期任务只有在 SQLite / Redis 且 `enable_persistence=True` 时才能跨重启恢复；memory 模式会输出一次告警。
- Redis 模式下节点 ID 必须唯一，否则心跳与孤儿回收会互相干扰。

## 可观测性

- 高频探针与周期上报用 1.2 的 `get_metrics()` 或 `on_metrics(callback, interval)`：只读计数与聚合，不加载任务实体，开销远低于 `get_stats()`。
- `get_stats()` 适合按需人工排查；高频轮询会增加存储查询压力。
- `get_health_status()` 结果缓存 5 秒，不会每次调用都触发检查；就绪 / 存活探针用它，不要用 `get_stats()`。
- 进度上报是尽力而为：任务已结束或存储暂不可写时会被丢弃，不影响任务结果。
- `get_result()` 提供 `queue_wait_ms`、`duration_ms` 与成本字段；跨任务汇总使用 `get_cost_summary()`，不要用事件计数代替存储查询。
- 指标依赖事件投递；事件被丢弃或订阅者过慢时计数会滞后。排查时同时查看 `pool.event_bus.get_stats()`。

## 上线检查表

| 检查项 | 通过标准 |
| --- | --- |
| 存储 | Redis 可重连；多节点模式下每个实例的 `node_id` 唯一；SQLite 仅用于单机低频写入，并接受多 Worker 下的串行化开销 |
| 幂等 | 同一任务重复执行不会产生重复扣款、重复通知等副作用 |
| 超时 | `task_timeout` 与任务 `ttl` 都已设置，且 `ttl` 大于正常执行时长的上界 |
| 重试 | 只对瞬时错误启用重试；业务拒绝使用 `report_failure()`；业务能接受 `retry_delay × n` 的线性延迟 |
| 断点续跑 | 长任务已保存 checkpoint，保存点之间可安全重复执行；checkpoint 体积可控；进程执行器使用父进程 API |
| 成本 | 已上报 token、API 次数与预估费用；同一任务币种一致；需要长期报表时已归档 |
| 并发 | `worker_concurrency` 与执行器类型匹配；CPU 密集任务没有超配核心数 |
| 锁 | 多节点部署使用 `TaskPoolConfig.redis()`，或直接构造时显式设置 `lock_type="redis"`；手动锁键不会与运行中的任务 ID 冲突 |
| 事件 | 订阅者快速返回；事件量大时已设置 `event_queue_max_size`；`dropped_events` 与慢回调有监控 |
| 历史保留 | 需要事后查询任务结果时，已调大 `terminal_retention_seconds`，或关闭自动清理并自行归档 |
| 周期任务 | 每个周期定义只有一个调度者；SQLite / Redis 模式下已开启持久化 |
| 停机 | 使用 `shutdown(graceful=True, timeout=...)`；预取队列与执行中任务能被排空或回收 |
| 监控 | 已接入外部指标系统；探针使用 `get_health_status()`，高频指标使用 `get_metrics()` / `on_metrics()`；不依赖单个进程的本地统计做全局判断 |

:::note

这张表用于上线前逐项确认。具体参数含义与默认值见 [配置参考](./configuration.md)，故障处理流程见 [故障恢复](../reliability/failure-recovery.md)。

:::

## 注意事项与建议

- 生产配置模板只是 Redis 多节点部署的起点：每个实例必须使用唯一 `node_id`，直接构造配置时需显式设置 `lock_type="redis"`。
- 长任务除 `task_timeout` 外还要同时调大任务级 `ttl`，否则回收器会按默认 3600 秒判定运行超时。
- 任务可能因重试、超时回收或节点宕机被再次执行，业务必须幂等；参数错误、数据校验失败等确定性结果用 `report_failure()` 终结而不是依赖重试。
- 自动重试延迟是 `retry_delay × n` 的线性延迟而非指数退避；1.11 起可用 `RetryPolicy` 配置 fixed / exponential 与延迟上限。
- 高频监控用 `get_metrics()` / `on_metrics()`，探针用 `get_health_status()`（结果缓存 5 秒），不要用 `get_stats()` 承担高频轮询或探针。
- 停机使用 `shutdown(graceful=True, timeout=...)`；周期任务只有在 SQLite / Redis 且 `enable_persistence=True` 时才能跨重启恢复。
