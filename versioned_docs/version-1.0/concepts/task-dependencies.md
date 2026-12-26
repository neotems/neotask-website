---
title: "任务依赖与链式提交"
description: "v1.11 单父依赖：depends_on、父成功释放、失败传播与 submit_chain 示例；1.12 进程内轻量 fan-in 配方。"
slug: /task-dependencies
sidebar_label: "任务依赖与链式提交"
sidebar_position: 7
---

1.11 提供单父、同存储的任务依赖：父任务成功前，子任务只落库不入队；父成功后再释放执行。它是轻量执行原语，不是 DAG。

## 功能简介

任务依赖让“前一步成功后再执行下一步”成为存储层的确定性行为，而不是业务代码里的轮询和回调。子任务在提交时就以 `pending` 落库，但**不占用队列**；只有父任务进入 `success`，子任务才被原子释放并重新入队。

| 能力 | 说明 |
| --- | --- |
| 单父依赖 | `depends_on=parent_id` + `parent_trigger="success"`，只支持一个父任务 |
| 不入队阻塞 | 子任务保持 `pending`、`restore_pending=false`，不计入队列但计入 `pending` 统计 |
| 成功释放 | 父成功时幂等释放子任务：先标记可恢复，再入队，崩溃窗口由启动补偿 |
| 失败传播 | 父失败/取消/缺失时子任务以稳定错误码直接终结，不执行 |
| 链式提交 | `submit_chain()` 把多段步骤串成单父链，可选注入父结果 |
| 状态诊断 | `explain_task()` 的 `dependency.blocked` 与 `queue` 区分“阻塞中”与“排队中” |

## 使用场景

- 把「抓取 → 转换 → 发布」这类线性步骤串成流水线，前一步成功后再执行下一步。
- 让子任务只在父任务成功后执行，并在释放时由 `submit_chain()` 注入父结果。
- 父任务失败、取消或缺失时，希望子任务以稳定错误码直接终结而不是继续执行。
- 用 `explain_task()` 查看子任务是否被依赖阻塞。

## 父成功后执行

```python
from neotask import TaskPool

async def handle(data):
    return {"step": data["step"]}

with TaskPool(handle) as pool:
    parent = pool.submit({"step": "fetch"})
    child = pool.submit({"step": "transform"}, depends_on=parent)
    print(pool.wait_for_result(child, timeout=30))
```

`depends_on=parent_id` 等价于 `parent_task_id=parent_id` + `parent_trigger="success"`。

| 参数 | 说明 |
| --- | --- |
| `depends_on` | 父任务 ID；只在父任务成功终态后执行子任务 |
| `parent_trigger` | `none`（默认，仅关联）或 `success`（依赖父成功） |

- 父未终态时，子任务保持 `pending`、`restore_pending=false`，且不在队列中；不新增 `blocked` 状态。
- 父 `success` 后幂等释放子任务：先标记可恢复，再入队；崩溃窗口由启动 `reconcile()` 补偿。
- 阻塞子任务仍计入 `pending` 统计，用 `explain_task()` 的 `dependency.blocked` 判断。

## 工作原理

### 提交时：子任务落库但不入队

1. 校验 `depends_on` / `parent_task_id` 对应父任务存在且当前状态允许依赖；父不存在抛 `ParentTaskNotFoundError`，父已失败或取消抛 `ParentTaskNotSuccessError`。
2. 子任务以 `pending` 状态写入存储，记录 `parent_task_id`、`parent_trigger` 与内部恢复标记，但**不推入优先队列**，Worker 不会取到它。
3. 队列统计只统计真正可出队的任务；阻塞子任务仍计入 `pending` 总数，因此大量子任务会体现在 `pending` 指标中，需要用 `explain_task()` 区分。

### 父终态到子任务释放

```mermaid
sequenceDiagram
    participant P as 父任务 Worker
    participant S as 任务存储
    participant D as 依赖释放逻辑
    participant Q as 优先队列
    participant C as 子任务 Worker

    P->>S: 父任务写入 success + 发布终态事件
    D->>S: 按父索引查询阻塞子任务
    D->>S: 先标记 restore_pending（可恢复）并可选注入父结果
    D->>S: 子任务入队（按 task_id 幂等）
    D->>Q: notify_tasks_available 唤醒预取/Worker
    S->>Q: 子任务进入优先队列
    C->>S: 出队执行子任务
```

释放顺序固定为**先存储标记、后入队**：

- 如果进程在两步之间崩溃，启动恢复的 `reconcile()` 会发现 `restore_pending` 为真或父已终态但子仍阻塞的残留，并把它们重新释放或终结；
- 反向顺序（先入队后标记）会导致崩溃时任务已出队但存储仍认为阻塞，因此实现不会这样做；
- 重复释放由入队原语的 `task_id` 幂等与释放前的状态回查（重新读取子任务，确认仍是 `pending` 且未恢复）兜底。
- 如果同一父任务有大量阻塞子任务，释放按父索引逐条处理；业务侧应控制单个父的子任务数量。

### 父结果注入

`submit_chain(..., inject_parent_result=True)` 在子任务数据中写入内部开关 `__inject_parent_result__`；父成功释放时把父任务结果写入 `data["__parent_result__"]` 并移除开关。如果父结果不可 JSON 序列化，子任务以 `PARENT_RESULT_INVALID` 直接失败，而不是带着坏数据执行。这两个键为保留键，业务数据不要占用。

### 失败传播与启动补偿

父进入 `failed` 或 `cancelled` 时，依赖它的阻塞子任务会被递归终结为对应状态，并写入不可重试的错误码；父记录在清理后缺失时，残留子任务以 `PARENT_MISSING` 失败。启动或清理阶段的 `reconcile()` 还会处理“父已终态或缺失、但子仍阻塞”的历史残留，保证升级或异常重启后不会遗留永远无法执行的子任务。

## 失败传播

父任务失败、取消或记录缺失时，子任务按稳定错误码终结，`error_info.retryable=false`：

| 错误码 | 触发场景 |
| --- | --- |
| `PARENT_FAILED` | 父任务失败 |
| `PARENT_CANCELLED` | 父任务取消 |
| `PARENT_MISSING` | 父任务记录缺失 |
| `PARENT_RESULT_INVALID` | 链式注入的父结果不可 JSON 序列化 |

提交时父任务不存在或已失败/取消，分别抛 `ParentTaskNotFoundError`（`PARENT_NOT_FOUND`）与 `ParentTaskNotSuccessError`（`PARENT_NOT_SUCCESS`）。

## 链式提交

```python
ids = pool.submit_chain(
    [
        {"data": {"step": "draft"}},
        {"data": {"step": "review"}},
        {"data": {"step": "publish"}},
    ],
    inject_parent_result=True,
    idempotency_key="pipeline-42",
)
```

- 首段可依赖外部父，后续段依次依赖前一段；每段有独立的优先级与重试设置。
- `inject_parent_result=True` 在释放时把父结果写入 `data["__parent_result__"]`；`__inject_parent_result__` 是内部开关，业务数据不要占用这两个键。
- 某段失败只影响后继，不整链重跑。
- 幂等键只作用于首段；重复提交返回原链的 task_id 列表。

## 查看阻塞状态

```python
info = pool.explain_task(child)
print(info["dependency"])  # parent_task_id / parent_trigger / parent_status / blocked
print(info["queue"])       # queued / delayed
```

完整字段见 [任务解释](../reference/task-explanation.md)。

## 进程内轻量 fan-in 配方（1.12） {#local-fan-in}

核心依赖仍是单父，不做多父 fan-in；需要“多个上游全部成功后提交下游”时，可在宿主进程内用 `wait_all()` / `wait_any()` 与普通 `submit()` 组合：

```python
views = pool.wait_all(parent_ids, timeout=10)
if all(v is not None and v["status"] == "success" for v in views):
    child_id = pool.submit({"sources": parent_ids})
```

- 仅进程内有效，无重启恢复、无多进程 / 多实例一致性；强一致的单父串联请用 `submit_chain()`，真正的 DAG / 多父扇入交给 2.0 或上层编排。
- 需要逐条处理上游完成结果时用 1.13 的流式 `iter_results_async()` / `as_completed()`，处理逻辑见 [多任务等待与流式回收](./result-waiting.md)。
- 完整示例见仓库 `examples/36_local_fan_in.py`。

## 边界

- 单父、线性、同存储：单机多进程共享 Redis 可用，不保证跨主机；Memory 仅进程内，SQLite 单写入者。
- 不是 DAG：多父扇入、条件边与跨节点依赖交给上层编排或 2.0。
- 延迟、周期与批量入口不接受依赖；周期任务实例不作为依赖父。
- 单个父任务的阻塞子任务数量建议控制在合理量级，释放按父索引逐条处理。

## 注意事项与建议

- 只支持单父、线性、同存储依赖：不保证跨主机，也不是 DAG，多父扇入与条件边交给上层编排。
- 父未终态时子任务保持 `pending` 且不在队列中，但仍计入 `pending` 统计，用 `explain_task()` 的 `dependency.blocked` 区分。
- 提交前确认父任务存在且未失败或取消，否则抛 `ParentTaskNotFoundError` 或 `ParentTaskNotSuccessError`。
- `inject_parent_result=True` 会占用 `data["__parent_result__"]`，业务数据不要使用 `__parent_result__` 与 `__inject_parent_result__` 这两个键。
- 延迟、周期与批量入口不接受依赖，周期任务实例不能作为依赖父；链式提交每段有独立的优先级与重试设置，某段失败只影响后继。
- 幂等键只作用于首段，重复提交返回原链的 task_id 列表；单个父任务的阻塞子任务建议控制在合理量级。
- 多父汇合只能以进程内配方实现（`wait_all` 后普通提交），无重启恢复与多进程一致性；需要可靠串联请串联 `submit_chain()` 或用上层编排。