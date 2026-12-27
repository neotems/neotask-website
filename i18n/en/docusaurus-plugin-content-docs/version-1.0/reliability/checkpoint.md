---
title: "Checkpoints"
description: "Save intermediate state and resume from the latest checkpoint on retry or explicit submission; 1.14 adds history reads and rollback with a reason."
slug: /checkpoint
sidebar_label: "Checkpoints"
sidebar_position: 3
---

Since 1.1, NeoTask supports resuming from a checkpoint: while a task runs it writes intermediate state to the checkpoint repository, and when the task is retried or resubmitted the latest state is injected into `data["__checkpoint__"]`, so business code does not have to start over. It suits paged imports, batch processing, long call chains and any task that can be split by progress; since 1.14 you can read/list historical versions and roll a terminal task back to a chosen version with a reason (`rollback_checkpoint`).

## Overview

Checkpoints lift task progress out of executor memory into persisted task data. Each save creates a new version snapshot and recovery always reads the latest version; the execution model is unchanged and business code still decides when to save progress.

| Capability | Description |
| --- | --- |
| Direct read/write in async/thread executors | `save_checkpoint()` / `load_checkpoint(version=...)` (async) and their `_sync` variants |
| Process executor or external access | `pool.save_checkpoint(task_id, state)` / `pool.load_checkpoint(task_id, version=None)` / `pool.list_checkpoints(task_id)` |
| Three recovery paths | Automatic retry, manual `retry()`, explicit `submit(..., resume_from_checkpoint=True)` |
| Automatic injection | On recovery the latest state is written into `data["__checkpoint__"]`; handlers can read it directly or call `load_checkpoint()` |
| Version retention | Keeps the latest 5 versions per task by default; recovery reads the latest unless a version / rollback is requested |
| History and rollback (1.14) | `list_checkpoints()` ascending summaries; `rollback_checkpoint(task_id, version=None, reason=None, delay=0)` rolls a terminal task back to a version and truncates newer versions |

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
first_state = pool.load_checkpoint(task_id, version=1)
versions = pool.list_checkpoints(task_id)  # [{"version": 1, "created_at": ...}, ...]
```

| Call site | Method | Return value |
| --- | --- | --- |
| Async executor | `await save_checkpoint(state)` / `await load_checkpoint(version=None)` | `bool` / `dict \| None` |
| Thread executor | `save_checkpoint_sync(state, timeout=5.0)` / `load_checkpoint_sync(timeout=5.0, version=None)` | `bool` / `dict \| None` |
| Process executor parent process / external call | `pool.save_checkpoint(task_id, state)` / `pool.load_checkpoint(task_id, version=None)` / `pool.list_checkpoints(task_id)` | New version number, or 0 on failure / state or `None` / summary list |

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

## History and rollback (1.14) {#checkpoint-history-rollback}

1.14 exposes checkpoint history reads and rollback, enabling loops such as “generate → verify → roll back and reflect” (see the [verification / reflection recipe](../start/verify-reflect-recipe.md)).

### Reading history

| Method | Description |
| --- | --- |
| `pool.load_checkpoint(task_id, version=None)` | `version=None` reads the latest; a positive integer reads that version; returns `None` if the task/version is missing or checkpoints are disabled |
| `pool.list_checkpoints(task_id)` | Returns ascending summaries `[{"version": n, "created_at": ...}]`; empty list if the task is missing or disabled |
| In-executor `load_checkpoint(version=None)` / `load_checkpoint_sync(timeout=5.0, version=None)` | Read a specific version inside a handler; otherwise identical to default reading |
| Async variants | `load_checkpoint_async(task_id, version=None)` / `list_checkpoints_async(task_id)` |

### Rolling back to a version

```python
ok = pool.rollback_checkpoint(
    task_id,
    version=1,                # None means the latest version
    reason="rubric rejected", # stored in __checkpoint_rollback__
    delay=0,                  # re-enqueue delay in seconds
)
```

Full semantics of `rollback_checkpoint`:

1. **Terminal tasks only**: the task must be `failed` / `cancelled` / `success`; non-terminal states return `False`.
2. **Target must exist**: `version=None` uses the latest; an explicit `version` must be a positive integer with an existing checkpoint; missing target, invalid version (`<= 0` or `bool`) or disabled checkpoints return `False` without modifying the task.
3. **Truncate newer versions**: after a successful rollback, checkpoints with version numbers greater than the target are deleted so the target becomes the new head; later saves continue at target + 1.
4. **Inject state and reason**: the target state goes into `task.data["__checkpoint__"]`, and `data["__checkpoint_rollback__"] = {"version": target, "reason": reason}` (reserved key).
5. **Reset and re-enqueue**: resets the task to `pending` like a manual retry, clearing terminal error/result and re-enqueueing; the `task.retry` event additionally carries `checkpoint_version` and `rollback_reason`.
6. **Reason validation**: `reason` is a string (`None` normalizes to `""`) of at most 1024 characters; non-strings or overlong values raise `InvalidTaskFieldError`.
7. **Persistence**: Memory / SQLite / Redis all support version reads, ascending listing and truncation; SQLite / Redis keep rollback results and truncated history across restarts.

### Running after rollback

Once re-enqueued, the handler still starts from the top of the function but can read rollback state and reason from reserved keys:

```python
async def handler(data):
    state = data.get("__checkpoint__") or await load_checkpoint() or {}
    rollback = data.get("__checkpoint_rollback__") or {}
    attempt = state.get("attempt", 0) + 1
    feedback = rollback.get("reason")  # "rubric rejected"
    ...
```

- Rollback does not clear historical cost, `retry_count` or recorded evaluations; it only switches the checkpoint branch and re-runs.
- It returns `True` on success; `False` when the task is missing, non-terminal or the target does not exist.
- Even a `success` terminal task can be rolled back to an earlier version; persist the current result yourself first if you need to keep it.

## Versions, events and queries

Every save produces an increasing version number and updates the task record's `checkpoint_version` to the new version. Versions beyond `checkpoint_keep_versions` are trimmed; default recovery reads the latest, and since 1.14 `load_checkpoint(task_id, version=...)` reads history or `rollback_checkpoint(...)` rolls back.

```python
task = pool.get_task(task_id)
print(task["checkpoint_version"])

async def on_checkpointed(event):
    print(event.task_id, event.data)   # {"version": 3}

pool.event_bus.subscribe("task.checkpointed", on_checkpointed)
```

1.1 adds the `task.checkpointed` event, with `event.data` shaped like `{"version": 3}`. It has no `on_checkpointed()` convenience method; subscribe through `event_bus.subscribe()`. A rollback re-run also emits `task.retry` with `checkpoint_version` and `rollback_reason` in its payload.

## Lifecycle and cleanup

- Deleting a task (`delete()`) also deletes that task's checkpoints.
- Terminal cleanup deletes the matching checkpoints when it removes expired task records; to survive longer than a cleanup cycle, raise `terminal_retention_seconds` first.
- Checkpoints on the memory backend are lost when the process exits; checkpoints in SQLite and Redis survive restarts.
- In Redis mode checkpoints are shared by all nodes, so the latest version is still readable after another node takes over the task.

## Boundaries

- `state` must be JSON-serializable, and each save stores a full snapshot rather than an incremental log. Keep state small and avoid writing large results repeatedly; store only the cursor, batch number or idempotency key needed to resume.
- A checkpoint is not a transaction. A successful save means business progress is persisted, but work done after a save and before the next one still runs again on recovery, so every step must remain idempotent.
- The reserved key `__checkpoint__` overwrites a business field of the same name in `data`; do not use that key for business data. Rollback also writes the reserved key `__checkpoint_rollback__`, which business data must not use either.
- A business failure (`report_failure`) does not trigger an automatic retry and therefore does not resume automatically; call `retry()` or `rollback_checkpoint()` explicitly when you want to continue.
- `rollback_checkpoint` accepts terminal tasks only; missing target, invalid version, non-terminal task or disabled checkpoints return `False` without modifying the task; rollback truncates versions above the target, so pass `version=` explicitly to keep a specific branch.
- Historical versions are limited by `checkpoint_keep_versions`; older trimmed versions cannot be read or rolled back to.

:::note

**Related pages:** [Failure recovery](./failure-recovery.md) · [Persistence](../concepts/persistence.md) · [API reference](../reference/api-reference.md) · [Task lifecycle](../concepts/task-lifecycle.md) · [Verification / reflection recipe](../start/verify-reflect-recipe.md)

:::

## Notes and best practices

- `state` must be JSON-serializable, and each save stores a full snapshot rather than an incremental log; keep state small and avoid writing large results repeatedly.
- A checkpoint is not a transaction: work done after a save and before the next one still runs again on recovery, so every step must remain idempotent.
- The reserved key `__checkpoint__` overwrites a business field of the same name in `data`, and rollback writes `__checkpoint_rollback__`; do not use either key for business data.
- A business failure (`report_failure`) triggers no automatic retry and therefore no automatic resume; call `retry()` or `rollback_checkpoint()` explicitly when you want to continue.
- In-executor save functions return `False` / `None` without raising when called outside a task context, after the task ended or when checkpoints are disabled; treat that as "no progress to resume" rather than a task failure.
- Submitting the same `task_id` again while the record exists raises `TaskAlreadyExistsError`; use `retry(task_id)` to resume an existing record, and use `resume_from_checkpoint=True` only when the record was deleted or is first created in another process — with an explicit `task_id`.
- 1.14 rollback: terminal tasks only; `reason` is at most 1024 characters; after rollback `task.retry` carries `checkpoint_version` / `rollback_reason`, and versions above the target are truncated.
