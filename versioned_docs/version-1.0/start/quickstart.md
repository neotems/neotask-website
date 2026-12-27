---
title: "快速开始"
description: "安装 NeoTask {{v1.version}}，提交第一个任务，并选择同步、异步或上下文管理器用法。"
slug: /quickstart
sidebar_label: "快速开始"
sidebar_position: 1
---

NeoTask 1.x 提供两个入口：`TaskPool` 负责即时任务，`TaskScheduler` 负责任务的延时与周期调度。两者执行模型相同：你提供一个可调用对象，NeoTask 负责排队、并发执行、状态记录与结果回传。

## 使用场景

- 首次安装 NeoTask 并提交第一个任务，确认环境可用。
- 选择同步、异步或上下文管理器调用方式，以及只提交不等待、批量提交时参考示例。
- 试用 1.6 持久化事件、1.7 幂等提交与结构化字段、1.11 父成功后执行、1.12 生产预设与等待增强、1.13 流式回收 / 预算护栏 / 重试分类等可选能力。
- 遇到安装或运行常见错误时快速对照处理。

## 环境要求

| 项目 | 要求 |
| --- | --- |
| Python | ≥ 3.10（已验证 3.10–3.13；3.8 / 3.9 已 EOL） |
| 许可证 | Apache-2.0 |
| 基础依赖 | `aiosqlite`、`croniter`、`colorama` |
| Redis 后端 | `pip install "neotask[redis]"` |
| 系统指标 | `pip install "neotask[monitor]"` |
| Web 操作台 | `pip install "neotask[ui]"` |

```bash
pip install neotask
```

## 安装校验

```bash
python -c "import neotask; print(neotask.__version__)"
# {{v1.version}}

neotask --version
# neotask {{v1.version}}
```

如果导入失败，先确认当前 Python 环境与安装位置一致。Redis 后端和系统指标是可选依赖，未安装时不影响内存模式运行。1.0.8 起安装包提供 `neotask` 命令行入口，支持版本查询与轻量基准；完整基准与 API 说明见 [性能基准](../reference/benchmarks.md)。

1.3 起支持人工介入（等待与信号），1.4 提供 Web 操作台，1.5 增加分组限流与周期 slot 去重，1.6 引入可靠持久化事件，1.7 增加幂等提交与结构化任务字段，1.8 提供自定义执行器与 `executor_options` 透传，1.9 增加系统内部优先级、运维工具与单机多进程，1.10 补齐智能体嵌入与本地运维，1.11 新增单父任务依赖、重试策略、任务解释与优先级调整，1.12 增加生产预设、`wait_any` 与等待快路径，1.13 新增流式结果回收、预算护栏与重试分类。需要这些能力时，从 [自定义执行器](../concepts/custom-executor.md)、[任务依赖](../concepts/task-dependencies.md)、[重试策略](../concepts/retry-policy.md)、[多任务等待与流式回收](../concepts/result-waiting.md)、[预算护栏](../concepts/budget-guard.md) 或 [API 参考](../reference/api-reference.md) 开始。

## 轻量性能自测

```bash
# 内置 5 ms 执行器，200 个任务，10 并发
neotask --benchmark

# 用自己的执行器并输出 JSON
neotask --benchmark --executor my_tasks:handle --tasks 2000 --json
```

基准入口默认关闭健康检查、指标与 Reporter，只测量提交、完成与端到端延迟。它适合验证环境与执行器，不替代完整压测。

## 提交第一个任务

执行器接收一个 `dict`，返回值会作为任务结果保存。返回值必须可 JSON 序列化。

```python
import asyncio
from neotask import TaskPool

async def handle(data):
    await asyncio.sleep(0.1)
    return {"value": data["value"] * 2}

pool = TaskPool(executor=handle)
task_id = pool.submit({"value": 21})
result = pool.wait_for_result(task_id)
print(result)  # {'value': 42}
pool.shutdown()
```

`TaskPool` 首次提交时会自动启动，也可以显式调用 `pool.start()`。

## 三种调用方式

| 方式 | 适用场景 | 示例 |
| --- | --- | --- |
| 同步 API | 脚本、普通函数、需要立即拿结果 | `submit()` + `wait_for_result()` |
| 异步 API | 已在事件循环中的服务 | `await submit_async()` + `await wait_for_result_async()` |
| 上下文管理器 | 需要确保资源释放 | `with TaskPool(...) as pool:` |

```python
# 异步
task_id = await pool.submit_async({"value": 1})
result = await pool.wait_for_result_async(task_id, timeout=30)

# 同步上下文管理器
with TaskPool(executor=handle) as pool:
    task_id = pool.submit({"value": 2})
    print(pool.wait_for_result(task_id))

# 异步上下文管理器
async with TaskPool(executor=handle) as pool:
    task_id = await pool.submit_async({"value": 3})
    print(await pool.wait_for_result_async(task_id))
```

## 只提交，不等待

后台任务通常不需要等待结果。提交后通过任务 ID 查询状态或结果：

```python
task_id = pool.submit({"value": 5})
pool.get_status(task_id)   # pending / running / success / failed / cancelled
pool.get_result(task_id)   # 包含 status、result、error、时间戳

# 需要时可阻塞等待
result = pool.wait_for_result(task_id, timeout=60)
```

## 批量提交

```python
task_ids = pool.submit_batch([{"value": i} for i in range(100)])
results = pool.wait_all(task_ids, timeout=60)
# 1.7 起返回与输入顺序一致的结果视图列表；
# 失败任务也在列表中，不存在或未结束的位置为 None
```

## 可选：可靠持久化事件（1.6）

需要进程重启后补做回调或审计任务历史时，开启持久化事件：

```python
from neotask import EventStoreConfig, TaskPool, TaskPoolConfig

config = TaskPoolConfig.sqlite("tasks.db")
config.event_store = EventStoreConfig(enabled=True)

with TaskPool(executor=handle, config=config) as pool:
    pool.register_event_consumer("audit", audit_handler, start_from="earliest")
    task_id = pool.submit({"value": 1})
    print(pool.list_task_events(task_id))
```

事件与任务状态同事务写入，消费者按位点至少一次投递。完整配置、游标、死信与只读视图见 [可靠持久化事件](../reliability/event-store.md)。

## 可选：幂等提交与结构化字段（1.7）

同一业务请求可能被重复提交时，传入 `idempotency_key`；同键同参数只会创建一个任务，同键不同参数会抛出幂等冲突。`task_type`、`batch_id`、`tags` 与 `metadata` 用于后续检索。

```python
from neotask import TaskQuery

task_id = pool.submit(
    {"order_id": 42},
    idempotency_key="order-42",
    task_type="etl",
    batch_id="batch-2026-12",
    tags=["sync", "order"],
    metadata={"region": "cn"},
)

same_id = pool.submit({"order_id": 42}, idempotency_key="order-42")
assert same_id == task_id

tasks = pool.query_tasks(TaskQuery(task_type="etl", tags=["sync"]))
count = pool.count_tasks(TaskQuery(batch_id="batch-2026-12"))
```

`metadata` 只有登记在 `metadata_index_keys` 中的键才能用于查询，未登记会抛 `UnsupportedQueryError`。完整参数与返回语义见 [API 参考](../reference/api-reference.md)。

## 可选：父成功后执行（1.11）

```python
from neotask import RetryPolicy

parent = pool.submit({"step": "fetch"})
child = pool.submit(
    {"step": "transform"},
    depends_on=parent,
    retry_policy=RetryPolicy(max_retries=3, delay=1, backoff="exponential", max_delay=10),
)
result = pool.wait_for_result(child, timeout=60)

# 一次提交顺序链；父结果注入到 data["__parent_result__"]
ids = pool.submit_chain(
    [{"data": {"step": "draft"}}, {"data": {"step": "publish"}}],
    inject_parent_result=True,
)
```

父任务成功前，子任务保持 `pending` 且不占队列；父失败、取消或缺失会传播稳定错误码。详见 [任务依赖与链式提交](../concepts/task-dependencies.md) 与 [重试策略](../concepts/retry-policy.md)。

## 常见错误

| 现象 | 常见原因 | 处理 |
| --- | --- | --- |
| `ModuleNotFoundError: neotask` | 安装到了另一个 Python 或虚拟环境 | 确认 `python -m pip` 与运行解释器一致，重新安装 |
| Redis 连接失败 | 未安装 `redis` 扩展或地址不可达 | 安装 `neotask[redis]`，检查 `redis_url` 与网络 |
| 任务一直 `pending` | 池未启动、并发为 0 或 Worker 异常 | 显式调用 `pool.start()`，用 `get_stats()` 查看队列与 Worker 状态 |
| `wait_for_result` 超时 | 任务仍在执行，或同步阻塞函数占住了事件循环 | 调大等待时间；阻塞代码改用 `ThreadExecutor` |
| `database is locked` | 多个进程共用同一个 SQLite 文件 | 1.0.8 已串行化单进程内写入；跨进程仍建议单写入者，或改用 Redis |

## 下一步

- 调整并发、超时、存储与重试：[配置参考](./configuration.md)
- 实现并注册自定义执行器：[自定义执行器](../concepts/custom-executor.md)
- 了解任务状态与事件：[任务生命周期](../concepts/task-lifecycle.md)
- 父成功后串行执行：[任务依赖与链式提交](../concepts/task-dependencies.md)
- 配置退避与上限：[重试策略 RetryPolicy](../concepts/retry-policy.md)
- 排查阻塞与重试原因：[任务解释 explain_task](../reference/task-explanation.md)
- 需要审批或人工介入：[等待与信号](../concepts/human-in-the-loop.md)
- 限制第三方 API 并发：[分组限流与周期去重](../concepts/group-limits.md)
- 可靠回调、审计与重启续读：[可靠持久化事件](../reliability/event-store.md)
- 浏览器里查看与操作任务：[Web 操作台](../reference/web-console.md)
- 长任务保存进度：[断点续跑](../reliability/checkpoint.md)
- 部署多节点：[分布式部署](../concepts/distributed.md)

:::note

**关于执行器类型**：传入普通同步函数时，`TaskPool` 会自动包装为异步执行器；`TaskPoolConfig.executor_type` 不会改变这一行为。需要在线程或进程中执行，请显式传入 `ThreadExecutor` 或 `ProcessExecutor` 实例，参见 [架构概览](../concepts/architecture.md)。

:::

## 注意事项与建议

- 传入普通同步函数时 `TaskPool` 会自动包装为异步执行器，`TaskPoolConfig.executor_type` 不会改变这一行为；需要线程或进程执行时显式传入 `ThreadExecutor` 或 `ProcessExecutor` 实例。
- 基础依赖为 `aiosqlite`、`croniter`、`colorama`；Redis 后端需 `neotask[redis]`，系统指标需 `neotask[monitor]`，Web 操作台需 `neotask[ui]`。
- 任务一直 `pending` 时先确认池已启动、并发不为 0 且 Worker 正常；`wait_for_result` 超时后任务可能仍在执行，阻塞代码应改用 `ThreadExecutor`。
- SQLite 单进程内写入已串行化，但多进程共用同一 SQLite 文件仍会遇到 `database is locked`，建议单写入者或改用 Redis。
- Python 要求 ≥ 3.10（已验证 3.10–3.13），3.8 / 3.9 已 EOL。
