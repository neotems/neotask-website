---
title: "Group limits and periodic deduplication"
description: "v1.5 task groups, concurrency and rate admission, strict_groups, and how periodic task slot deduplication affects task_id."
slug: /group-limits
sidebar_label: "Group limits and periodic deduplication"
sidebar_position: 9
---

1.5 adds business groups and admission control to tasks: a group can limit how many tasks run at the same time and how many start per unit of time; periodic tasks use a deterministic task_id for single-node slot deduplication, so a restart or a duplicate trigger does not produce a second task.

## Use cases

- Protect downstream services by capping concurrency per group, such as `"llm"`.
- Bound the start rate with `rate` for email or crawling workloads.
- Isolate quotas per user / tenant through the `rate_limit_key` alias (which is `group`).
- Deduplicate periodic runs on one node via the deterministic slot `task_id`.

## Task groups

`group` is a first-class task field and is optional at submit time, for example `"llm"`, `"email"` or `"crawl:example.com"`. When omitted, the task takes part in no rate limiting and behaves as in earlier versions.

```python
from neotask import GroupLimit, TaskPoolConfig

config = TaskPoolConfig(
    group_limits={
        "llm": GroupLimit(max_concurrency=3, rate=60, per_seconds=60),
        "email": GroupLimit(max_concurrency=8),
    },
    group_limit_default=None,       # Default limit for unregistered groups; None = no limiting
    strict_groups=False,            # When True, submitting an unregistered group fails immediately
    rate_limit_defer_interval=0.05, # Re-enqueue delay when admission is denied (seconds)
)
pool.submit(data, group="llm")
pool.submit_many([data1, data2], group="llm")
```

`TaskScheduler`'s `submit_delayed`, `submit_interval` and `submit_cron` also accept `group`, and every scheduled execution goes through admission again.

## GroupLimit

| Field | Default | Notes |
| --- | --- | --- |
| `max_concurrency` | `None` | Maximum concurrently executing tasks in the group; both suspending and reaching a terminal state release the quota |
| `rate` | `None` | Maximum number of starts per unit of time (token bucket) |
| `per_seconds` | `1.0` | Length of the rate window in seconds |
| `burst` | Equal to `rate` | Burst capacity |

- The two dimensions can be configured alone or together; when both are set, a task is admitted only if both allow it.
- Both dimensions `None` means no limiting, and the group takes part in no gating.
- `rate` counts starts and is independent of execution duration; `max_concurrency` covers the period in which a task is executing.

## Admission semantics

- Admission is **non-blocking** and happens before execution: a task that cannot get a quota is re-enqueued after a short `rate_limit_defer_interval` delay instead of blocking a Worker.
- Time spent waiting for rate limiting does not count toward `task_timeout` and consumes no retry budget; `retry_count` stays unchanged.
- Suspending (`wait_for_signal`) releases the concurrency quota, and the task goes through admission again after waking.
- Dynamic group state is LRU-bounded to 1024 idle groups to keep high-cardinality group names from growing memory without bound; active groups are never evicted.
- All nodes are equal and group concurrency is measured **per node**; when Redis is shared across nodes, group limits are not aggregated across nodes.

## Group validation

| Config | Behavior |
| --- | --- |
| `group_limit_default` set | Unregistered groups use the default limit |
| Not set and `strict_groups=False` | Treated as unlimited; each unknown group logs a warning once |
| Not set and `strict_groups=True` | Raises `UnknownGroupError` (a subclass of `ValueError`) at submit time and the task is not created |

## `rate_limit_key` alias (1.10)

```python
pool.submit(data, rate_limit_key="user:42")
```

- `rate_limit_key` is an API alias for `group` and persists as `group`;
- passing a different `group` and `rate_limit_key` raises `InvalidTaskFieldError`;
- no new task field; query and persistence semantics are unchanged;
- limiting remains **process-local**, not a global Redis quota.

## Periodic task slot deduplication

Every scheduled execution of a periodic task corresponds to a slot, uniquely determined by "periodic task ID + scheduled time". 1.5 encodes the slot into the task_id of the executed task:

```text
PRD_{periodic_task_id}_{slot}
```

- A duplicate trigger for the same slot, or a scheduler restart, only hits the storage unique key on resubmit and produces no second task.
- Deduplication relies on the atomic unique write already present in all three backends; it adds no Redis key family and needs no leader election.
- It only guarantees "at most one submit per slot per node", not exactly-once execution; Worker failures, retries and reclamation still follow at-least-once semantics.
- Overlapping execution of periodic tasks is not prevented: if the previous slot has not finished, the next slot is still enqueued.
- Claiming slots across instances is not implemented yet; multiple instances scheduling the same periodic definition may still submit duplicates, so keep a single scheduler on the business side.

:::warning

**Do not parse the task_id of periodic runs:** since 1.5 the ID uses a deterministic format and exists only for deduplication. Scripts that rely on the old `PRD_{timestamp}_{random}` format must be adjusted and should correlate tasks through `parent_task_id` or a business field.

:::

## Related configuration

`GroupLimit`, `group_limits`, `group_limit_default`, `strict_groups` and `rate_limit_defer_interval` are available on both `TaskPoolConfig` and `SchedulerConfig`, and `TaskScheduler` passes them through to its internal `TaskPool`. See the [configuration reference](../start/configuration.md) for all fields.

## Notes and best practices

- Group limits are per-node: with multiple nodes sharing Redis, `max_concurrency` and `rate` are not aggregated across nodes; use Redis counters or a distributed lock in the business layer for a global quota.
- Admission is non-blocking: tasks that cannot get a slot are re-enqueued with a short `rate_limit_defer_interval` delay; waiting for admission does not count toward `task_timeout` and consumes no retry budget.
- With `strict_groups=True`, submitting an unregistered group raises `UnknownGroupError` and creates no task; without `group_limit_default` and with `strict_groups=False` the group runs unlimited and warns once per unknown group.
- `rate_limit_key` is only an API alias for `group`; passing different values for both raises `InvalidTaskFieldError`, and it remains a process-local limit, not a Redis global quota.
- Do not parse the `task_id` of periodic runs: since 1.5 it uses the deterministic `PRD_{periodic_task_id}_{slot}` format purely for deduplication; correlate through `parent_task_id` or a business field instead.
- Slot deduplication only guarantees at most one submission per slot on a single node; it does not guarantee exactly-once execution or prevent overlapping periodic runs, and cross-instance slot claiming is not implemented yet.
