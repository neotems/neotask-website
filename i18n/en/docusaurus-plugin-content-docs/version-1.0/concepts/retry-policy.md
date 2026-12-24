---
title: "RetryPolicy"
description: "v1.11 RetryPolicy: fixed / linear / exponential backoff, delay cap and submit conflict validation; v1.13 failure classes and retryable business failures."
slug: /retry-policy
sidebar_label: "RetryPolicy"
sidebar_position: 8
---

1.11 adds a per-task retry policy that expresses backoff mode and delay cap with one `RetryPolicy`. 1.13 further classifies failures: ordinary exceptions retry automatically, `NonRetryableError` gets zero retries, and `report_failure(..., retryable=True)` enters the retry path. Default behavior remains linear backoff for backward compatibility.

## Use cases

- Back off transient downstream failures with `exponential` plus `max_delay` to cap retry pressure.
- Use `fixed` for a constant cadence, or the default `linear` for gentle growth.
- Customize backoff for a single task without changing pool defaults via `submit(..., retry_policy=...)`.
- Decide retries by failure class: input validation or policy rejection uses `NonRetryableError`, while upstream 429 / 5xx uses `report_failure(..., retryable=True)`.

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

## Failure classes and retries (1.13) {#failure-classification}

| Failure class | Trigger | `error_info` | Retry / dead letter | Typical cases |
| --- | --- | --- | --- | --- |
| Ordinary exception | Handler raises an `Exception` other than `NonRetryableError` | `HANDLER_ERROR`, `retryable=true` | Retries per `max_retries` / backoff; ends as `FAILED` and enters dead letters (Redis) when exhausted | Network blips, temporary dependency outage, code errors |
| Non-retryable exception | `raise NonRetryableError(...)` | `NON_RETRYABLE_ERROR`, `retryable=false` | Zero retries, zero dead letters, `retry_count` unchanged; `failure_reason=null` | Input / prompt validation failures, content policy rejections, inaccessible resources |
| Retryable business failure | `report_failure(reason, detail, retryable=True)` | `BUSINESS_FAILURE`, `retryable=true`, keeps `failure_reason` | Follows existing retry / backoff; enters dead letters when exhausted; clearing `failure_reason` on retry success | Upstream rate limits 429, 5xx and other transient business failures |
| Default business rejection | `report_failure(reason, detail)` (default `retryable=False`) | `BUSINESS_FAILURE`, `retryable=false`, `failure_reason=reason` | Ends directly as `FAILED`, zero retries, zero dead letters | Review rejection, risk control denial, business rule rejection |

```python
from neotask import NonRetryableError, report_failure

async def call_model(data):
    if not data.get("prompt"):
        raise NonRetryableError("invalid prompt")               # zero retries, zero dead letters
    if data.get("upstream_busy"):
        report_failure("upstream_busy", "429", retryable=True)  # enters retry / dead-letter path
        return {"retried": True}
    return {"ok": True}
```

- Selection principle: retries only make sense when running the same input again may succeed; use `NonRetryableError` for validation failures and policy rejections to avoid wasting `max_retries` and cost.
- `NonRetryableError` is exported from the top-level `neotask` package with class attribute `code="NON_RETRYABLE_ERROR"`; the worker fails the task directly without consuming `retry_count` or writing dead letters, reusing the `task.failed` event.
- `report_failure(..., retryable=True)` is only effective inside execution; `TaskPool.report_failure[_async]` / `TaskScheduler.report_failure[_async]` do not expose a `retryable` parameter, so parent processes can only fail the task directly.
- Async / thread executors can use `NonRetryableError` and `report_failure(retryable=True)` inside handlers; the process executor does not propagate ContextVar, so the parent process uses `pool.report_failure(task_id, reason)`.
- `max_retries=0` disables automatic retries for ordinary exceptions and retryable business failures, but does not change the zero-retry semantics of `NonRetryableError`.
- `explain_task()` gives a deterministic suggestion for `NON_RETRYABLE_ERROR` (fix the input or cause and resubmit) and for `BUDGET_EXCEEDED` (raise the cap or reduce usage). See [Task explanation](../reference/task-explanation.md).

## Notes and best practices

- Passing `retry_policy` together with conflicting `max_retries` / `retry_delay` raises `InvalidTaskFieldError`.
- Every mode is capped by `max_delay` and adds no jitter; add jitter in business code when needed.
- Delayed and periodic entry points do not accept `retry_policy` yet; control retries inside the task.
- `max_retries=0` disables automatic retries; read effective values and `next_delay` with `explain_task()`.
- Use `NonRetryableError` for deterministic failures such as validation or content policy rejection (zero retries, zero dead letters, `retry_count` unchanged); use `report_failure(..., retryable=True)` for transient 429 / 5xx business failures to enter the existing retry / dead-letter path.
- `pool.report_failure[_async]` has no `retryable` parameter; only handlers in async / thread executors can use `NonRetryableError` and `report_failure(retryable=True)`, while the process executor relies on the parent calling `pool.report_failure(task_id, reason)` to fail directly.
