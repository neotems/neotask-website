---
title: "集成指南"
description: "与 Web 服务、HTTP API、Python 代码、第三方组件、Agent 与工作流集成。"
slug: /integration
sidebar_label: "集成指南"
sidebar_position: 5
---

NeoTask 的集成面很小：在应用进程内创建一个池，提交任务，按需订阅事件或查询指标。难度主要不在接入，而在决定「哪些工作应该异步化」以及「任务结果如何回到业务」。本文给出常见集成形态。

## 使用场景

- 把任务提交接入 Web 服务、HTTP API、CLI 或消息消费入口：入口层只做校验与提交并返回 `task_id`。
- 在 Python 代码、第三方组件、Agent 或工作流中集成 NeoTask。
- 需要把任务完成状态回流到业务表、前端或监控系统时参考示例。
- 需要 Webhook 失败重试、定时同步 + 指标上报或完成回调写法时直接套用示例。

## 与业务系统集成 {#business-system}

推荐把业务动作拆成三层：

1. **入口层**：Web 请求、消息消费或 CLI 只做校验与提交，返回 `task_id`。
2. **执行层**：Worker 调用领域服务，执行耗时操作。
3. **回流层**：通过事件回调或轮询把状态写回业务表，或通知前端。

```python
from neotask import TaskPool

pool = TaskPool(executor=handle_export)

def request_export(user_id: str, query: dict) -> str:
    return pool.submit({"user_id": user_id, "query": query}, priority=1)
```

:::tip

不要在任务里直接依赖请求上下文（session、request 对象）。把必要参数序列化进 `data`，Worker 重新加载所需资源。

:::

## HTTP / API 集成 {#http-api}

典型流程：提交接口返回任务 ID，查询接口读取状态，完成事件负责回调或写入结果表。

```python
from fastapi import FastAPI, HTTPException
from neotask import TaskPool

app = FastAPI()
pool = TaskPool(executor=handle)

@app.post("/exports")
def create_export(payload: dict):
    task_id = pool.submit({"query": payload}, priority=1)
    return {"task_id": task_id, "status": "queued"}

@app.get("/tasks/{task_id}")
def get_task(task_id: str):
    result = pool.get_result(task_id)
    if result is None:
        raise HTTPException(status_code=404, detail="task not found")
    return result
```

- 提交接口保持幂等：由业务侧生成请求键，避免重复点击产生重复任务。
- 查询接口只读，不触发副作用；需要等待时使用短轮询或 SSE，而不是让 HTTP 请求长时间阻塞。
- 返回 `202 Accepted` 与任务查询地址，前端据此展示进度。
- 限流与队列容量配合：队列满时返回 429 或降级提示，而不是无限重试。

## Python 集成 {#python}

在 Python 代码中集成时，先判断调用位置是否已有事件循环：

| 场景 | 推荐接口 | 原因 |
| --- | --- | --- |
| 脚本、同步函数 | `submit()` / `wait_for_result()` | 内部安全驱动后台循环 |
| 异步服务、协程 | `submit_async()` / `wait_for_result_async()` | 避免嵌套事件循环 |
| 批量等待全部结果 | `wait_all()` / `wait_any()` | 共享截止时间；`wait_all` 按输入顺序返回，`wait_any` 取首个终态任务 |
| 完成一条处理一条 | `iter_results_async()`（协程）/ `as_completed()`（外部线程） | 1.13 流式结果视图片；同步版本不可在事件循环线程内调用 |
| 框架生命周期 | `with` / `async with` | 确保关闭与资源释放 |
| 应用启动钩子 | `pool.start()` | 预热 Worker 与存储连接 |

```python
from contextlib import asynccontextmanager
from fastapi import FastAPI
from neotask import TaskPool, TaskPoolConfig

@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.pool = TaskPool(executor=handle, config=TaskPoolConfig.sqlite("/data/app.db"))
    yield
    app.state.pool.shutdown(graceful=True, timeout=30)

app = FastAPI(lifespan=lifespan)
```

Django / Flask 等同步框架可在应用初始化时创建池，在进程退出钩子中关闭。多进程部署（gunicorn 多 worker）时注意：SQLite 保持单写入者，或改用 Redis。

## 第三方组件集成 {#third-party}

| 组件 | 集成方式 | 注意点 |
| --- | --- | --- |
| Redis | `TaskPoolConfig.redis(url)` | 安装 `neotask[redis]`；锁自动切换为 Redis 实现 |
| SQLite | `TaskPoolConfig.sqlite(path)` | 本地磁盘；单写入者 |
| croniter | 核心依赖，`submit_cron()` 使用 | 五段式表达式，注册时校验 |
| psutil | `neotask[monitor]` | 系统指标采集；未安装时相关字段降级 |
| Prometheus / 日志平台 | 消费 `get_metrics()` 或 `on_metrics()` | 由应用侧暴露指标端点，NeoTask 不绑定具体监控系统 |
| HTTP 客户端 | 在执行器内调用 | 设置超时与重试；客户端连接应复用 |

第三方 SDK 通常不是线程安全的。使用 `ThreadExecutor` 或高并发时，为每个执行上下文创建独立客户端，或使用连接池并确认并发安全。

## Agent 集成 {#agent}

Agent 的一次工具调用往往耗时长、成本可计量、可能失败重试，正好落在 NeoTask 的能力范围内：

```python
from neotask import TaskPool, report_progress, report_cost

async def run_agent_step(data):
    for i, step in enumerate(data["steps"]):
        await report_progress((i + 1) / len(data["steps"]), step["name"])
        result = await call_tool(step)
        await report_cost(
            tokens_in=result.usage.input_tokens,
            tokens_out=result.usage.output_tokens,
            api_calls=1,
            estimated_cost=result.cost,
            currency="USD",
        )
    return {"ok": True}

pool = TaskPool(executor=run_agent_step)
parent = pool.submit({"steps": plan}, priority=0)
for sub in subtasks:
    pool.submit({"steps": [sub]}, parent_task_id=parent)
```

- **优先级**：交互式对话用 `CRITICAL`，批处理分析用 `LOW`。
- **成本与预算**：用 `report_cost()` 累加 token 与费用，再用 `get_cost_summary()` 聚合；1.13 可在提交时设置 `max_cost` / `max_tokens` 并在调用之间检查 `remaining_budget()`，详见 [预算护栏](../concepts/budget-guard.md)。
- **流式消费**：子任务完成一条处理一条用 `iter_results_async()` / `as_completed()`；只取首个终态用 `wait_any()`，详见 [多任务等待与流式回收](../concepts/result-waiting.md)。
- **失败分类**：确定性校验 / 策略拒绝抛 `NonRetryableError`，上游 429 / 5xx 用 `report_failure(..., retryable=True)`，详见 [重试策略](../concepts/retry-policy.md#failure-classification)。
- **恢复**：多步 Agent 在每步后 `save_checkpoint()`，避免重跑全部步骤。
- **父子关联**：用 `parent_task_id` 建立调用树；汇总完成状态与成本由调用方负责。

## 工作流集成 {#workflow}

NeoTask 只负责执行单个任务，不解析 DAG。工作流由上层控制面负责：

```python
# NeoFlow 之类的编排层决定依赖与分支
for node in ready_nodes(dag):
    task_id = pool.submit(
        {"node": node.name, "inputs": node.inputs},
        priority=node.priority,
    )
    dag.mark_submitted(node.name, task_id)

# 任务完成事件驱动下一步
async def on_completed(task):
    dag.mark_done(task.task_id, task.result)
    for nxt in dag.ready_after(task.task_id):
        pool.submit({"node": nxt.name, "inputs": nxt.inputs})
```

这样做的好处是：编排逻辑可独立测试与演进，NeoTask 保持稳定的执行语义；工作流状态不依赖任务记录的保留期。

## 集成示例 {#examples}

### Webhook 失败重试

```python
import httpx
from neotask import TaskPool, TaskPoolConfig

async def deliver(data):
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.post(data["url"], json=data["payload"])
        resp.raise_for_status()
        return {"status": resp.status_code}

pool = TaskPool(
    executor=deliver,
    config=TaskPoolConfig(max_retries=5, retry_delay=2.0),
)
pool.submit({"url": "https://example.com/hook", "payload": {"id": 1}}, priority=1)
```

### 定时同步 + 指标上报

```python
from neotask import SchedulerConfig, TaskScheduler

scheduler = TaskScheduler(
    executor=sync_catalog,
    config=SchedulerConfig.redis("redis://redis:6379/0"),
)
scheduler.submit_interval({"source": "catalog"}, interval_seconds=300, name="catalog-sync")

def push(snapshot):
    statsd.gauge("neotask.queue.pending", snapshot["pending"])
    statsd.gauge("neotask.oldest_pending_age", snapshot["oldest_pending_age_seconds"] or 0)

scheduler.on_metrics(push, interval=10)
```

### 任务完成后写回业务表

```python
async def on_completed(task):
    await db.execute(
        "UPDATE exports SET status='done', file=:file WHERE task_id=:id",
        {"id": task.task_id, "file": task.result["file"]},
    )

pool.on_completed(on_completed)
```

:::note

**相关**：部署形态见 [部署指南](./deployment.md)；执行器与并发选型见 [最佳实践](./best-practices.md)；失败与回收策略见 [故障恢复](../reliability/failure-recovery.md)。

:::

## 注意事项与建议

- 不要在任务里直接依赖请求上下文（session、request 对象）；把必要参数序列化进 `data`，由 Worker 重新加载所需资源。
- 推荐把业务动作拆成入口层、执行层与回流层：入口只做校验与提交并返回 `task_id`，回流层通过事件回调或轮询把状态写回业务。
- 任务 `data` 与返回值需可 JSON 序列化，大对象会放大存储与网络开销；阻塞代码应交给线程执行器。
- 事件只是通知且可能被有界队列丢弃，任务状态以存储查询为准；关键回流不要只依赖一次 `on_completed` 回调，必要时补轮询或幂等写回。
- 多节点部署时确保每个实例 `node_id` 唯一并显式启用 Redis 锁（`TaskPoolConfig.redis()` 或手工设置 `lock_type="redis"`）。
