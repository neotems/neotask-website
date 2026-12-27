---
title: "Verification / reflection recipe"
description: "1.14 host-side @with_verifier recipe: combine submit_chain, checkpoint rollback and retry classes into a producer, verifier and reflection loop without new core API."
slug: /verify-reflect-recipe
sidebar_label: "Verification / reflection recipe"
sidebar_position: 8
---

This page shows a host-side `@with_verifier` recipe: `submit_chain` connects a producer and a verifier, the producer stores each round's draft and feedback in checkpoints, the verifier separates transient failures from quality rejection, and the host uses [checkpoint rollback](../reliability/checkpoint.md#checkpoint-history-rollback) after a quality rejection to run another reflection round. A complete runnable example is `examples/40_verify_reflect_recipe.py` on GitHub; the recipe uses only public APIs and adds no core API, field or error code.

## Use cases

- Agent generation → review (rubric / LLM judge) → rewrite with feedback until accepted or rounds are exhausted.
- The verifier may be temporarily unavailable (429 / 5xx): transient failures should retry the verifier, not trigger producer reflection.
- You need to distinguish quality rejection from execution exceptions without polluting the producer's failure counts or retry budget.

## Composition

| Role | APIs | Key points |
| --- | --- | --- |
| Producer | `save_checkpoint` / `load_checkpoint` + `CHECKPOINT_ROLLBACK_KEY` | Read `__checkpoint__` and `__checkpoint_rollback__` each round; save round, draft and feedback in a new checkpoint before returning the candidate |
| Verifier | `submit_chain(..., inject_parent_result=True)` child task | Reads the candidate from `data["__parent_result__"]`; the step `max_retries` covers only the verifier call, not the producer |
| Transient verifier failure | `report_failure("verifier_unavailable", "429", retryable=True)` | Uses the existing `max_retries` / backoff chain, preserving `BUSINESS_FAILURE` and `failure_reason`; 429/5xx do not trigger reflection |
| Quality rejection | `raise NonRetryableError("rubric rejected: ...")` | Zero retries, zero dead letters, `error_info.code="NON_RETRYABLE_ERROR"`; the host enters the reflection branch |
| Reflection rollback | `pool.rollback_checkpoint(producer_id, reason=feedback)` | Resets the terminal producer to its latest checkpoint and re-enqueues it; reason goes to `data["__checkpoint_rollback__"]` and `task.retry`, and the next save is rollback head + 1 |
| Host loop | `pool.pause()` → rollback + append verifier child → `pool.resume()` | Pausing dequeue avoids the producer finishing before the next verifier child is attached; attach with `submit_chain(..., parent_task_id=producer_id, inject_parent_result=True)` |

## Decorator skeleton

```python
import functools

from neotask import NonRetryableError


def with_verifier(pool, *, verifier_role="verify", max_rounds=3, timeout=10.0):
    def decorator(producer):
        @functools.wraps(producer)
        async def handler(data):
            return await producer(data)  # worker still runs the original handler

        def run_job(data):
            producer_id, verifier_id = pool.submit_chain(
                [
                    {"data": {"role": "produce", **data}, "max_retries": 0},
                    {"data": {"role": verifier_role}, "max_retries": 1, "retry_delay": 0.01},
                ],
                inject_parent_result=True,
            )
            for _ in range(max_rounds):
                try:
                    verdict = pool.wait_for_result(verifier_id, timeout=timeout)
                    return {"accepted": True, "verdict": verdict, "producer_id": producer_id}
                except Exception:
                    view = pool.get_result(verifier_id)
                    if view["error_info"]["code"] != "NON_RETRYABLE_ERROR":
                        raise
                    feedback = view["error"]
                    pool.pause()
                    try:
                        pool.rollback_checkpoint(producer_id, reason=feedback)
                        verifier_id = pool.submit_chain(
                            [{"data": {"role": verifier_role}, "max_retries": 1, "retry_delay": 0.01}],
                            parent_task_id=producer_id,
                            inject_parent_result=True,
                        )[0]
                    finally:
                        pool.resume()
            return {"accepted": False, "producer_id": producer_id}

        handler.run_job = run_job
        return handler
    return decorator
```

The producer handler reads rounds and feedback like this:

```python
async def produce(data):
    state = await load_checkpoint() or {}
    rollback = data.get("__checkpoint_rollback__") or {}
    round_no = int(state.get("round", 0)) + 1
    draft = await generate(data["prompt"], feedback=rollback.get("reason"))
    await save_checkpoint({"round": round_no, "draft": draft})
    return {"draft": draft, "round": round_no}


async def verify(data):
    candidate = data["__parent_result__"]
    ok, feedback = await judge(candidate["draft"])
    if not ok:
        raise NonRetryableError(f"rubric rejected: {feedback}")
    return {"accepted": True, "feedback": feedback}
```

When the verifier hits a transient failure such as timeout or 429, report it instead of raising `NonRetryableError`:

```python
report_failure("verifier_unavailable", "429", retryable=True)
```

## Running and acceptance points

```bash
python examples/40_verify_reflect_recipe.py
```

- The example asserts: the first verification triggers a retryable 429 (`retry_count=1`) and then rejects with `NON_RETRYABLE_ERROR`; two quality rejections each trigger `rollback_checkpoint` (`task.retry` carries `checkpoint_version` / `rollback_reason`); the third round passes; producer checkpoint history stays `[1, 2, 3]` with `v2` / `v3` carrying the previous feedback.
- Budget and limits: verifier steps may pass `max_cost` / `max_tokens`; chain-level budget inheritance is out of scope; `max_rounds` is host-controlled and returns `accepted=False` when exhausted; producer cost is not cleared by rollback.
- Boundaries: `@with_verifier` is a host-side composition example, not core API; prompts, rubrics and reflection policies belong to the agent/host; cross-task concurrent orchestration and multi-parent fan-in belong to upper orchestration or later versions.
- Note: in the tests the verifier is a `submit_chain` child with `__parent_result__` injection; if you submit an independent task instead, place the candidate in the child's `data` yourself instead of relying on injection.

## Common pitfalls

| Symptom | Cause | Handling |
| --- | --- | --- |
| Transient verifier failure triggers reflection | Every verifier exception is treated as quality rejection | Only roll back when `error_info.code == "NON_RETRYABLE_ERROR"`; re-raise or record other errors |
| Producer races ahead and misses the new verifier | Dequeue is not paused after rollback | Call `pool.pause()` before rollback and `pool.resume()` after appending the verifier chain |
| Verifier retries consume the producer budget | Same retry settings for producer and verifier | Give the verifier step its own `max_retries` / `retry_delay`; set `max_retries: 0` on the producer step |
| Producer sees stale feedback after rollback | Producer reads `__checkpoint__` but ignores `__checkpoint_rollback__` | Read `data["__checkpoint_rollback__"]` each round and pass `reason` into generation |
| Checkpoint versions jump | Rollback truncates higher versions, so later saves continue at target + 1 | Rely on `rollback_checkpoint` truncation; pass explicit `version=` when needed |

## Boundaries and notes

- This recipe depends on 1.14 `rollback_checkpoint(reason=...)` and 1.13 retry classes; upgrade older versions first.
- Rollback accepts terminal tasks only (`failed` / `cancelled` / `success`); missing target, non-terminal task or disabled checkpoints return `False`, which the host must handle.
- `rollback_checkpoint` truncates versions above the target; if you need branching drafts, pass `version=` explicitly instead of rolling back to latest.
- The sync host loop must run outside the pool event-loop thread (for example in `main()` or an external thread); in async hosts use the `_async` APIs.
- Budget, context and retry semantics stay governed by the existing APIs; this recipe changes no core scheduling or contract.

:::note

**Related pages:** [Checkpoints](../reliability/checkpoint.md) · [RetryPolicy](../concepts/retry-policy.md) · [Budget guard](../concepts/budget-guard.md) · [Agent embedding](./agent-embedding.md)

:::

## Notes and best practices

- Express verifier transient failures and quality rejection with different failure types: retries for transient, `NonRetryableError` plus reflection rollback for quality.
- Make the producer read both checkpoint state and rollback reason each round so feedback actually enters the next draft.
- Cap `max_rounds` and verifier timeouts so persistent rejection cannot loop forever; return a structured rejection result to the host when exhausted.
- The example and assertions live in `examples/40_verify_reflect_recipe.py`; update and run it whenever you change the recipe.
