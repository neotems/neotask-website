---
title: "Task dependencies and chains"
description: "v1.11 single-parent dependencies: depends_on, release on parent success, failure propagation and submit_chain examples."
slug: /task-dependencies
sidebar_label: "Task dependencies and chains"
sidebar_position: 7
---

1.11 adds single-parent, same-store task dependencies: a child is persisted but not enqueued until its parent succeeds. It is a lightweight execution primitive, not a DAG.

## Run after parent success

```python
from neotask import TaskPool

async def handle(data):
    return {"step": data["step"]}

with TaskPool(handle) as pool:
    parent = pool.submit({"step": "fetch"})
    child = pool.submit({"step": "transform"}, depends_on=parent)
    print(pool.wait_for_result(child, timeout=30))
```

`depends_on=parent_id` is equivalent to `parent_task_id=parent_id` plus `parent_trigger="success"`.

| Parameter | Description |
| --- | --- |
| `depends_on` | Parent task ID; the child runs only after the parent reaches `success` |
| `parent_trigger` | `none` (default, link only) or `success` (depend on parent success) |

- While the parent is non-terminal, the child stays `pending` with `restore_pending=false` and is not in the queue; no `blocked` status is added.
- On parent `success`, the child is released idempotently: mark restorable, then enqueue; startup `reconcile()` covers crash windows.
- Blocked children still count as `pending`; check `dependency.blocked` from `explain_task()`.

## Failure propagation

If the parent fails, is cancelled or its record is missing, the child terminates with a stable error code and `error_info.retryable=false`:

| Error code | Trigger |
| --- | --- |
| `PARENT_FAILED` | Parent failed |
| `PARENT_CANCELLED` | Parent was cancelled |
| `PARENT_MISSING` | Parent record is missing |
| `PARENT_RESULT_INVALID` | Injected parent result is not JSON-serializable |

If the parent does not exist or is already failed/cancelled at submit time, `ParentTaskNotFoundError` (`PARENT_NOT_FOUND`) or `ParentTaskNotSuccessError` (`PARENT_NOT_SUCCESS`) is raised.

## Submit a chain

```python
ids = pool.submit_chain(
    [
        {"data": {"step": "draft"}},
        {"data": {"step": "review"}},
        {"data": {"step": "publish"}},
    ],
    inject_parent_result=True,
    idempotency_key="pipeline-42",
)
```

- The first step can depend on an external parent; each following step depends on the previous one. Every step has its own priority and retry settings.
- `inject_parent_result=True` writes the parent result to `data["__parent_result__"]` on release; `__inject_parent_result__` is an internal flag, do not use either key for business data.
- A failed step only affects its successors; the whole chain is not rerun.
- The idempotency key applies to the first step only; a repeated submission returns the original task_id list.

## Inspect blocking state

```python
info = pool.explain_task(child)
print(info["dependency"])  # parent_task_id / parent_trigger / parent_status / blocked
print(info["queue"])       # queued / delayed
```

For full fields see [Task explanation](../reference/task-explanation.md).

## Boundaries

- Single parent, linear, same store: works across processes sharing Redis on one host, not across hosts; Memory is process-local and SQLite has a single writer.
- Not a DAG: multi-parent fan-in, conditional edges and cross-node dependencies belong to the upper orchestration layer or 2.0.
- Delayed, periodic and batch entry points reject dependencies; periodic task instances cannot be parent dependencies.
- Keep the number of blocked children per parent reasonable; release walks the parent index one by one.
