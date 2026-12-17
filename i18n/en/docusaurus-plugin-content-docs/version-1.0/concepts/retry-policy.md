---
title: "RetryPolicy"
description: "v1.11 RetryPolicy: fixed / linear / exponential backoff, delay cap and submit conflict validation."
slug: /retry-policy
sidebar_label: "RetryPolicy"
sidebar_position: 8
---

1.11 adds a per-task retry policy that expresses backoff mode and delay cap with one `RetryPolicy`. Default behavior remains linear backoff for backward compatibility.

## Use cases

- Back off transient downstream failures with `exponential` plus `max_delay` to cap retry pressure.
- Use `fixed` for a constant cadence, or the default `linear` for gentle growth.
- Customize backoff for a single task without changing pool defaults via `submit(..., retry_policy=...)`.

## Usage

```python
from neotask import RetryPolicy

policy = RetryPolicy(
    max_retries=5,
    delay=2.0,
    backoff="exponential",
    max_delay=30.0,
)

pool.submit(data, retry_policy=policy)
```

`retry_policy` accepts a `RetryPolicy` or a dictionary such as `{"max_retries": 3, "backoff": "fixed"}`. It works with immediate submit, `create_pending_task`, every `submit_chain` step, and `TaskScheduler.submit` / `TaskEngine.submit`.

## Delay formula

`attempt` starts at 1 for the first retry:

| `backoff` | Delay |
| --- | --- |
| `fixed` | `delay` |
| `linear` (default) | `delay × attempt` |
| `exponential` | `delay × 2^(attempt-1)` |

Every mode is capped by `max_delay`. There is no jitter, keeping timing deterministic and testable.

## Conflicts and defaults

- Passing `retry_policy` together with a conflicting `max_retries` / `retry_delay` raises `InvalidTaskFieldError`.
- Without `retry_policy`, task-level `max_retries` / `retry_delay` apply, falling back to pool configuration.
- Delayed and periodic entry points do not accept `retry_policy` yet; control retries inside the task if needed.
- `max_retries=0` disables automatic retries.

## Inspect the result

```python
task = pool.get_task(task_id)
print(task["retry_backoff"], task["retry_max_delay"], task["retry_count"])

info = pool.explain_task(task_id)
print(info["retry"])  # backoff / max_delay / next_delay
```

`explain_task().retry.next_delay` gives the next retry delay; it is `null` when the retry budget is exhausted. See [Task explanation](../reference/task-explanation.md).

## Notes and best practices

- Passing `retry_policy` together with conflicting `max_retries` / `retry_delay` raises `InvalidTaskFieldError`.
- Every mode is capped by `max_delay` and adds no jitter; add jitter in business code when needed.
- Delayed and periodic entry points do not accept `retry_policy` yet; control retries inside the task.
- `max_retries=0` disables automatic retries; read effective values and `next_delay` with `explain_task()`.
