---
title: "Session dimension"
description: "1.14 Session dimension: optional session_id across submit, query, cost aggregation and evaluation summary, paired with Blackboard scopes."
slug: /session
sidebar_label: "Session dimension"
sidebar_position: 15
---

1.14 adds an optional session dimension `session_id` to tasks. Multiple tasks produced by the same agent conversation, chat thread or workflow can share a `session_id` for per-session queries, cleanup, cost aggregation and evaluation summaries; paired with [Blackboard](./blackboard.md) `scope="session:<id>"`, it gives a combined view of the session's tasks and shared context.

## Use cases

- A conversation or workflow splits into several tasks and you need per-session task lists, costs and evaluation summaries.
- An external system correlates tasks with its own conversation identifier without stuffing it into `metadata` or `tags`.
- Tasks in one session share drafts or temporary state: submit `session_id`, and use Blackboard `scope=f"session:{session_id}"`.

## Quick example

```python
from neotask import TaskPool, TaskPoolConfig, TaskQuery

with TaskPool(handler, TaskPoolConfig.sqlite("tasks.db")) as pool:
    task_id = pool.submit(
        {"prompt": "Summarize this week's meeting notes"},
        task_type="chat",
        session_id="chat-7",
    )
    pool.wait_for_result(task_id)

    tasks = pool.list_tasks(session_id="chat-7")
    matched = pool.query_tasks(TaskQuery(session_id="chat-7", task_type="chat"))
    cost = pool.get_cost_summary(session_id="chat-7")
    evals = pool.get_evaluation_summary(session_id="chat-7")

    pool.context_set("draft", {"step": 1}, scope="session:chat-7")
```

Batch, chain and scheduler entries also accept `session_id`:

```python
pool.submit_many([{"n": 1}, {"n": 2}], session_id="chat-7")
pool.submit_batch(
    [{"data": {"n": 1}, "session_id": "chat-7"}, {"data": {"n": 2}}],
    session_id="chat-7",
)
pool.submit_chain(
    [
        {"data": {"step": "draft"}, "session_id": "chat-7"},
        {"data": {"step": "review"}, "session_id": "chat-7"},
    ]
)
scheduler.submit_delayed({"n": 1}, 10, session_id="chat-7")
```

## Field and validation

| Item | Details |
| --- | --- |
| Field | `session_id` |
| Type | String or `None`; `None` normalizes to `""` |
| Length limit | 128 characters; longer values raise `InvalidTaskFieldError` |
| Default | `""`; old tasks and tasks without a session read as `""` |
| Persistence | Memory / SQLite / Redis task records include `session_id`; old SQLite databases add the column automatically at startup |
| Visibility | `get_task()`, result views (`get_result` / `wait_all` / `wait_any` / streaming views) and `query_tasks()` outputs |

`session_id` is not trimmed or parsed; it is stored and compared verbatim. Agree on a consistent convention (for example `chat-7` or `run-20261227-01`).

## Supported entry points

| Entry point | Details |
| --- | --- |
| `TaskPool.submit` / `submit_async` | Pass `session_id=` directly |
| `submit_many` | Batch-level `session_id` applied to all tasks |
| `submit_batch` | Batch-level `session_id`; entries may pass their own `session_id` to override |
| `submit_chain` | Chain-level `session_id`; each step may override with its own `session_id` |
| `TaskScheduler` submission entries | `submit*`, delayed, periodic and Cron entries accept `session_id` (periodic runs inherit the definition) |
| Queries and aggregation | `list_tasks(session_id=...)`, `TaskQuery(session_id=...)`, `get_cost_summary(session_id=...)`, `get_evaluation_summary(session_id=...)` |

- `list_tasks(status=None, limit=100, offset=0, *, session_id=None)`: `session_id` is keyword-only; ordering and pagination are unchanged.
- `TaskQuery(session_id=...)`: AND-combines with `task_type` / `tags` / `status` / `task_group` / `metadata`.
- `get_cost_summary(task_ids=None, *, session_id=...)` and `get_evaluation_summary(task_ids=None, *, session_id=...)`: narrow to the session; when both `task_ids` and `session_id` are given, the result is their intersection.

## Idempotency and compatibility

- Omitting `session_id` (or passing an empty string) keeps the idempotency digest and `idempotency_key` behavior identical to older versions.
- A non-empty `session_id` participates in the idempotency digest: the same key with a different `session_id` raises `IdempotencyConflictError`.
- Old SQLite databases add the `session_id` column automatically and read old tasks as `""`; Memory / Redis records missing the field also read as `""`.
- No breaking changes: when `session_id` is omitted, existing APIs only add `session_id: ""` to task / result views; ordering, pagination and cost totals stay the same.

## Pairing with the Blackboard

`session_id` is a task field and Blackboard `scope` is a context namespace; they are not auto-linked. Recommended host convention:

```python
async def handler(data):
    session_id = data["session_id"]
    await pool.context_set_async(
        "draft", data["draft"], scope=f"session:{session_id}"
    )
    return {"ok": True}
```

- To let tasks in one session share context automatically, pass `session_id` in task `data` or read it from `current_task()` and build the scope.
- A session's Blackboard entries share the [Blackboard capacity cap](./blackboard.md#ttl-and-capacity-limits); set `ttl` when they should expire automatically.
- Deleting tasks or terminal cleanup does not delete Blackboard entries; call `context_delete` or rely on TTL.

## Failure and error semantics

| Scenario | Behavior |
| --- | --- |
| `session_id` is neither a string nor `None` | `InvalidTaskFieldError` |
| `session_id` longer than 128 characters | `InvalidTaskFieldError` |
| Same `idempotency_key` with a different `session_id` | `IdempotencyConflictError` |
| `list_tasks(session_id="")` | Matches the empty-session bucket exactly (including old tasks); omitting `session_id` means no session filter |

## Boundaries and notes

- `session_id` is a single label/index dimension, not per-session scheduling, priority, quotas, retry policies or budget inheritance.
- Session-related tasks are not deleted automatically; clean up with `purge_tasks(TaskQuery(session_id=...))` or `purge_completed()`.
- Session cost / evaluation summaries only read task records currently in storage; cleaned-up tasks are excluded.
- Do not store sensitive data (tokens, personal data) in `session_id`; it may appear in task query results and logs.

:::note

**Related pages:** [Shared context (Blackboard)](./blackboard.md) · [Evaluations](./evaluations.md) · [Read-only quality report](../reliability/analytics.md) · [Task context](./task-context.md)

:::

## Notes and best practices

- Pass `session_id` consistently at submit entry points instead of relying on `metadata`.
- Use batch/chain-level defaults and override only the steps that belong to a different session.
- Keep `session_id` stable for idempotent retries to avoid conflicts.
- Use `scope=f"session:{session_id}"` for session context and set `ttl` for short-lived entries.
