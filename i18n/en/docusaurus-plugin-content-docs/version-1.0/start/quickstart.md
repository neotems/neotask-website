---
title: "Quickstart"
description: "Install NeoTask 1.2.1, submit your first task, and choose sync, async, or context manager usage."
slug: /quickstart
sidebar_label: "Quickstart"
sidebar_position: 1
---

NeoTask 1.x provides two entry points: `TaskPool` handles immediate tasks, and `TaskScheduler` handles delayed and periodic scheduling. Both use the same execution model: you provide a callable, and NeoTask handles queueing, concurrent execution, state recording and result delivery.

## Requirements

| Item | Requirement |
| --- | --- |
| Python | ≥ 3.8 |
| Core dependencies | `aiosqlite`, `croniter`, `colorama` |
| Redis backend | `pip install "neotask[redis]"` |
| System metrics | `pip install "neotask[monitor]"` |

```bash
pip install neotask
```

## Verify the installation

```bash
python -c "import neotask; print(neotask.__version__)"
# 1.2.1

neotask --version
# neotask 1.2.1
```

If the import fails, first confirm that the current Python environment matches the install location. The Redis backend and system metrics are optional dependencies; when they are missing, the memory mode still runs. Since 1.0.8 the package ships a `neotask` CLI entry point for version queries and lightweight benchmarks; see [Benchmarks](../reference/benchmarks.md) for the full benchmarks and the API details.

Since 1.1 NeoTask also provides checkpoint resume, business failure reporting, cost collection and parent/child task links; 1.2 adds the lightweight `get_metrics()` monitoring snapshot and periodic `on_metrics()` push. When you need these capabilities, start with [Checkpoints](../reliability/checkpoint.md) or [Monitoring and health checks](../reliability/monitoring.md).

## Lightweight benchmark

```bash
# Built-in 5 ms executor, 200 tasks, 10 concurrent
neotask --benchmark

# Use your own executor and output JSON
neotask --benchmark --executor my_tasks:handle --tasks 2000 --json
```

The benchmark entry point disables health checks, metrics and the reporter by default and measures only submission, completion and end-to-end latency. It is suitable for validating the environment and the executor, not as a substitute for a full load test.

## Submit your first task

The executor receives a `dict`, and its return value is stored as the task result. The return value must be JSON-serializable.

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

`TaskPool` starts automatically on the first submit; you can also call `pool.start()` explicitly.

## Three calling styles

| Style | When to use | Example |
| --- | --- | --- |
| Synchronous API | Scripts, plain functions, needing the result immediately | `submit()` + `wait_for_result()` |
| Asynchronous API | Services already inside an event loop | `await submit_async()` + `await wait_for_result_async()` |
| Context manager | Need guaranteed resource cleanup | `with TaskPool(...) as pool:` |

```python
# Asynchronous
task_id = await pool.submit_async({"value": 1})
result = await pool.wait_for_result_async(task_id, timeout=30)

# Synchronous context manager
with TaskPool(executor=handle) as pool:
    task_id = pool.submit({"value": 2})
    print(pool.wait_for_result(task_id))

# Asynchronous context manager
async with TaskPool(executor=handle) as pool:
    task_id = await pool.submit_async({"value": 3})
    print(await pool.wait_for_result_async(task_id))
```

## Submit without waiting

Background tasks usually do not need the result. After submitting, query the state or result by task ID:

```python
task_id = pool.submit({"value": 5})
pool.get_status(task_id)   # pending / running / success / failed / cancelled
pool.get_result(task_id)   # contains status, result, error and timestamps

# Blocking wait when needed
result = pool.wait_for_result(task_id, timeout=60)
```

## Batch submission

```python
task_ids = pool.submit_batch([{"value": i} for i in range(100)])
results = pool.wait_all(task_ids, timeout=60)
# {task_id: result}; the value of a failed task looks like {"error": "..."}
```

## Common errors

| Symptom | Common cause | What to do |
| --- | --- | --- |
| `ModuleNotFoundError: neotask` | Installed into another Python or virtual environment | Confirm that `python -m pip` matches the running interpreter, then reinstall |
| Redis connection failure | The `redis` extra is not installed or the address is unreachable | Install `neotask[redis]` and check `redis_url` and the network |
| Task stays `pending` | The pool is not started, concurrency is 0 or a worker failed | Call `pool.start()` explicitly and use `get_stats()` to inspect the queue and worker state |
| `wait_for_result` times out | The task is still running, or a blocking synchronous function holds the event loop | Increase the wait time; move blocking code to `ThreadExecutor` |
| `database is locked` | Several processes share the same SQLite file | 1.0.8 serializes writes within a single process; across processes still prefer a single writer, or switch to Redis |

## Next steps

- Tune concurrency, timeouts, storage and retries: [Configuration reference](./configuration.md)
- Learn about task states and events: [Task lifecycle](../concepts/task-lifecycle.md)
- Save progress in long tasks: [Checkpoints](../reliability/checkpoint.md)
- Collect tokens, API calls and duration: [Cost and timing](../reliability/cost-tracking.md)
- Deploy across nodes: [Distributed deployment](../concepts/distributed.md)

:::note

**About executor types:** When you pass a plain synchronous function, `TaskPool` wraps it as an asynchronous executor automatically; `TaskPoolConfig.executor_type` does not change this behavior. To run on a thread or in a process, pass a `ThreadExecutor` or `ProcessExecutor` instance explicitly; see [Architecture overview](../concepts/architecture.md).

:::
