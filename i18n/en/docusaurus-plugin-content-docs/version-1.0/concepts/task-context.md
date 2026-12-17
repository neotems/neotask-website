---
title: "Task links and shared context"
description: "Parent/child links, external task_id uniqueness, and the memory-only Blackboard."
slug: /task-context
sidebar_label: "Task links and shared context"
sidebar_position: 4
---

1.1 filled in three cross-task capabilities: parent-child task links, a caller-supplied `task_id`, and an in-process shared context (Blackboard) in memory mode. Parent-child links record and query only by default; since 1.11 `parent_trigger="success"` creates a single-parent execution dependency, see [Task dependencies and chains](./task-dependencies.md).

## Use cases

- Track parent/child links with `parent_task_id` plus `get_children` / `get_parent`.
- Map business keys to task IDs with a caller-supplied `task_id` to prevent duplicate creation.
- Retrieve, count and purge by business dimension with `task_type` / `batch_id` / `tags` / `metadata`.
- Read a read-only snapshot inside handlers with `current_task()`; share in-process state (memory only) via the Blackboard.

## Parent-child task links

Pass `parent_task_id` at submit time to attach a child task to a parent. The default remains a link only: NeoTask does not check that the parent exists, and it changes neither execution order nor parent waiting. Since 1.11, use `depends_on=parent_id` or explicit `parent_trigger="success"` when the child must run after parent success; see [Task dependencies and chains](./task-dependencies.md).

```python
parent_id = pool.submit({"batch": "2026-11"}, task_id="batch-2026-11")
child_ids = [
    pool.submit({"doc": doc}, parent_task_id=parent_id)
    for doc in documents
]
```

| Method | Returns | Notes |
| --- | --- | --- |
| `get_children(task_id)` | `List[str]` | Queries by `parent_task_id`, oldest first; returns an empty list if the parent does not exist |
| `get_parent(task_id)` | `str \| None` | `None` if the task does not exist or has no parent |
| `get_result(task_id)` | `dict` | Includes `parent_task_id` |

:::note

**No automatic aggregation:** a parent finishes with its own executor return value, and child success or failure does not change the parent's state. `get_children()` returns IDs only; to aggregate, call `wait_all()` or `get_result()` from your business code or from an upper-layer orchestration service (NeoFlow).

:::

`submit_batch()` and `create_pending_task()` currently have no `parent_task_id` parameter; when you need parent-child links, submit items one by one with `submit()`. Redis and SQLite maintain a lookup index for each parent, but with many children under a single parent you should still consume the results in pages.

## Caller-supplied task_id

`submit()`, `submit_async()` and `create_pending_task()` all accept a caller-supplied `task_id`, which makes it easy to map a business key to a task ID.

```python
pool.submit({"order_id": 42}, task_id="order-42")

# Submit again while the same ID still exists, including terminal states
pool.submit({"order_id": 42}, task_id="order-42")
# TaskAlreadyExistsError
```

- Uniqueness is guaranteed by an atomic create in the storage layer: when several nodes submit the same ID at once, only one succeeds and the rest raise `TaskAlreadyExistsError`.
- It prevents duplicate **creation** only; it does not mean the task executes once. Retries, reclamation and manual `retry()` still re-execute it, so business logic must remain idempotent.
- To re-run a task that already has an ID, call `retry(task_id)`; after deleting the record you can create it again, but that task's checkpoints are deleted as well.

## Structured task fields (1.7)

`submit()` accepts `task_type`, `batch_id`, `tags` and `metadata` for retrieving, counting and bulk-purging tasks by business dimension. All fields are optional, they are persisted consistently across the three backends, and existing tasks are unaffected.

```python
task_id = pool.submit(
    {"order_id": 42},
    task_type="settlement",
    batch_id="2026-12",
    tags=["finance", "daily"],
    metadata={"region": "cn", "priority": "normal"},
)

from neotask import TaskQuery

tasks = pool.query_tasks(TaskQuery(task_type="settlement", tags=["finance"]))
```

| Field | Query semantics |
| --- | --- |
| `task_type` / `batch_id` | Equality match |
| `tags` | A query tag set must be fully contained in the task tags |
| `metadata` | Equality match only for keys in the `metadata_index_keys` whitelist |
| `status` / `task_group` | Status set and group equality match |

A `metadata` key that has no registered index raises `UnsupportedQueryError` instead of silently scanning the whole table. Arbitrary JSON is only guaranteed to be stored and read back; not every path is promised to be indexable.

:::note

**How this differs from the idempotency key:** `task_id` prevents the same ID from being created twice, while `idempotency_key` prevents the same business request from being submitted twice. Idempotency records are decoupled from the task TTL, so after they expire the same key can be submitted again as a new request; both scopes are limited to the current NeoTask storage.

:::

## `current_task` execution context (1.10)

A handler can read a read-only snapshot of the current task without threading parameters through every call:

```python
from neotask import current_task

async def handler(data):
    task = current_task()
    print(task.task_id, task.parent_task_id, task.task_type)
    print(task.metadata, task.group, task.retry_count)
    return {"ok": True}
```

| Field | Description |
| --- | --- |
| `task_id` / `parent_task_id` | Current and parent task IDs |
| `task_type` / `group` | Business type and group |
| `metadata` | Snapshot of submit-time metadata |
| `retry_count` | Retry count before this execution |
| `trace_id` / `span_id` | Execution trace identifiers |

`WorkerPool` binds and resets the ContextVar around each handler: async sees it directly; thread copies it with `copy_context()`; the process executor does not cross processes and returns `None`, so pass context explicitly. The context is cleared when the task ends.

## Blackboard: in-process shared context

The Blackboard is a key-value space that ships with every `TaskPool` instance, letting tasks in the same process read shared state such as feature flags, temporary credentials or batch metadata. It is available only with the memory storage backend.

```python
pool.context_set("feature_flags", {"qa": True}, ttl=600)
flags = pool.context_get("feature_flags") or {}
pool.context_delete("feature_flags")
```

| Method | Notes |
| --- | --- |
| `context_set(key, value, ttl=None)` | Writes or overwrites; `ttl` is in seconds and `None` means no expiry |
| `context_get(key)` | Reads; returns `None` if the key is missing or expired |
| `context_delete(key)` | Deletes; returns whether the key was found |

- Both writes and reads deep-copy values, so mutating a returned value does not affect stored content.
- TTL is lazy: expiry is evaluated on read and expired keys are swept on write; no background thread is started.
- The context exists only in the current process: it does not cross processes or nodes and is not persisted with tasks, so it is lost when the process exits.
- When `storage_type` is not `memory`, these methods raise `UnsupportedFeatureError`; use external storage for state shared across nodes.
- `TaskScheduler`'s `context_*` methods delegate to its internal `TaskPool`, so their scope is limited to that scheduler instance as well.

:::warning

**Concurrent writes:** the Blackboard guarantees thread safety for single-key reads and writes only and provides no multi-key transactions. When several tasks read-modify-write the same key at once, they overwrite each other; use a database or Redis when you need atomic counters or state machines.

:::

:::note

**Related pages:**[API reference](../reference/api-reference.md) · [Checkpoints and resume](../reliability/checkpoint.md) · [Cost and duration](../reliability/cost-tracking.md) · [Persistence](./persistence.md)

:::

## Notes and best practices

- The default `parent_task_id` only records a relationship: it does not check that the parent exists or change execution order; use `depends_on` or `parent_trigger="success"` to run after the parent succeeds.
- Parents are never aggregated automatically and `get_children()` returns IDs only; call `wait_all()` and `get_result()` in business code when you need a summary.
- `submit_batch()` and `create_pending_task()` take no `parent_task_id`; submit items one by one with `submit()` when you need the relationship, and paginate when a parent has many children.
- Uniqueness of an external `task_id` only prevents duplicate creation, not duplicate execution; re-run an existing ID with `retry(task_id)`, and deleting the record also deletes its checkpoint.
- `metadata` keys outside the `metadata_index_keys` allowlist cannot be queried and raise `UnsupportedQueryError`; `task_id` prevents duplicate creation while `idempotency_key` prevents duplicate submission, both scoped to the current NeoTask store.
- `current_task()` returns `None` in the process executor, so pass arguments explicitly; the Blackboard exists only on the memory backend, is lost on process exit and provides no multi-key transactions.
