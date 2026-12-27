---
title: "Quickstart"
description: "Install NeoTask {{v1.version}}, submit your first task, and choose sync, async, or context manager usage."
slug: /quickstart
sidebar_label: "Quickstart"
sidebar_position: 1
---

NeoTask 1.x provides two entry points: `TaskPool` handles immediate tasks, and `TaskScheduler` handles delayed and periodic scheduling. Both use the same execution model: you provide a callable, and NeoTask handles queueing, concurrent execution, state recording and result delivery.

## Use cases

- Install NeoTask for the first time and submit your first task to confirm the environment works.
- Choose between sync, async or context manager usage, and follow the examples for fire-and-forget and batch submission.
- Try optional capabilities such as 1.6 durable events, 1.7 idempotent submission and structured fields, 1.11 run-after-parent-success, 1.12 production presets and wait enhancements, and 1.13 streaming results / budget guard / failure classes.
- Quickly match common installation or runtime errors to fixes.

## Requirements

| Item | Requirement |
| --- | --- |
| Python | ≥ 3.10 (validated on 3.10–3.13; 3.8 / 3.9 are EOL) |
| License | Apache-2.0 |
| Core dependencies | `aiosqlite`, `croniter`, `colorama` |
| Redis backend | `pip install "neotask[redis]"` |
| System metrics | `pip install "neotask[monitor]"` |
| Web console | `pip install "neotask[ui]"` |

```bash
pip install neotask
```

## Verify the installation

```bash
python -c "import neotask; print(neotask.__version__)"
# {{v1.version}}

neotask --version
# neotask {{v1.version}}
```

If the import fails, first confirm that the current Python environment matches the install location. The Redis backend and system metrics are optional dependencies; when they are missing, the memory mode still runs. Since 1.0.8 the package ships a `neotask` CLI entry point for version queries and lightweight benchmarks; see [Benchmarks](../reference/benchmarks.md) for the full benchmarks and the API details.

Since 1.3 NeoTask supports human-in-the-loop work (waiting and signals); 1.4 provides the Web console; 1.5 adds group limits and periodic slot deduplication; 1.6 introduces reliable durable events; 1.7 adds idempotent submission and structured task fields with queries; 1.8 adds custom executors and `executor_options` pass-through; 1.9 adds system-internal priorities, operations tools and single-host multiprocessing; 1.10 completes agent embedding and local operations; 1.11 adds single-parent task dependencies, retry policies, task explanation and priority updates; 1.12 adds production presets, `wait_any` and the completion-notification fast path; 1.13 adds streaming result views, budget guard and failure classes. When you need these capabilities, start with [Custom executors](../concepts/custom-executor.md), [Task dependencies](../concepts/task-dependencies.md), [RetryPolicy](../concepts/retry-policy.md), [Multi-task waiting and streaming](../concepts/result-waiting.md), [Budget guard](../concepts/budget-guard.md) or the [API reference](../reference/api-reference.md).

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
# Since 1.7 this returns a list of result views in the same order as the input;
# failed tasks are included, and missing or unfinished positions are None
```

## Optional: reliable persistent events (1.6)

Enable persistent events when callbacks must be replayed after a process restart, or when you need to audit task history:

```python
from neotask import EventStoreConfig, TaskPool, TaskPoolConfig

config = TaskPoolConfig.sqlite("tasks.db")
config.event_store = EventStoreConfig(enabled=True)

with TaskPool(executor=handle, config=config) as pool:
    pool.register_event_consumer("audit", audit_handler, start_from="earliest")
    task_id = pool.submit({"value": 1})
    print(pool.list_task_events(task_id))
```

Events are written in the same transaction as task state, and consumers receive at-least-once delivery from their offset. For the full configuration, cursors, dead letters and the read-only view see [Reliable durable events](../reliability/event-store.md).

## Optional: idempotent submission and structured fields (1.7)

When the same business request may be submitted more than once, pass an `idempotency_key`; the same key with the same parameters creates only one task, while a different payload raises an idempotency conflict. `task_type`, `batch_id`, `tags` and `metadata` are used for later queries.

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

Only `metadata` keys registered in `metadata_index_keys` can be used in queries; an unregistered key raises `UnsupportedQueryError`. For the full parameters and return semantics see the [API reference](../reference/api-reference.md).

## Optional: run after parent success (1.11)

```python
from neotask import RetryPolicy

parent = pool.submit({"step": "fetch"})
child = pool.submit(
    {"step": "transform"},
    depends_on=parent,
    retry_policy=RetryPolicy(max_retries=3, delay=1, backoff="exponential", max_delay=10),
)
result = pool.wait_for_result(child, timeout=60)

# Submit an ordered chain in one call; parent result goes to data["__parent_result__"]
ids = pool.submit_chain(
    [{"data": {"step": "draft"}}, {"data": {"step": "publish"}}],
    inject_parent_result=True,
)
```

Before the parent succeeds, the child stays `pending` and holds no queue slot; parent failure, cancellation or a missing parent propagates a stable error code. See [Task dependencies and chains](../concepts/task-dependencies.md) and [RetryPolicy](../concepts/retry-policy.md).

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
- Implement and register a custom executor: [Custom executors](../concepts/custom-executor.md)
- Learn about task states and events: [Task lifecycle](../concepts/task-lifecycle.md)
- Run steps after parent success: [Task dependencies and chains](../concepts/task-dependencies.md)
- Configure backoff and caps: [RetryPolicy](../concepts/retry-policy.md)
- Troubleshoot blocking and retries: [Task explanation explain_task](../reference/task-explanation.md)
- Need approvals or human intervention: [Waiting and signals](../concepts/human-in-the-loop.md)
- Limit concurrency against third-party APIs: [Group limits and periodic deduplication](../concepts/group-limits.md)
- Reliable callbacks, auditing and resume after restart: [Reliable persistent events](../reliability/event-store.md)
- Inspect and operate tasks in a browser: [Web console](../reference/web-console.md)
- Save progress in long tasks: [Checkpoints](../reliability/checkpoint.md)
- Deploy across nodes: [Distributed deployment](../concepts/distributed.md)

:::note

**About executor types:** When you pass a plain synchronous function, `TaskPool` wraps it as an asynchronous executor automatically; `TaskPoolConfig.executor_type` does not change this behavior. To run on a thread or in a process, pass a `ThreadExecutor` or `ProcessExecutor` instance explicitly; see [Architecture overview](../concepts/architecture.md).

:::

## Notes and best practices

- When you pass a plain synchronous function, `TaskPool` wraps it as an asynchronous executor automatically and `TaskPoolConfig.executor_type` does not change that; pass a `ThreadExecutor` or `ProcessExecutor` instance explicitly to run on a thread or in a process.
- Base dependencies are `aiosqlite`, `croniter` and `colorama`; Redis needs `neotask[redis]`, system metrics need `neotask[monitor]` and the web console needs `neotask[ui]`.
- If a task stays `pending`, first confirm the pool has started, concurrency is not 0 and workers are healthy; after a `wait_for_result` timeout the task may still be running, and blocking code should move to `ThreadExecutor`.
- SQLite writes are serialized within a single process, but multiple processes sharing one SQLite file still hit `database is locked`; use a single writer or switch to Redis.
- Python ≥ 3.10 is required (verified on 3.10–3.13); 3.8 / 3.9 are EOL.
