---
title: "Checkpoints"
description: "Save intermediate state and resume from the latest checkpoint on retry or explicit submission."
slug: /checkpoint
sidebar_label: "Checkpoints"
sidebar_position: 3
---

Since 1.1, NeoTask supports resuming from a checkpoint: while a task runs it writes intermediate state to the checkpoint repository, and when the task is retried or resubmitted the latest state is injected into `data["__checkpoint__"]`, so business code does not have to start over. It suits paged imports, batch processing, long call chains and any task that can be split by progress.

## Overview

Checkpoints lift task progress out of executor memory into persisted task data. Each save creates a new version snapshot and recovery always reads the latest version; the execution model is unchanged and business code still decides when to save progress.

| Capability | Description |
| --- | --- |
| Direct read/write in async/thread executors | `save_checkpoint()` / `load_checkpoint()` (async) and their `_sync` variants |
| Process executor or external access | `pool.save_checkpoint(task_id, state)` / `pool.load_checkpoint(task_id)` |
| Three recovery paths | Automatic retry, manual `retry()`, explicit `submit(..., resume_from_checkpoint=True)` |
| Automatic injection | On recovery the latest state is written into `data["__checkpoint__"]`; handlers can read it directly or call `load_checkpoint()` |
| Version retention | Keeps the latest 5 versions per task by default; recovery always reads the latest |

Key boundary: a checkpoint is a **full snapshot**, not an incremental log, and it is **not a transaction**. It saves repeated work; it does not guarantee exactly-once execution.

## Use cases

- Tasks that can be split by progress — paged imports, batch processing, long call chains — saving intermediate state and resuming from the latest checkpoint on retry or resubmit.
- Letting automatic retries or a manual `retry()` continue from the last saved progress instead of starting over.
- Reading and writing progress from outside the task with the `pool.save_checkpoint()` / `pool.load_checkpoint()` task-level API from a process-executor parent or an external scheduler.

## Enable and configure

```python
from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig(
    enable_checkpoint=True,        # enabled by default
    checkpoint_keep_versions=5,    # keep the latest 5 versions per task
)
pool = TaskPool(executor=handle, config=config)
```

| Field | Default | Notes |
| --- | --- | --- |
| `enable_checkpoint` | `True` | When off, no checkpoint repository is created; `save_checkpoint()` returns 0 / `False` instead of raising |
| `checkpoint_keep_versions` | `5` | Versions kept per task; older versions are trimmed after each save, and 0 keeps none |

`SchedulerConfig` exposes the same fields and passes them to the internal `TaskPool`. All three storage backends implement the checkpoint repository: memory keeps it in-process, SQLite writes to the `task_checkpoints` table, and Redis writes to the `neotask:ckpt:{task_id}` hash.

## Save and load

Inside an executor, use the module-level functions, picking the async or sync variant for the executor type:

```python
from neotask import load_checkpoint, save_checkpoint
from neotask import load_checkpoint_sync, save_checkpoint_sync

async def async_job(data):
    state = await load_checkpoint() or {"cursor": 0}
    for index in range(state["cursor"], data["total"]):
        await handle_row(index)
        if index % 100 == 0:
            await save_checkpoint({"cursor": index + 1})
    return {"rows": data["total"]}

def thread_job(data):
    state = load_checkpoint_sync() or {"cursor": 0}
    for index in range(state["cursor"], data["total"]):
        handle_row(index)
        if index % 100 == 0:
            save_checkpoint_sync({"cursor": index + 1})
    return {"rows": data["total"]}
```

When no execution context is available (the parent process of the process executor, external scheduling components), use the task-level API:

```python
version = pool.save_checkpoint(task_id, {"cursor": 42})
state = pool.load_checkpoint(task_id)
```

| Call site | Method | Return value |
| --- | --- | --- |
| Async executor | `await save_checkpoint(state)` / `await load_checkpoint()` | `bool` / `dict \| None` |
| Thread executor | `save_checkpoint_sync(state, timeout=5.0)` / `load_checkpoint_sync(timeout=5.0)` | `bool` / `dict \| None` |
| Process executor parent process / external call | `pool.save_checkpoint(task_id, state)` / `pool.load_checkpoint(task_id)` | New version number, or 0 on failure / `dict \| None` |

On a resumed execution you can read the injected `data["__checkpoint__"]` directly instead of calling `load_checkpoint()`:

```python
async def async_job(data):
    state = data.get("__checkpoint__") or await load_checkpoint() or {"cursor": 0}
    for index in range(state["cursor"], data["total"]):
        await handle_row(index)
        if index % 100 == 0:
            await save_checkpoint({"cursor": index + 1})
    return {"rows": data["total"]}
```

:::note

**What `False` means:** The executor-level functions return `False` / `None` instead of raising when called outside a task context, when the task has already finished, or when checkpoints are disabled. Treat a failed save as "there is no progress to resume from this time", not as a task failure.

:::

## How it works

### Save path

Every `save_checkpoint(state)` produces a new version and maintains the latest state alongside historical versions:

1. **Check context**: the executor finds the current task's `CheckpointContext` through a ContextVar; without context, when disabled or once the task has ended, it returns `False` / `None`.
2. **Serialize**: the state is stored as a full snapshot representable as JSON; serialization failure produces no new version.
3. **Write a new version**: the repository increments the version, stores state and timestamp, and updates the task record's `checkpoint_version`.
4. **Trim old versions**: keeps only the latest `checkpoint_keep_versions` versions (5 by default; 0 keeps none).
5. **Emit event**: after a successful write it publishes `task.checkpointed` with `{"version": n}`.

| Backend | Where it is stored | Survives restart/cross-process |
| --- | --- | --- |
| memory | In-process checkpoint repository | Lost when the process exits |
| SQLite | `task_checkpoints` table | Retained |
| Redis | `neotask:ckpt:{task_id}` hash | Retained and shared by all nodes |

### Recovery path

```mermaid
flowchart LR
    A["Exception failure / manual retry / explicit resume submit"] --> B{"Checkpoint exists?"}
    B -- No --> C["Run with the original data"]
    B -- Yes --> D["Read the latest version"]
    D --> E["Inject into data['__checkpoint__'] and write checkpoint_version"]
    E --> F["Enqueue and re-run the handler"]
    F --> G["Handler reads state and continues from saved progress"]
```

- **Automatic retry**: when a task fails with retry budget left, the worker injects the latest checkpoint and persists it together with the `pending` state before re-enqueueing.
- **Manual retry**: `pool.retry(task_id)` uses the same injection when resetting a terminal task; `retry_count` is preserved.
- **Explicit submit**: `submit(data, task_id="job-1", resume_from_checkpoint=True)` creates the task record and injects the checkpoint before enqueueing, so no worker can pick it up before injection.
- Recovery only hands progress back to the handler; the handler still starts from the top of the function and must jump to the resumed position itself.

### Why idempotency is still required

A successful checkpoint save means progress up to that moment is persisted. If the process crashes **after one save and before the next**, that slice of work runs again on recovery; every retryable step must therefore remain idempotent. Business failures (`report_failure`) trigger no automatic retry and no automatic resume; call `retry()` explicitly to continue.

## Three recovery paths

| Path | Trigger | Behavior |
| --- | --- | --- |
| Automatic retry | The executor raises and `retry_count < max_retries` | Writes the latest checkpoint back into `task.data` and re-enqueues with `retry_delay × n` |
| Manual retry | `pool.retry(task_id)` | Resets a terminal task to `pending`, injects the latest checkpoint and re-enqueues; `retry_count` is preserved |
| Explicit submit | `submit(data, task_id="job-1", resume_from_checkpoint=True)` | Creates the task record and injects the checkpoint before enqueueing, so a worker cannot pick it up early |

Explicit submission must also provide `task_id`; otherwise `resume_from_checkpoint` has no effect and the task runs as a normal submission. A missing checkpoint is not an error either — the task runs with the original `data`.

:::warning

**The same `task_id` cannot be submitted twice:** as long as the task record exists (including tasks that already succeeded or failed), `submit()` raises `TaskAlreadyExistsError`. To continue from a checkpoint on an existing record, call `retry(task_id)`; use a submission with `resume_from_checkpoint=True` only when the record has been deleted or you are creating it for the first time in another process.

:::

## Versions, events and queries

Every save produces an increasing version number and updates the task record's `checkpoint_version` to the new version. Versions beyond `checkpoint_keep_versions` are trimmed; recovery always reads the latest version.

```python
task = pool.get_task(task_id)
print(task["checkpoint_version"])

async def on_checkpointed(event):
    print(event.task_id, event.data)   # {"version": 3}

pool.event_bus.subscribe("task.checkpointed", on_checkpointed)
```

1.1 adds the `task.checkpointed` event, with `event.data` shaped like `{"version": 3}`. It has no `on_checkpointed()` convenience method; subscribe through `event_bus.subscribe()`.

## Lifecycle and cleanup

- Deleting a task (`delete()`) also deletes that task's checkpoints.
- Terminal cleanup deletes the matching checkpoints when it removes expired task records; to survive longer than a cleanup cycle, raise `terminal_retention_seconds` first.
- Checkpoints on the memory backend are lost when the process exits; checkpoints in SQLite and Redis survive restarts.
- In Redis mode checkpoints are shared by all nodes, so the latest version is still readable after another node takes over the task.

## Boundaries

- `state` must be JSON-serializable, and each save stores a full snapshot rather than an incremental log. Keep state small and avoid writing large results repeatedly; store only the cursor, batch number or idempotency key needed to resume.
- A checkpoint is not a transaction. A successful save means business progress is persisted, but work done after a save and before the next one still runs again on recovery, so every step must remain idempotent.
- The reserved key `__checkpoint__` overwrites a business field of the same name in `data`; do not use that key for business data.
- A business failure (`report_failure`) does not trigger an automatic retry and therefore does not resume automatically; call `retry()` explicitly when you want to continue.

:::note

**Related pages:** [Failure recovery](./failure-recovery.md) · [Persistence](../concepts/persistence.md) · [API reference](../reference/api-reference.md) · [Task lifecycle](../concepts/task-lifecycle.md)

:::

## Notes and best practices

- `state` must be JSON-serializable, and each save stores a full snapshot rather than an incremental log; keep state small and avoid writing large results repeatedly.
- A checkpoint is not a transaction: work done after a save and before the next one still runs again on recovery, so every step must remain idempotent.
- The reserved key `__checkpoint__` overwrites a business field of the same name in `data`; do not use that key for business data.
- A business failure (`report_failure`) triggers no automatic retry and therefore no automatic resume; call `retry()` explicitly when you want to continue.
- In-executor save functions return `False` / `None` without raising when called outside a task context, after the task ended or when checkpoints are disabled; treat that as "no progress to resume" rather than a task failure.
- Submitting the same `task_id` again while the record exists raises `TaskAlreadyExistsError`; use `retry(task_id)` to resume an existing record, and use `resume_from_checkpoint=True` only when the record was deleted or is first created in another process — with an explicit `task_id`.
