---
title: "Agent embedding"
description: "NeoTask agent embedding overview: choose the right page for waiting, streaming results, budget guard, failure classes, Blackboard, Session, Evals, Analytics, checkpoint rollback, verification recipe and operations."
slug: /agent-embedding
sidebar_label: "Agent embedding"
sidebar_position: 6
---

NeoTask is an execution SDK embedded in the host process, not a standalone service. This page is navigation only; each capability has its own page.

## Use cases

- Embed NeoTask in a host process (web service, CLI or agent runtime) and quickly find the page for each capability.
- Pick the right entry when you need to wait synchronously for results, read `current_task()`, show multi-stage progress or expose `snapshot()` to a UI.
- Look up the docs for per-user / API key rate limits, result TTL control, or cluster status / dead letter / compact operations views.
- Start from a minimal runnable example to confirm the embedding approach.

## Choose by need

| Need | Page |
| --- | --- |
| Wait from a sync thread or async endpoint | [Integration: Python and HTTP](./integration.md#python) |
| Multi-task waiting, `wait_any` and streaming results | [Multi-task waiting and streaming](../concepts/result-waiting.md) |
| Cap per-task cost / token usage | [Budget guard](../concepts/budget-guard.md) |
| Distinguish retryable and non-retryable failures | [RetryPolicy: failure classes](../concepts/retry-policy.md#failure-classification) |
| Starting configuration for production | [Production config preset](./configuration.md#production-preset) |
| Executor routing / multi-parent fan-in recipes | [Custom executors](../concepts/custom-executor.md#executor-routing) · [Task dependencies](../concepts/task-dependencies.md#local-fan-in) |
| Read task_id / parent / metadata in a handler | [Task links and context: current_task](../concepts/task-context.md) |
| Share context or correlate tasks by session | [Shared context (Blackboard)](../concepts/blackboard.md) · [Session dimension](../concepts/session.md) |
| Report evaluations and aggregate session quality / cost | [Evaluation reporting (Evals)](../concepts/evaluations.md) · [Read-only quality report (Analytics)](../reliability/analytics.md) |
| Rewrite after a rejected verification (reflection loop) | [Verification / reflection recipe](./verify-reflect-recipe.md) |
| Continue with the next step after parent success | [Task dependencies and chains](../concepts/task-dependencies.md) · [Checkpoints and rollback](../reliability/checkpoint.md#checkpoint-history-rollback) |
| Staged progress such as `2/3 · inference` | [Progress substeps](../concepts/progress.md) |
| Show runtime state to an agent/UI | [Display snapshot](../reference/snapshot.md) |
| Rate limit by user / API key | [Group limits: rate_limit_key](../concepts/group-limits.md) |
| Result TTL and manual cleanup | [Persistence and cleanup](../concepts/persistence.md) |
| cluster status / dead letters / compact | [Operations and diagnostics](../reference/operations.md) |
| FastAPI / LangGraph examples | [GitHub examples](https://github.com/neopen/neotask/tree/main/examples) |

## Short example

```python
from neotask import TaskPool, TaskPoolConfig, current_task, report_progress

async def handler(data):
    task = current_task()
    await report_progress(0.5, "inference", step=2, total_steps=3)
    return {"task_id": task.task_id, "text": data["prompt"]}

async def main():
    with TaskPool(handler, TaskPoolConfig.memory()) as pool:
        task_id = pool.submit({"prompt": "hello"}, rate_limit_key="user:42")
        result = await pool.wait_for_result_async(task_id, timeout=30)
        print(result, pool.snapshot())
```

## Agent practices (1.13–1.14)

| Practice | Key points | Example / page |
| --- | --- | --- |
| Streaming consumption | Use `iter_results_async()` / `as_completed()` to handle each completion, `wait_any()` for the first terminal task, and `wait_all()` for all results in input order | `examples/37_streaming_results.py` · [Multi-task waiting and streaming](../concepts/result-waiting.md) |
| Budget guard | Set `max_cost` / `max_tokens` at submit; call `report_cost()` between calls and check `remaining_budget()` to stop early | `examples/38_budget_guard.py` · [Budget guard](../concepts/budget-guard.md) |
| Failure classes | Raise `NonRetryableError` for validation / policy rejection; use `report_failure(..., retryable=True)` for upstream 429 / 5xx | `examples/39_retry_classification.py` · [RetryPolicy](../concepts/retry-policy.md) |
| Artifact references | Store large results in object storage and keep only small references such as `uri`, `sha256`, `bytes` in the task | [Cost and duration](../reliability/cost-tracking.md) |
| Cancellation boundaries | Cancellation does not refund; reported cost is kept; async tasks can be injected with cancellation while thread / process cannot be forcibly interrupted | [Failure recovery](../reliability/failure-recovery.md) |
| Trace pass-through | Put `trace_id` / `run_id` in `metadata`; express lineage with `parent_task_id` and `submit_chain` | [Task links and context](../concepts/task-context.md) |
| Verification / reflection recipe (1.14) | Producer saves checkpoints, verifier separates transient failures from `NonRetryableError`; after quality rejection, `rollback_checkpoint(reason=...)` returns the producer to the next round | `examples/40_verify_reflect_recipe.py` · [Verification / reflection recipe](./verify-reflect-recipe.md) |
| Session and quality review (1.14) | Pass `session_id` at submit; record scores with `report_evaluation` and aggregate success rate, retries and cost per session with `neotask analytics` | [Session dimension](../concepts/session.md) · [Evaluation reporting](../concepts/evaluations.md) · [Quality report](../reliability/analytics.md) |

- Always close streams on early exit (sync `with` / `close()`, async `await stream.aclose()`); sync `as_completed()` must not be called on the `TaskPool` event loop thread.
- The budget guard is cooperative and does not interrupt in-flight model calls; the process executor does not propagate ContextVar, so `remaining_budget()` returns `None` there — use `pool.report_cost(task_id, ...)` instead.
- For 1.14 external Blackboard backends (SQLite / Redis) inside handlers, always use `pool.context_*_async`; evaluation scores are not interpreted and never affect scheduling or budgets.

## Boundaries

- `rate_limit_key` is process-local, not a global Redis quota.
- The process executor does not propagate ContextVar across processes; `current_task()` returns `None`.
- NeoTask ships no built-in artifact storage, reference resolution, model gateway or tracing SDK; the host or companion components own them.
- NeoTask does not ship an official Docker/Compose/Helm distribution; the host owns containerization.

## Notes and best practices

- `rate_limit_key` remains a process-local limit, not a global Redis quota; control quotas in the business layer when you need a global limit across nodes.
- The process executor does not propagate ContextVar across processes and `current_task()` returns `None`, so pass arguments explicitly; progress reporting and checkpoints are unavailable there too.
- NeoTask does not ship an official Docker/Compose/Helm distribution; the host owns containerization and deployment.
- This page is navigation only; for exact parameters, defaults and version differences rely on each capability page and the configuration reference.
- The minimal example uses the memory backend, which loses state on process exit; switch to SQLite / Redis and see the corresponding pages when you need persistence across restarts.
