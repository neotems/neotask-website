---
title: "API 参考"
description: "TaskPool 与 TaskScheduler 的公开方法、1.2 新增 API、参数默认值与返回语义。"
slug: /api-reference
sidebar_label: "API 参考"
sidebar_position: 1
---

公开入口为 `TaskPool` 与 `TaskScheduler`。除特别标注外，每个同步方法都有一个同名的 `_async` 版本，参数与返回值一致。当前文档基线为 1.2.1，标注“1.1”与“1.2”的方法与事件为新增能力。

```python
from neotask import TaskPool, TaskScheduler, TaskPoolConfig, SchedulerConfig
```

## TaskPool

```python
TaskPool(executor=None, config=None)
```

`executor` 可以是普通函数、协程函数或 `TaskExecutor` 实例；为 `None` 时使用返回固定结果的默认执行器。

### 生命周期与提交

| 方法 | 说明 |
| --- | --- |
| `start()` | 显式启动；首次提交也会自动启动 |
| `shutdown(graceful=True, timeout=30)` | 停止接收新任务，等待队列清空后关闭 |
| `submit(data, task_id=None, priority=NORMAL, delay=0, ttl=3600, parent_task_id=None, resume_from_checkpoint=False)` | 提交任务，返回任务 ID；`resume_from_checkpoint` 需配合显式 `task_id` |
| `submit_batch(tasks, priority=NORMAL, ttl=3600, partial_on_error=False)` | 逐条提交任务列表，返回 ID 列表；不支持父子关联参数 |
| `create_pending_task(data, task_id=None, priority=NORMAL, ttl=3600, resume_from_checkpoint=False)` | 只创建记录，不入队 |
| `enqueue_task(task_id)` | 把 `pending` 任务入队；非 `pending` 返回 `False` |

### 等待与查询

| 方法 | 说明 |
| --- | --- |
| `wait_for_result(task_id, timeout=300)` | 等待并返回结果；失败、取消或超时抛异常 |
| `wait_all(task_ids, timeout=300)` | 逐项等待，返回 `{task_id: result}` |
| `get_status(task_id)` | 状态字符串或 `None` |
| `get_result(task_id)` | 结果摘要字典或 `None` |
| `get_task(task_id)` | 完整任务字典或 `None` |
| `task_exists(task_id)` | 任务是否存在 |

### 任务管理

| 方法 | 说明 |
| --- | --- |
| `cancel(task_id)` | 移除队列项并置为 `cancelled`；仅 `pending` / `running` 有效 |
| `retry(task_id, delay=0)` | 重置终态任务并重新入队 |
| `delete(task_id)` | 删除任务记录 |
| `cleanup_terminal_tasks()` / `cleanup_terminal_tasks_async()` | 立即清理已过保留期的终态任务，返回删除数量 |
| `pause()` / `resume()` | 暂停 / 恢复出队，仍可继续入队 |
| `clear_queue()` | 清空队列；不修改已创建的任务记录 |

### 断点续跑（1.1）

| 方法 | 说明 |
| --- | --- |
| `save_checkpoint(task_id, state)` | 保存完整状态快照，返回新版本号；任务不存在或未启用时返回 `0` |
| `load_checkpoint(task_id)` | 读取最近一次 checkpoint；没有或未启用时返回 `None` |

执行器内部使用模块级函数：异步任务用 `await save_checkpoint(state)` / `await load_checkpoint()`，线程任务用 `save_checkpoint_sync()` / `load_checkpoint_sync()`；进程执行器由父进程调用上表方法。详见 [断点续跑](../reliability/checkpoint.md)。

### 成本、失败与关联（1.1）

| 方法 | 说明 |
| --- | --- |
| `get_children(task_id)` | 按 `parent_task_id` 返回子任务 ID 列表，创建时间升序 |
| `get_parent(task_id)` | 返回父任务 ID，没有时返回 `None` |
| `report_failure(task_id, reason, detail="")` | 外部终结业务失败任务；仅 `running` 状态生效，不进入自动重试 |
| `report_cost(task_id, tokens_in=0, tokens_out=0, api_calls=0, estimated_cost=None, currency=None)` | 累加任务成本；终态任务也可追加 |
| `get_cost_summary(task_ids=None)` | 聚合成本，返回任务数、token、API 次数、金额与币种；`None` 表示全部任务 |

执行器内部使用 `report_failure(reason, detail)` 与 `report_cost(...)`，两者都是同步函数。详见 [故障恢复](../reliability/failure-recovery.md) 与 [成本与耗时](../reliability/cost-tracking.md)。

### Blackboard（1.1，仅 memory）

| 方法 | 说明 |
| --- | --- |
| `context_set(key, value, ttl=None)` | 写入进程内共享上下文；`ttl` 为秒，`None` 表示不过期 |
| `context_get(key)` | 读取；不存在或过期返回 `None` |
| `context_delete(key)` | 删除；返回是否命中 |

非 memory 后端调用时抛 `UnsupportedFeatureError`。作用域为当前 `TaskPool` 实例，不跨进程、不持久化。详见 [任务关联与共享上下文](../concepts/task-context.md)。

### 统计与健康

| 方法 | 说明 |
| --- | --- |
| `get_stats()` | 队列、任务计数、指标、回收与预取摘要 |
| `get_metrics()` | 1.2 轻量监控快照：计数、各优先级队列深度、最老待处理任务年龄、重试队列、存储健康与断点数量，不加载任务实体 |
| `on_metrics(handler, interval=60)` | 1.2 周期推送 `get_metrics()` 快照；返回取消订阅的函数 |
| `get_worker_stats()` | 各 Worker 的忙碌状态与计数 |
| `get_health_status()` | 存储、队列、系统健康检查；缓存 5 秒 |
| `get_queue_size()` | 优先队列与延时队列总数 |

`get_metrics()` 只读取计数与聚合查询，适合探针与高频上报；需要完整任务明细时仍使用 `get_stats()` 或 `get_task()`。详见 [监控与健康检查](../reliability/monitoring.md)。

### 锁与节点

| 方法 | 说明 |
| --- | --- |
| `acquire_lock(task_id, ttl=30)` | 获取 `task:{task_id}` 锁 |
| `release_lock(task_id)` | 释放本实例持有的锁 |
| `get_active_nodes()` | Redis 模式下的活跃节点列表 |
| `is_leader()` | 始终返回 `False` |

### 事件

| 方法 / 属性 | 说明 |
| --- | --- |
| `event_bus` | 只读属性，返回内部 `EventBus`；调用 `get_stats()` 查看队列与丢弃计数 |
| `on_created(handler)` | `task.created` |
| `on_started(handler)` | `task.started` |
| `on_completed(handler)` | `task.completed` |
| `on_failed(handler)` | `task.failed` |
| `on_cancelled(handler)` | `task.cancelled` |
| `on_progress(handler)` | `task.progress` |
| `on_reclaimed(handler)` | `task.reclaimed` |
| `event_bus.subscribe("task.checkpointed", handler)` | `task.checkpointed`（1.1），`data` 为 `{"version": n}` |
| `event_bus.subscribe("task.cost_reported", handler)` | `task.cost_reported`（1.1），`data` 为本次上报明细 |

1.1 新增的两个事件没有 `on_*` 便捷方法，只能通过 `event_bus.subscribe()` 订阅。

## TaskScheduler

```python
TaskScheduler(executor=None, config=None)
```

内部创建一个 `TaskPool`，并增加延时、周期与 Cron 调度。以下方法除 `get_periodic_*` 等同步专用项外，同样存在 `_async` 版本。

### 延时任务

| 方法 | 说明 |
| --- | --- |
| `submit_delayed(data, delay_seconds, task_id=None, priority=NORMAL, ttl=3600)` | 延迟执行一次 |
| `submit_at(data, execute_at, task_id=None, priority=NORMAL, ttl=3600)` | 在指定时间执行一次 |

### 周期任务

| 方法 | 说明 |
| --- | --- |
| `submit_interval(data, interval_seconds, task_id=None, priority=NORMAL, run_immediately=True, max_runs=None, name="", missed_policy=None)` | 固定间隔执行 |
| `submit_cron(data, cron_expr, task_id=None, priority=NORMAL, max_runs=None, name="", missed_policy=None)` | Cron 表达式执行 |
| `get_periodic_tasks()` | 列出周期任务 |
| `get_periodic_task(task_id)` | 查询单个周期任务 |
| `pause_periodic(task_id)` | 暂停周期任务 |
| `resume_periodic(task_id)` | 恢复周期任务 |
| `cancel_periodic(task_id)` | 删除周期任务 |

### 委托给 TaskPool 的方法

| 方法 | 说明 |
| --- | --- |
| `submit(...)` / `submit_async(...)` | 同 TaskPool |
| `wait_for_result(...)` | 同 TaskPool |
| `get_status` / `get_result` / `get_task` / `task_exists` | 同 TaskPool |
| `cancel` / `delete` / `retry` | 先尝试周期任务，再操作普通任务 |
| `get_stats` / `get_queue_size` / `get_health_status` | 汇总周期与时间轮统计 |
| `event_bus` | 返回内部 TaskPool 的 EventBus |
| `pause` / `resume` / `clear_queue` | 同 TaskPool |
| `get_children` / `get_parent` | 同 TaskPool |
| `report_failure` / `report_cost` / `get_cost_summary` | 同 TaskPool |
| `save_checkpoint` / `load_checkpoint` | 同 TaskPool |
| `context_set` / `context_get` / `context_delete` | 同 TaskPool；仅 memory 后端 |
| `on_created` 等 6 个回调 | 同 TaskPool；无 `on_reclaimed` |

## 返回值语义

| 方法 | 成功 | 失败 / 不存在 |
| --- | --- | --- |
| `submit*` | 任务 ID 字符串 | 队列满抛 `QueueFullError`；ID 重复抛 `TaskAlreadyExistsError` |
| `wait_for_result` | 执行器返回值 | 抛异常；超时抛 `TimeoutError` |
| `get_status` / `get_result` / `get_task` | 对应数据 | `None` |
| `cancel` / `retry` / `delete` | `True` | `False` |
| `save_checkpoint` | 新版本号 | `0`（任务不存在或未启用） |
| `load_checkpoint` | 状态字典 | `None` |
| `report_failure` / `report_cost` | `True` | `False`（状态不符或任务不存在） |
| `get_children` / `get_parent` | ID 列表 / 父 ID | 空列表 / `None` |
| `get_cost_summary` | 聚合字典 | 零值字典（未知 ID 被忽略） |

## 异常

| 异常 | 触发场景 |
| --- | --- |
| `TaskSchedulerError` | 所有异常的基类 |
| `TaskNotFoundError` | 等待不存在的任务 |
| `TaskAlreadyExistsError` | 使用已存在的 `task_id` 提交，包括任务已进入终态 |
| `QueueFullError` | 队列达到 `queue_max_size` |
| `BatchSubmitError` | 批量提交中存在失败项且已回滚；读取 `index` 与 `cause` 定位失败项 |
| `TimeoutError` | `wait_for_result` 超时 |
| `UnsupportedFeatureError` | 当前存储后端不支持该能力，例如非 memory 后端调用 Blackboard |
| `TaskError` | 已定义但当前版本未使用 |

## 命令行与轻量基准

1.0.8 起安装包提供 `neotask` 入口，等价于 `python -m neotask`：

```bash
neotask --version
neotask --help
neotask --benchmark --tasks 2000 --concurrency 10 --json
```

| 参数 | 说明 |
| --- | --- |
| `--executor MODULE:FUNC` | 执行器，也支持 `./bench.py:func` 文件路径形式 |
| `--tasks` / `--concurrency` | 任务数与 Worker 并发，默认 200 / 10 |
| `--warmup` / `--timeout` | 预热任务数与等待超时 |
| `--payload` | JSON 任务数据模板，默认 `{"index": i}` |
| `--no-prefetch` | 关闭 Worker 预取 |
| `--json` | 输出 JSON，便于 CI 或脚本消费 |

代码内可调用 `run_benchmark()` / `run_benchmark_async()`，返回 `BenchmarkResult`；基准默认关闭健康检查、指标与 Reporter。

## 其他导出

`neotask` 还导出执行器、存储、队列、锁、监控与分布式组件：`AsyncExecutor`、`ThreadExecutor`、`ProcessExecutor`、`MemoryTaskRepository`、`SQLiteTaskRepository`、`RedisTaskRepository`、`MemoryCheckpointRepository`、`SQLiteCheckpointRepository`、`RedisCheckpointRepository`、`PriorityQueue`、`DelayedQueue`、`MemoryLock`、`RedisLock`、`WatchDog`、`MetricsCollector`、`HealthChecker`、`NodeManager`、`Coordinator` 等。

1.1 新增的执行器内函数 `report_failure`、`report_cost`、`save_checkpoint`、`load_checkpoint` 与同步版本 `save_checkpoint_sync`、`load_checkpoint_sync` 也直接导出。完整列表见 `neotask.__all__`。
