---
title: "验证 / 反思配方"
description: "1.14 宿主侧 @with_verifier 配方：submit_chain + checkpoint 回退 + 重试分类组合生产者、验证者与反思循环，不新增核心 API。"
slug: /verify-reflect-recipe
sidebar_label: "验证 / 反思配方"
sidebar_position: 8
---

本页给出宿主侧的 `@with_verifier` 配方：用 `submit_chain` 串起“生产者 → 验证者”，生产者以 checkpoint 保存每轮草稿与反馈，验证者按失败性质区分临时故障与质量拒绝，宿主在质量拒绝后用 [checkpoint 回退](../reliability/checkpoint.md#checkpoint-history-rollback) 让生产者进入下一轮反思。完整可运行示例见 GitHub 上的 `examples/40_verify_reflect_recipe.py`；该配方只组合公开 API，不新增核心 API、字段或错误码。

## 使用场景

- 智能体生成 → 评审（rubric / LLM judge）→ 不通过则带着反馈重写，直到通过或达到轮次上限。
- 验证服务可能临时不可用（429 / 5xx）：临时故障应重试验证者，而不是触发生产者反思。
- 需要把“质量拒绝”和“执行异常”区分处理，同时不污染生产者的失败统计与重试预算。

## 组合方式

| 角色 | 使用能力 | 要点 |
| --- | --- | --- |
| 生产者 | `save_checkpoint` / `load_checkpoint` + `CHECKPOINT_ROLLBACK_KEY` | 每轮先读 `__checkpoint__` 与 `__checkpoint_rollback__`，把轮次、草稿、反馈写入新 checkpoint 后返回候选结果 |
| 验证者 | `submit_chain(..., inject_parent_result=True)` 子任务 | 从 `data["__parent_result__"]` 读取候选；步骤 `max_retries` 只覆盖验证调用本身，不消耗生产者重试 |
| 验证临时故障 | `report_failure("verifier_unavailable", "429", retryable=True)` | 走既有 `max_retries` / 退避链路，保留 `BUSINESS_FAILURE` 与 `failure_reason`；429/5xx 不触发反思回退 |
| 验证质量拒绝 | `raise NonRetryableError("rubric rejected: ...")` | 零重试、零死信，`error_info.code="NON_RETRYABLE_ERROR"`；宿主据此进入反思分支 |
| 反思回退 | `pool.rollback_checkpoint(producer_id, reason=feedback)` | 终态生产者回到最新 checkpoint 并重跑；原因写入 `data["__checkpoint_rollback__"]` 与 `task.retry`，下一次保存版本为回退头 +1 |
| 宿主循环 | `pool.pause()` → 回退 + 追加验证子任务 → `pool.resume()` | 暂停出队可避免生产者跑完后再挂子任务的竞态；追加子任务用 `submit_chain(..., parent_task_id=producer_id, inject_parent_result=True)` 等待父成功释放 |

## 装饰器骨架

```python
import functools

from neotask import NonRetryableError


def with_verifier(pool, *, verifier_role="verify", max_rounds=3, timeout=10.0):
    def decorator(producer):
        @functools.wraps(producer)
        async def handler(data):
            return await producer(data)  # worker 仍按原 handler 执行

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

生产者在 handler 内按如下方式处理轮次与反馈：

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

验证者遇到上游超时 / 429 等临时故障时，不要抛 `NonRetryableError`，改为：

```python
report_failure("verifier_unavailable", "429", retryable=True)
```

## 运行与验收要点

```bash
python examples/40_verify_reflect_recipe.py
```

- 示例输出验证：首轮验证先触发一次可重试 429（`retry_count=1`）再以 `NON_RETRYABLE_ERROR` 拒绝；两轮质量拒绝各触发一次 `rollback_checkpoint`（`task.retry` 携带 `checkpoint_version` / `rollback_reason`）；第三轮通过，生产者 checkpoint 历史保留 `[1, 2, 3]` 且 `v2` / `v3` 分别带上一轮反馈。
- 预算与上限：验证子任务步骤可传 `max_cost` / `max_tokens`，链级预算继承仍属后续范围；`max_rounds` 由宿主控制，耗尽返回 `accepted=False`，不无限循环；生产任务成本不因回退清零。
- 边界：`@with_verifier` 只是宿主侧组合示例，不进入核心 API；verify 提示词、rubric 与反思策略属于智能体/宿主；跨任务并发编排与多父 fan-in 仍归上层编排或后续版本。
- 注意：测试中验证者作为 `submit_chain` 子任务并注入 `__parent_result__`；若用独立新任务而非链，需要自行把候选结果放入子任务 `data`，不要依赖自动注入。

## 常见错误处理

| 现象 | 原因 | 处理方式 |
| --- | --- | --- |
| 验证临时故障触发反思 | 把所有验证异常都当成质量拒绝 | 仅 `error_info.code == "NON_RETRYABLE_ERROR"` 进入回退；其他异常继续抛出或记录 |
| 生产者跑飞导致新验证者错过 | `rollback_checkpoint` 后未暂停出队，生产者先完成 | 回退前 `pool.pause()`，追加验证链后再 `pool.resume()` |
| 验证者重试消耗生产者预算 | 把验证步骤和生产者放在同一条重试配置里 | 验证步骤单独设 `max_retries` / `retry_delay`，生产者步骤设 `max_retries: 0` |
| 回退后读到旧反馈 | 生产者只读 `__checkpoint__`，忽略 `__checkpoint_rollback__` | 每轮读取 `data["__checkpoint_rollback__"]`，把 `reason` 传给生成逻辑 |
| checkpoint 版本号跳跃 | 回退后目标版本仍是头，后续保存从目标 +1 继续 | 依赖 `rollback_checkpoint` 的截断语义；需要固定版本时传 `version=` |

## 边界与注意事项

- 该配方依赖 1.14 的 `rollback_checkpoint(reason=...)` 与 1.13 的重试分类；旧版本请先升级。
- 回退仅接受终态任务（`failed` / `cancelled` / `success`）；目标不存在、非终态或 checkpoint 未启用时返回 `False`，需要宿主显式处理。
- `rollback_checkpoint` 会截断比目标更大的版本；若业务需要多分支草稿，不要使用默认的最新回退，而是显式传 `version=`。
- `@with_verifier` 的同步宿主循环应在任务池事件循环线程之外调用（如在 `main()` 或外部线程）；在异步宿主里改用 `_async` API 编排。
- 预算、上下文与重试语义均由既有 API 决定，本配方不修改核心调度或契约。

:::note

**相关页面：**[断点续跑](../reliability/checkpoint.md) · [重试策略 RetryPolicy](../concepts/retry-policy.md) · [预算护栏](../concepts/budget-guard.md) · [智能体嵌入](./agent-embedding.md)

:::

## 注意事项与建议

- 验证者的“临时故障”与“质量拒绝”必须用不同失败类型表达：前者走重试，后者走 `NonRetryableError` 与反思回退。
- 生产者每轮先读 checkpoint 与回退原因再生成，确保反馈真正进入下一轮。
- 控制 `max_rounds` 与验证超时，避免验证器持续拒绝时无限循环；耗尽时返回结构化拒绝结果给宿主。
- 示例与断言位于 `examples/40_verify_reflect_recipe.py`，修改配方时同步更新并通过真实运行验证。
