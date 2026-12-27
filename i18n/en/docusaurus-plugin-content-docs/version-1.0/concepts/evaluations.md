---
title: "Evaluation reporting (Evals)"
description: "1.14 Evals write/read path: report_evaluation stores the latest evaluation, emits task.evaluation_reported, and get_evaluation_summary aggregates results."
slug: /evaluations
sidebar_label: "Evaluation reporting (Evals)"
sidebar_position: 16
---

1.14 adds an evaluation (Evals) write/read path: external evaluators or handlers call `report_evaluation` to store the latest `{score, labels, evaluator}` on a task, and `get_evaluation_summary` aggregates by task or session. NeoTask **does not interpret scores**, and evaluation never changes task state, retries, dead letters or budget decisions.

## Use cases

- An executor or judge model scores task output and attaches it to the task record for result views, `explain_task()` and local quality reports.
- Re-evaluating a task: the latest report wins; no history list is kept.
- Aggregate average, min/max score, label counts and evaluator counts by task, `session_id` or a task list.

## Quick example

```python
from neotask import TaskPool, TaskPoolConfig

with TaskPool(handler, TaskPoolConfig.memory()) as pool:
    task_id = pool.submit({"prompt": "Write a product blurb"}, session_id="chat-7")
    pool.wait_for_result(task_id)

    # Terminal tasks also accept evaluation reports
    pool.report_evaluation(
        task_id,
        score=0.86,
        labels=["pass", "needs_review"],
        evaluator="rubric-v2",
    )

    task = pool.get_task(task_id)
    print(task["evaluation"])
    # {'score': 0.86, 'labels': ['pass', 'needs_review'], 'evaluator': 'rubric-v2'}

    print(pool.get_result(task_id)["evaluation"])
    print(pool.explain_task(task_id)["evaluation"])

    summary = pool.get_evaluation_summary(session_id="chat-7")
    summary = pool.get_evaluation_summary([task_id])
```

Use the async variant inside handlers:

```python
async def handler(data):
    score = await judge_output(data)
    await current_pool.report_evaluation_async(
        current_task().task_id, score=score, labels=["auto"], evaluator="judge-1"
    )
    return {"score": score}
```

## API and fields

| Method | Description |
| --- | --- |
| `report_evaluation(task_id, score, labels=None, evaluator="")` | Store the latest evaluation; returns `True` on success, `False` when the task is missing; `_async` variant and `TaskScheduler` forwarding available |
| `get_evaluation_summary(task_ids=None, *, session_id=None)` | Aggregate evaluations; `task_ids=None` means all tasks; `_async` variant and `TaskScheduler` forwarding available |
| `get_task(task_id)["evaluation"]` / result view `evaluation` | Current `{score, labels, evaluator}` or `None` if never reported |
| `explain_task(task_id)["evaluation"]` | Optional section only when an evaluation exists; `schema_version` stays 1 |
| Event `task.evaluation_reported` | Published after a successful write with `{score, labels, evaluator}` as `data` |

### Evaluation validation

| Field | Validation and normalization |
| --- | --- |
| `score` | Must be a finite number (`int` / `float`; rejects `bool`, `NaN`, `Inf` and non-numbers); stored as a float; **not range-checked or clamped** |
| `labels` | Sequence of strings (`None` means empty; a bare string is rejected); each label is trimmed, blank labels dropped and duplicates removed keeping first order; at most 16 labels, each at most 64 characters |
| `evaluator` | String or `None` (normalized to `""`); trimmed; at most 128 characters |

Invalid values are rejected with `InvalidTaskFieldError`. Validation happens before reading the task, writing or emitting the event; **failed reports do not modify the task or emit an event**.

### Summary structure

| Field | Description |
| --- | --- |
| `task_count` | Total tasks in scope (all tasks, given `task_ids`, or after `session_id` filtering) |
| `evaluated_count` | Number of tasks with an evaluation |
| `average_score` / `min_score` / `max_score` | Computed over evaluated tasks; `None` when there are no evaluations |
| `label_counts` | Occurrence count of each label across current evaluations |
| `evaluator_counts` | Occurrence count of non-empty evaluators; empty strings are not counted |

Missing task IDs in `task_ids` are ignored; `session_id` and `task_ids` intersect; `session_id=None` means no session filter.

## Write semantics

- **Latest wins**: multiple `report_evaluation` calls on the same task keep the last successful report; there is no score history.
- **Terminal tasks accepted**: reports work for `pending` / `running` / `waiting` / `success` / `failed` / `cancelled`.
- **No scheduling side effects**: evaluation does not affect scheduling, retries, dead letters, budget decisions or failure classes; a low score never triggers retries or cancellation.
- **Persistence**: Memory / SQLite / Redis all store `evaluation` (Redis task JSON; SQLite `evaluation TEXT` JSON); old SQLite databases add the column automatically and old tasks read as `None`.
- **Events**: a successful write emits the EventBus event `task.evaluation_reported`; in durable event mode, `evaluation_reported` stays EventBus-only by default and is not part of the durable event set.

## Failure and error semantics

| Scenario | Behavior |
| --- | --- |
| Task does not exist | Returns `False`; no event |
| `score` is `bool` / `NaN` / `Inf` / string | Raises `InvalidTaskFieldError`; task unchanged |
| `labels` is a string, contains non-strings, a label exceeds 64 chars, or more than 16 after dedupe | Raises `InvalidTaskFieldError` |
| `evaluator` is non-string or exceeds 128 chars | Raises `InvalidTaskFieldError` |
| Storage write fails | Exception propagates; no partial evaluation, no event |
| Never reported | `evaluation` is `None`; summary has `evaluated_count=0` and empty/None stats |

## Boundaries and notes

- Score scale and direction are yours (0–1, 1–5, negative penalties); NeoTask only stores finite numbers and aggregates arithmetically.
- Labels are free text with no allowlist, mutual exclusion or hierarchy; labels written by different evaluators are counted together.
- Evaluation is the “current value”, not a ledger; persist per-run scores or audit trails in your consumer or business table when needed.
- Evaluation does not replace task `result`; do not treat it as execution output.
- `explain_task` only adds `evaluation` when present; other schema v1 fields are unchanged.

:::note

**Related pages:** [Read-only quality report](../reliability/analytics.md) · [Session dimension](./session.md) · [Task explanation explain_task](../reference/task-explanation.md) · [API reference](../reference/api-reference.md)

:::

## Notes and best practices

- From an external process call `pool.report_evaluation(task_id, ...)`; inside handlers use the `_async` variant.
- Standardize `evaluator` names and label vocabulary so summaries and quality reports aggregate cleanly.
- When evaluation failure must not break the main flow, catch `InvalidTaskFieldError` in the host, alert, and decide whether to retry judging.
- Evaluation does not modify budgets or terminal state; implement low-score retries explicitly in the host or with the [verification / reflection recipe](../start/verify-reflect-recipe.md).
