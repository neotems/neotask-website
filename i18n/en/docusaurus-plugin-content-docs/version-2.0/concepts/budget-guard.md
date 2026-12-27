---
title: "Budget guard"
description: "1.13 per-task max_cost / max_tokens budget guard: strictly greater triggers BUDGET_EXCEEDED, remaining_budget and cooperative boundaries."
slug: /budget-guard
sidebar_label: "Budget guard"
sidebar_position: 13
---

1.13 adds optional cost and token caps per task: `max_cost` / `max_tokens`. When accumulated usage **strictly exceeds** a cap, the task ends with `BUDGET_EXCEEDED`, keeps the accumulated cost, and is not retried or sent to dead letters. The guard is cooperative and does not interrupt an in-flight model call.

## Use cases

- Set a cost or token cap per task when an agent calls models or external APIs, preventing runaway spend from loops.
- Tier batch generation tasks by budget; over-limit tasks fail directly while keeping consumed cost for reconciliation.
- Read `remaining_budget()` between model calls in a handler to wrap up early and return partial results.

## Set caps at submit time

```python
from neotask import remaining_budget, report_cost

async def call_model(data):
    for prompt in data["prompts"]:
        result = await call_model_once(prompt)
        report_cost(
            tokens_in=result.tokens_in,
            tokens_out=result.tokens_out,
            api_calls=1,
            estimated_cost=result.cost,
            currency="USD",
        )
        budget = remaining_budget()
        if budget and budget["exceeded"]:
            return {"stopped": True, "done": False}
    return {"done": True}

with TaskPool(call_model, TaskPoolConfig.memory()) as pool:
    task_id = pool.submit(
        {"prompts": ["..."]},
        max_cost=0.5,        # non-negative finite amount; None means unlimited
        max_tokens=10_000,   # cap on tokens_in + tokens_out; None means unlimited
    )
```

| Parameter | Type | Validation |
| --- | --- | --- |
| `max_cost` | `float \| None` | Non-negative finite value; rejects bool, negatives, NaN / Inf and wrong types |
| `max_tokens` | `int \| None` | Non-negative integer; accumulates `tokens_in + tokens_out` |

- Invalid values raise `InvalidTaskFieldError` and the task is not stored; omitting them (`None`) means unlimited.
- Available entry points: `submit()` / `submit_async()`, `submit_many()`, `submit_batch()` (batch defaults with per-entry overrides), `submit_chain()` (first step and each step), `create_pending_task()`, and `TaskScheduler`'s `submit` / `submit_delayed` / `submit_at` / `submit_many` / `submit_chain`.
- In `submit_batch()`, an entry is parsed as a structured entry only when it is a mapping, its `data` is a mapping, and it contains `max_cost` or `max_tokens`; omitted fields inherit batch defaults; raw entries keep `data` unchanged and apply batch defaults.
- Fields persist with the task: Memory / Redis need no migration; legacy SQLite DBs gain the columns at startup.

## Evaluation and terminal state

Evaluation happens in one place — `TaskLifecycleManager.apply_cost()`: executor `report_cost()`, external `pool.report_cost()`, and worker success / failure / retry / cancellation cost persistence all go through it.

| Condition | Result |
| --- | --- |
| `estimated_cost > max_cost` or `tokens_in + tokens_out > max_tokens` | Task ends as `FAILED` with `error_info.code = "BUDGET_EXCEEDED"`, `retryable = false`, `failure_reason = "budget_exceeded"` |
| Equal to the cap | Not triggered |
| Cost appended after a task is terminal | Cost is accumulated only; state and error are not rewritten |

- Over-limit tasks do not enter automatic retries or dead letters (same as business failures); accumulated cost fields are kept.
- Reuses the `task.failed` event with `reason="budget_exceeded"`; no new event type.
- If the handler keeps running and returns after a budget termination, the worker's completion write is rejected by the terminal guard (`already in terminal state` in logs is expected race noise) and cannot revert to `success`.
- The process executor does not propagate ContextVar: reporting via `pool.report_cost(task_id, ...)` in the parent process triggers the same budget evaluation.

## Query remaining_budget() in handlers

```python
from neotask import remaining_budget

snapshot = remaining_budget()
```

- Returns a read-only copy with fields `max_cost`, `max_tokens`, `estimated_cost`, `tokens_in`, `tokens_out`, `tokens_used`, `remaining_cost`, `remaining_tokens`, `cost_exceeded`, `tokens_exceeded`, `exceeded`.
- The snapshot includes persisted usage plus usage already registered via `report_cost()` in this run but not yet persisted.
- Visible in async / thread executors; returns `None` when the task has no budget cap, outside the task execution context, or in the process executor.
- Only for stopping early; it does not force-cancel the task — the handler decides whether to stop.

## Working with explain_task and cost aggregation

```python
info = pool.explain_task(task_id)
print(info.get("budget"))  # only present when a budget cap is configured
# {"max_cost": 0.5, "max_tokens": 10000, "estimated_cost": 0.52, ...}

print(pool.get_cost_summary(task_ids))
```

- `explain_task()` adds an optional `budget` section only when the task configures a cap; `schema_version` stays `1`; `BUDGET_EXCEEDED` produces a deterministic suggestion (raise the cap or reduce usage, then retry manually).
- Result views gain no budget fields; read budget config and usage via task records and `explain_task()`.
- Cost aggregation still uses `get_cost_summary()`; consumed cost of over-limit failed tasks is included as usual.

## Boundaries

- **Cooperative, not forced interruption**: the budget guard cannot interrupt an in-flight model call or blocking IO; it only acts when cost is reported or when terminal cost is persisted. To stop early, call `report_cost()` between calls and check `remaining_budget()`.
- Cancellation does not refund: cost already reported on the cancellation path is still persisted and kept; when budget and cancellation overlap, whichever terminal state is persisted first wins.
- Cost and tokens are reported entirely by the caller; NeoTask does not parse model pricing; `estimated_cost` is a float and is not suitable for financial settlement.
- Terminal cleanup deletes cost details together with the task; archive aggregated bills externally if you need them long term.

## Notes and best practices

- Evaluation is **strictly greater than**: equal to the cap does not trigger; if you want "stop at the cap", check `remaining_budget()` in business code.
- `remaining_budget()` returns `None` without a cap or in the process executor, so callers must null-check; use `pool.report_cost(task_id, ...)` in the process executor.
- The budget cannot interrupt in-flight calls and is not a forced-cancel or real-time kill switch; check the budget between calls in high-cost scenarios.
- Over-limit tasks are not retried and not sent to dead letters but keep accumulated cost; diagnose with the `budget` section of `explain_task()` and `error_info.code="BUDGET_EXCEEDED"`.
- Archive bills regularly with `get_cost_summary()`, because terminal cleanup also deletes cost details.
