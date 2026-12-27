---
title: "Task explanation explain_task"
description: "v1.11 read-only explanation schema v1: queue, dependency blocking, retry and deterministic suggestions; v1.13 adds an optional budget section."
slug: /task-explanation
sidebar_label: "Task explanation explain_task"
sidebar_position: 5
---

`explain_task()` summarizes a task's queue, dependency and retry state for troubleshooting and host display. The output is a stable read-only schema and never includes task `data` or `result`.

## Call

```python
info = pool.explain_task(task_id)              # sync
info = await pool.explain_task_async(task_id)  # async
```

Returns `None` if the task does not exist. `TaskScheduler` provides the same delegated methods.

## Output

```python
{
    "schema_version": 1,
    "task_id": "TSK...",
    "status": "pending",
    "priority": 2,
    "node_id": "",
    "queue": {"queued": False, "delayed": False},
    "dependency": {
        "parent_task_id": "TSK...",
        "parent_trigger": "success",
        "parent_status": "running",
        "blocked": True,
    },
    "retry": {
        "retry_count": 0,
        "max_retries": 3,
        "retry_delay": 1.0,
        "backoff": "linear",
        "max_delay": None,
        "next_delay": 1.0,
    },
    "last_error": {"code": None, "retryable": False},
    "suggestions": ["parent is still running; child will be released after parent SUCCESS"],
}
```

When the task configures `max_cost` / `max_tokens`, the output adds an optional `budget` section (`schema_version` stays `1`):

```python
{
    "schema_version": 1,
    # ... other fields
    "budget": {
        "max_cost": 0.5, "max_tokens": 10000,
        "estimated_cost": 0.52, "tokens_in": 6000, "tokens_out": 4500,
        "tokens_used": 10500,
        "remaining_cost": 0.0, "remaining_tokens": 0,
        "cost_exceeded": True, "tokens_exceeded": True, "exceeded": True,
    },
}
```

| Field | Description |
| --- | --- |
| `queue` | `queued` for the immediate queue, `delayed` for the delayed queue; both `false` means not enqueued |
| `dependency` | Parent task, trigger mode, parent status and whether blocked |
| `retry` | Effective retry settings; `next_delay` is the next retry delay, `null` when the budget is exhausted |
| `last_error` | Stable error code and retryable flag from `error_info` |
| `suggestions` | Deterministic cause and action hints |
| `budget` | 1.13 optional section, present only when a budget cap is configured; fields match `remaining_budget()` plus `max_cost` / `max_tokens` and current accumulated usage |

## Use cases

- Check whether a child is blocked because its parent has not succeeded.
- See whether a task is in the immediate or delayed queue, plus its next retry delay.
- Check in 1.13 whether a task has budget caps, current usage and whether it exceeded them.
- Render unified diagnostics in the web task detail and operations scripts.

```python
info = pool.explain_task(task_id)
for line in info["suggestions"]:
    print(line)
```

## Boundaries

- Read-only: does not load or return `data` / `result`, and triggers no state change.
- The schema only grows with additive fields; incompatible changes bump `schema_version`; the 1.13 `budget` section is an optional addition, and without a budget the original top-level key set is kept.
- Suggestions are deterministic rules, not probabilistic diagnosis; `BUDGET_EXCEEDED` and `NON_RETRYABLE_ERROR` produce deterministic suggestions.
- Related: [Task dependencies](../concepts/task-dependencies.md) · [RetryPolicy](../concepts/retry-policy.md) · [Budget guard](../concepts/budget-guard.md) · [Priority queue](../concepts/priority-queue.md)

## Notes and best practices

- Read-only: it neither loads nor returns `data` / `result` and triggers no state change, so it is safe for troubleshooting and host display.
- The schema only grows with additive fields and incompatible changes bump `schema_version`; parsers should check `schema_version` for compatibility.
- Suggestions come from deterministic rules rather than probabilistic diagnosis; use them for display and script hints, not as the sole basis for business decisions.
- Returns `None` when the task does not exist, so callers must handle null; `TaskScheduler` provides the same delegated methods.
- Check `dependency.blocked` to see whether a child is blocked; `queue.queued` and `queue.delayed` both `false` mean not enqueued, and `retry.next_delay` is `null` once the retry budget is exhausted.
- The `budget` section only appears when `max_cost` or `max_tokens` is configured, and `schema_version` remains 1; do not rely on the key existing without a budget — use `info.get("budget")`.
- `NON_RETRYABLE_ERROR` suggests fixing the input or cause and resubmitting, while `BUDGET_EXCEEDED` suggests raising the cap or reducing usage and retrying manually; neither retries automatically.
