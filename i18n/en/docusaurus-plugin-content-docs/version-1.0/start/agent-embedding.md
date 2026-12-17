---
title: "Agent embedding"
description: "NeoTask agent embedding overview: choose the right page for waiting, context, progress, snapshot, rate limits and operations."
slug: /agent-embedding
sidebar_label: "Agent embedding"
sidebar_position: 6
---

NeoTask is an execution SDK embedded in the host process, not a standalone service. This page is navigation only; each capability has its own page.

## Use cases

- Embed NeoTask in a host process (web service, CLI or agent runtime) and quickly find the page for each capability.
- Pick the right entry when you need to wait synchronously for results, read `current_task()`, show multi-stage progress or expose `snapshot()` to a UI.
- Look up the docs for per-user / API key rate limits, result TTL control, or cluster status / dead letter / compact operations views.
- Start from a minimal runnable example to confirm the embedding approach.

## Choose by need

| Need | Page |
| --- | --- |
| Wait from a sync thread or async endpoint | [Integration: Python and HTTP](./integration.md#python) |
| Read task_id / parent / metadata in a handler | [Task links and shared context: current_task](../concepts/task-context.md) |
| Continue with the next step after parent success | [Task dependencies and chains](../concepts/task-dependencies.md) |
| Staged progress such as `2/3 · inference` | [Progress substeps](../concepts/progress.md) |
| Show runtime state to an agent/UI | [Display snapshot](../reference/snapshot.md) |
| Rate limit by user / API key | [Group limits: rate_limit_key](../concepts/group-limits.md) |
| Result TTL and manual cleanup | [Persistence and cleanup](../concepts/persistence.md) |
| cluster status / dead letters / compact | [Operations and diagnostics](../reference/operations.md) |
| FastAPI / LangGraph examples | [GitHub examples](https://github.com/neopen/neotask/tree/main/examples) |

## Short example

```python
from neotask import TaskPool, TaskPoolConfig, current_task, report_progress

async def handler(data):
    task = current_task()
    await report_progress(0.5, "inference", step=2, total_steps=3)
    return {"task_id": task.task_id, "text": data["prompt"]}

async def main():
    with TaskPool(handler, TaskPoolConfig.memory()) as pool:
        task_id = pool.submit({"prompt": "hello"}, rate_limit_key="user:42")
        result = await pool.wait_for_result_async(task_id, timeout=30)
        print(result, pool.snapshot())
```

## Boundaries

- `rate_limit_key` is process-local, not a global Redis quota.
- The process executor does not propagate ContextVar across processes; `current_task()` returns `None`.
- NeoTask does not ship an official Docker/Compose/Helm distribution; the host owns containerization.

## Notes and best practices

- `rate_limit_key` remains a process-local limit, not a global Redis quota; control quotas in the business layer when you need a global limit across nodes.
- The process executor does not propagate ContextVar across processes and `current_task()` returns `None`, so pass arguments explicitly; progress reporting and checkpoints are unavailable there too.
- NeoTask does not ship an official Docker/Compose/Helm distribution; the host owns containerization and deployment.
- This page is navigation only; for exact parameters, defaults and version differences rely on each capability page and the configuration reference.
- The minimal example uses the memory backend, which loses state on process exit; switch to SQLite / Redis and see the corresponding pages when you need persistence across restarts.
