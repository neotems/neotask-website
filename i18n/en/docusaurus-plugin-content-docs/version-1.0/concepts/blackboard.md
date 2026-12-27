---
title: "Shared context (Blackboard)"
description: "1.14 Blackboard shared context: Memory / SQLite / Redis backends, scoped namespaces, TTL and max_entries LRU eviction."
slug: /blackboard
sidebar_label: "Shared context (Blackboard)"
sidebar_position: 14
---

The Blackboard is the key-value shared context NeoTask exposes to tasks: submitters, handlers running in different workers and external processes can all read and write the same state, such as session drafts, batch cursors, temporary credentials or feature flags. 1.1 shipped only the in-process memory implementation; since 1.14 it is a unified `BlackboardStore` port supporting Memory / SQLite / Redis backends, scoped namespaces, TTL and capacity limits.

## Use cases

- Multiple tasks in the same session (`session_id`) share drafts, intermediate conclusions or context variables.
- Batch jobs share cursors, flags or rate-limit parameters without stuffing state into every task's `data`.
- A single-host SQLite deployment needs shared context to survive restarts; a multi-node Redis deployment needs every node to see the same state.
- Bring your own storage by injecting a custom `BlackboardStore` through `blackboard_store=`.

## Quick example

```python
from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig.sqlite("tasks.db")
config.blackboard_max_entries = 10_000
pool = TaskPool(handler, config)
pool.start()

# Sync API (external threads)
pool.context_set("draft", {"step": 1}, ttl=300, scope="session:chat-7")
draft = pool.context_get("draft", scope="session:chat-7")
removed = pool.context_delete("draft", scope="session:chat-7")

# Use the async API inside handlers (sync APIs of external backends cannot run on the pool loop thread)
async def handler(data):
    await pool.context_set_async("cursor", data["cursor"], scope="task:batch-1")
    return await pool.context_get_async("cursor", scope="task:batch-1")
```

## Backends and dependencies

| Backend | How it is created | Dependency | Cross-process / restart | Value types |
| --- | --- | --- | --- | --- |
| Memory | `TaskPoolConfig.memory()` creates `MemoryBlackboardStore` | None | In-process; lost on exit | Any deepcopy-able object |
| SQLite | `TaskPoolConfig.sqlite(path)` creates `SQLiteBlackboardStore` | `aiosqlite` (base dependency) | Survives restarts; visible to processes sharing the DB file | JSON-serializable values |
| Redis | `TaskPoolConfig.redis(url)` creates `RedisBlackboardStore` | `neotask[memory-redis]` (`redis`) | Shared across processes and nodes | JSON-serializable values |

- `TaskScheduler` auto-creates the same backend based on storage type and forwards `context_*` / `context_*_async`.
- Extras: install `neotask[memory-redis]` for Redis; SQLite is included in the base package and may be declared explicitly with `neotask[memory-sqlite]`.
- External backends accept JSON-serializable values only (`dict` / `list` / `str` / numbers / `bool` / `None`); non-serializable values fail the write and leave the old value untouched.

## API

| Method | Description |
| --- | --- |
| `context_set(key, value, ttl=None, *, scope=None)` | Write or overwrite; `ttl` is in seconds, `None` means no expiry; sync method returns `None` |
| `context_get(key, *, scope=None)` | Read; returns `None` when missing or expired |
| `context_delete(key, *, scope=None)` | Delete; returns `True` when a live key was removed, otherwise `False` |
| `context_set_async` / `context_get_async` / `context_delete_async` | Same parameters as the sync methods; always use the async variant inside handlers |
| `pool._context_store` (internal) | Auto-created `BlackboardStore`; normally use `context_*` or constructor injection |

- `TaskPool(..., blackboard_store=...)` and `TaskScheduler(..., blackboard_store=...)` accept a custom `BlackboardStore`; when injected, `blackboard_max_entries` is not applied and the custom store owns its capacity policy.
- The low-level port is `BlackboardStore` (`neotask.BlackboardStore`): async `set` / `get` / `delete` / `count` / `ensure_ready` / `close`; the Memory implementation also provides `set_sync` / `get_sync` / `delete_sync` / `count_sync`.

## Scoped namespaces

`scope` is an optional namespace; `None` is the default global namespace. The same `key` under different scopes never collides.

```python
pool.context_set("draft", "global")
pool.context_set("draft", "task-value", scope="task:TSK123")
pool.context_set("draft", "group-value", scope="group:etl")
pool.context_set("draft", "session-value", scope="session:chat-7")

pool.context_get("draft")                    # "global"
pool.context_get("draft", scope="task:TSK123")  # "task-value"
```

Recommended conventions:

- Per-task private state: `scope=f"task:{task_id}"`
- Shared within a group: `scope=f"group:{group}"`
- Shared within a session: `scope=f"session:{session_id}"` (pairs with the [Session dimension](./session.md))

`key` must be a non-empty string; `scope` must be `None` or a non-empty string, otherwise `ValueError` is raised. NeoTask does not parse scope prefixes; it isolates scopes as opaque strings.

## TTL and capacity limits {#ttl-and-capacity-limits}

| Behavior | Details |
| --- | --- |
| `ttl` | Seconds; `None` means no expiry. Memory / SQLite expire lazily (checked on read, purged on writes); Redis maintains expiry and eviction atomically with Lua |
| Overwrite | Writing the same `(scope, key)` replaces the value and its old TTL; overwriting an existing key does not trigger eviction |
| `blackboard_max_entries` | Global entry cap (shared across all scopes); default `None` (unlimited); must be a positive integer or `None`, invalid values raise `ValueError` at config or store construction |
| Eviction | When a new key would exceed the cap, the least recently accessed entry (across all scopes) is evicted; reads refresh recency |
| Concurrent writes | Last write wins for the same key; there are no cross-key transactions or atomic counters — use a database or Redis business scripts for atomic state machines |

```python
config = TaskPoolConfig.sqlite("/var/lib/neotask.db")
config.blackboard_max_entries = 5_000   # new writes beyond the cap evict by LRU
```

Capacity advice: start around `1000~10000` per instance based on average entry size; the Redis cap is shared across processes. Prefer `ttl` for short-lived state and keep long-lived state in your business database.

## Sync and async boundaries

- **Memory backend**: `supports_sync = True`; handlers may call sync `context_set` / `context_get` directly, and `*_async` also works.
- **SQLite / Redis backends**: sync `context_*` uses the pool's internal event loop; calling them from a handler (the pool loop thread) raises `RuntimeError` — use the `*_async` variants there.
- When the pool is not started or is shutting down, sync APIs of external backends follow normal startup/shutdown behavior and raise `RuntimeError` if the pool cannot run.
- Process executors have no task context; use `pool.context_*` from the parent process or the async variants.

## Failure and error semantics

| Scenario | Behavior |
| --- | --- |
| Empty or non-string `key` | `ValueError` |
| Empty `scope`, non-string `scope`, or invalid type | `ValueError` |
| `blackboard_max_entries` is not a positive int (or is a `bool`) | `ValueError` at config or store construction |
| Non-JSON-serializable value on an external backend | Write fails with an exception; the previous value remains |
| Reading a missing or expired key | Returns `None`, no exception |
| Deleting a missing or expired key | Returns `False` |
| Storage connection unavailable | SQLite / Redis exceptions propagate; sync external-backend calls raise `RuntimeError` or the repository error |

## Boundaries and notes

- The Blackboard is a key-value space, not a transaction manager or queue; it provides no cross-key atomic operations, CAS or history.
- `blackboard_max_entries` caps entry count only, not value size; store large payloads in object storage and keep references in the Blackboard.
- The Memory backend is neither process-shared nor persisted; use SQLite / Redis when context must survive restarts or be shared.
- The SQLite Blackboard shares the database file with tasks and checkpoints and follows SQLite's single-writer boundary; consider Redis or [SQLite group commit](../reliability/sqlite-group-commit.md) for write-heavy workloads.
- Redis keyspace and SQLite table layouts are internal implementation details; do not read or write them directly.

:::note

**Related pages:** [Session dimension](./session.md) · [Persistence](./persistence.md) · [Configuration](../start/configuration.md) · [API reference](../reference/api-reference.md)

:::

## Notes and best practices

- Standardize scopes (`task:<id>` / `group:<name>` / `session:<id>`) so unrelated features do not share key names.
- Use `context_*_async` inside handlers to avoid sync API errors on external backends.
- Set `ttl` for short-lived state and `blackboard_max_entries` for global caches to prevent unbounded growth.
- Concurrent read-modify-write overwrites each other; use database transactions, Redis scripts or NeoTask dependencies when you need atomicity.
- Custom `BlackboardStore` implementations own serialization, TTL, capacity and an idempotent `ensure_ready()`.
