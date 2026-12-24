---
title: "Integration guide"
description: "Integrate with web services, HTTP APIs, Python code, third-party components, agents, and workflows."
slug: /integration
sidebar_label: "Integration guide"
sidebar_position: 5
---

NeoTask has a small integration surface: create a pool inside your application process, submit tasks, and optionally subscribe to events or query metrics. The difficulty is not wiring it up but deciding which work should become asynchronous and how results flow back into the business.

## Use cases

- Wire submissions into web services, HTTP APIs, CLIs or message consumers: the entry layer only validates and submits, returning `task_id`.
- Integrate NeoTask into Python code, third-party components, agents or workflows.
- Follow the examples when task completion must flow back to business tables, frontends or monitoring systems.
- Apply the examples directly for webhook failure retries, scheduled sync with metric reporting or completion callbacks.

## Integrating with business systems {#business-system}

Split a business action into three layers:

1. **Entry layer**: a web request, message consumer or CLI validates and submits, then returns a `task_id`.
2. **Execution layer**: a worker calls domain services to perform the slow work.
3. **Write-back layer**: event callbacks or polling write status back to business tables or notify the frontend.

```python
from neotask import TaskPool

pool = TaskPool(executor=handle_export)

def request_export(user_id: str, query: dict) -> str:
    return pool.submit({"user_id": user_id, "query": query}, priority=1)
```

:::tip

Do not depend on request context (sessions, request objects) inside a task. Serialize the needed parameters into `data` and let the worker reload its resources.

:::

## HTTP / API integration {#http-api}

Typical flow: the submit endpoint returns a task ID, a query endpoint reads status, and completion events handle callbacks or write results.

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

- Keep submit endpoints idempotent: derive a request key in the business layer so double clicks do not create duplicate tasks.
- Query endpoints are read-only and trigger no side effects; for waiting, use short polling or SSE instead of blocking an HTTP request.
- Return `202 Accepted` with the task query URL so the frontend can render progress.
- Pair rate limiting with queue capacity: when the queue is full return 429 or a degraded message instead of retrying forever.

## Python integration {#python}

When integrating in Python code, first decide whether a running event loop is already present:

| Context | Recommended API | Why |
| --- | --- | --- |
| Scripts, sync functions | `submit()` / `wait_for_result()` | Drives the background loop safely |
| Async services, coroutines | `submit_async()` / `wait_for_result_async()` | Avoids nested event loops |
| Waiting on a batch | `wait_all()` / `wait_any()` | Shared deadline; `wait_all` returns in input order, `wait_any` returns the first terminal task |
| Handling one completion at a time | `iter_results_async()` (coroutine) / `as_completed()` (external thread) | 1.13 streaming result views; the sync version must not run on the event loop thread |
| Framework lifecycle | `with` / `async with` | Guarantees shutdown and resource release |
| Application startup hook | `pool.start()` | Warms up workers and storage connections |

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

Sync frameworks such as Django / Flask can create the pool during initialization and close it in an exit hook. With multi-process deployment (gunicorn workers), keep SQLite single-writer or switch to Redis.

## Third-party components {#third-party}

| Component | Integration | Notes |
| --- | --- | --- |
| Redis | `TaskPoolConfig.redis(url)` | Install `neotask[redis]`; the lock switches to the Redis implementation |
| SQLite | `TaskPoolConfig.sqlite(path)` | Local disk; single writer |
| croniter | Core dependency, used by `submit_cron()` | Five-field expressions, validated at registration |
| psutil | `neotask[monitor]` | System metrics collection; related fields degrade when absent |
| Prometheus / log platforms | Consume `get_metrics()` or `on_metrics()` | Your application exposes the endpoint; NeoTask does not bind to a monitoring system |
| HTTP clients | Call inside executors | Set timeouts and retries; reuse client connections |

Third-party SDKs are often not thread-safe. With `ThreadExecutor` or high concurrency, create a client per execution context, or use a connection pool you have verified to be concurrency-safe.

## Agent integration {#agent}

A single agent tool call is usually slow, costs money and may fail and retry, which is exactly what NeoTask covers:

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

- **Priority**: interactive conversations use `CRITICAL`; batch analysis uses `LOW`.
- **Cost and budgets**: accumulate tokens and spend with `report_cost()`, then aggregate with `get_cost_summary()`; 1.13 lets you set `max_cost` / `max_tokens` at submit and check `remaining_budget()` between calls — see [Budget guard](../concepts/budget-guard.md).
- **Streaming consumption**: handle subtasks one by one with `iter_results_async()` / `as_completed()`, or take the first terminal task with `wait_any()` — see [Multi-task waiting and streaming](../concepts/result-waiting.md).
- **Failure classes**: raise `NonRetryableError` for validation / policy rejections, and use `report_failure(..., retryable=True)` for upstream 429 / 5xx — see [RetryPolicy](../concepts/retry-policy.md#failure-classification).
- **Recovery**: call `save_checkpoint()` after each step of a multi-step agent so it does not rerun everything.
- **Parent/child links**: build the call tree with `parent_task_id`; aggregating status and cost is the caller's job.

## Workflow integration {#workflow}

NeoTask executes single tasks and does not parse a DAG. The workflow belongs to a control plane above it:

```python
# An orchestration layer such as NeoFlow decides dependencies and branches
for node in ready_nodes(dag):
    task_id = pool.submit(
        {"node": node.name, "inputs": node.inputs},
        priority=node.priority,
    )
    dag.mark_submitted(node.name, task_id)

# Completion events drive the next step
async def on_completed(task):
    dag.mark_done(task.task_id, task.result)
    for nxt in dag.ready_after(task.task_id):
        pool.submit({"node": nxt.name, "inputs": nxt.inputs})
```

The benefit: orchestration logic is tested and evolved independently, NeoTask keeps stable execution semantics, and workflow state does not depend on task-record retention.

## Integration examples {#examples}

### Webhook delivery with retries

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

### Scheduled sync plus metric reporting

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

### Write results back to a business table

```python
async def on_completed(task):
    await db.execute(
        "UPDATE exports SET status='done', file=:file WHERE task_id=:id",
        {"id": task.task_id, "file": task.result["file"]},
    )

pool.on_completed(on_completed)
```

:::note

**Related:** deployment shapes in [Deployment](./deployment.md); custom executors and recovery in [Advanced usage](./best-practices.md).

:::

## Notes and best practices

- Never depend on request context (session, request objects) inside a task; serialize the needed parameters into `data` and let the worker reload required resources.
- Split business actions into three layers — entry, execution and callback: the entry validates and submits returning `task_id`, while the callback layer writes state back via event callbacks or polling.
- Task `data` and return values must be JSON-serializable, since large objects amplify storage and network cost; hand blocking code to the thread executor.
- Events are notifications only and may be dropped by a bounded queue, so read task state from storage; critical write-backs should not rely on a single `on_completed` callback — add polling or an idempotent write-back when needed.
- In multi-node deployments ensure each instance has a unique `node_id` and enable Redis locks explicitly (`TaskPoolConfig.redis()` or a manual `lock_type="redis"`).
