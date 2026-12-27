---
title: "多任务等待与流式回收"
description: "1.12–1.13 多任务等待：wait_all 完成通知快路径、wait_any、iter_results_async 与 as_completed 流式结果视图。"
slug: /result-waiting
sidebar_label: "多任务等待与流式回收"
sidebar_position: 12
---

1.7 引入 `wait_all()` 结果视图列表后，1.12 增加 `wait_any()` 与本地完成通知快路径，1.13 再补齐流式结果回收：`iter_results_async()` 与 `as_completed()`。它们共享同一套等待核心，返回结构一致的结果视图。

## 使用场景

- 批量提交后需要全部结果，并按输入顺序对齐：用 `wait_all()`。
- 只需要第一个终态任务（快速失败或先到先处理）：用 `wait_any()`。
- 任务完成一条就处理一条、避免整批等待：用 `iter_results_async()`（异步）或 `as_completed()`（同步）。
- 在智能体或 HTTP 宿主里等待多个子任务并逐条推进流程。

## 如何选择

| 需求 | API | 返回 |
| --- | --- | --- |
| 单个任务结果 | `wait_for_result()` | 执行器返回值；失败 / 取消 / 超时抛异常 |
| 全部任务、与输入顺序对齐 | `wait_all()` | 结果视图列表，缺失位置为 `None` |
| 第一个进入终态的任务 | `wait_any()` | 单个结果视图，或 `None` |
| 完成顺序逐条处理（异步） | `iter_results_async()` | 异步生成器，逐条产出结果视图 |
| 完成顺序逐条处理（同步） | `as_completed()` | 同步迭代器，逐条产出结果视图 |

结果视图字段与 `wait_all()` 一致（状态、结果、错误与耗时等），失败与取消同样视为终态并正常返回视图，不抛异常。

## wait_all（1.7，1.12 优化唤醒路径）

```python
views = pool.wait_all(task_ids, timeout=30)
for task_id, view in zip(task_ids, views):
    print(task_id, view["status"])
```

- 返回与输入顺序一致的列表；不存在的任务为 `None`，重复 ID 在各自位置重复输出。
- 单项失败不取消其他任务；超过共享截止时间抛 `WaitAllTimeoutError`，携带部分 `results` 与 `timed_out`。
- 1.12 起本地路径改为完成通知驱动：memory / sqlite 不再整批轮询存储，任务进入终态时即时唤醒；Redis 保留 0.05s 跨进程回查兜底。返回结构与超时语义不变。
- `TaskScheduler` 同样转发 `wait_all()` / `wait_all_async()`。

## wait_any（1.12）

```python
first = pool.wait_any(task_ids, timeout=30)
if first is not None:
    print(first["task_id"], first["status"])
```

- 返回第一个进入终态任务的结果视图；调用时已有多个终态任务按输入顺序取第一个，并发完成按先观察到者返回。
- 失败 / 取消同样返回视图，不抛异常；不存在的 ID 忽略；空输入或全部不存在立即返回 `None`；重复 ID 去重后等待。
- 到共享截止仍无终态任务时抛 `WaitAnyTimeoutError`（`WAIT_ANY_TIMEOUT`），携带 `timed_out`（仍未结束且存在的唯一 task_id，输入顺序）与 `timeout`，**不取消任何任务**。
- 异步使用 `wait_any_async()`；`TaskScheduler` 同步转发。

## 流式结果回收（1.13）

```python
# 异步宿主：在 FastAPI 端点或 handler 内使用
async for view in pool.iter_results_async(task_ids, timeout=60):
    handle(view)

# 同步宿主：在外部线程使用
with pool.as_completed(task_ids, timeout=60) as stream:
    for view in stream:
        if view["status"] != "success":
            handle_failure(view)
        else:
            handle_success(view)
```

- 输入去重保序；缺失 ID 忽略；空输入或全部缺失直接结束。
- 调用时已终态的任务先按输入顺序产出，其余按完成顺序产出；每个唯一 `task_id` 恰好产出一次。
- 失败 / 取消同样产出视图；`timeout` 为整次迭代共享截止时间，到期抛 `WaitStreamTimeoutError`（`WAIT_STREAM_TIMEOUT`），携带 `completed`（已产出数量）、`timed_out` 与 `timeout`；已产出的视图不回滚、不取消任务。
- 消费者提前 `break` 时必须关闭流以释放完成监听器：同步用 `with` 或 `stream.close()`，异步在 `finally` 中 `await stream.aclose()`。
- 可用入口：`TaskPool` 同时提供两者；`TaskScheduler` 转发两者；`TaskEngine` 只提供 `iter_results_async()`。
- 同步 `as_completed()` 在 `TaskPool` 事件循环线程（任务执行体内）调用会抛 `RuntimeError`，此时改用 `iter_results_async()`。

## 超时与错误

| 异常 | 错误码 | 字段 | 触发 |
| --- | --- | --- | --- |
| `WaitAllTimeoutError` | `WAIT_ALL_TIMEOUT` | `results`、`timed_out`、`timeout` | `wait_all` 超过共享截止 |
| `WaitAnyTimeoutError` | `WAIT_ANY_TIMEOUT` | `timed_out`、`timeout` | `wait_any` 超过共享截止 |
| `WaitStreamTimeoutError` | `WAIT_STREAM_TIMEOUT` | `completed`、`timed_out`、`timeout` | 流式迭代超过共享截止 |

超时都不会取消任务；需要取消请显式调用 `cancel()`。

## 跨进程与性能

- 本地完成（memory / sqlite）走完成通知快路径，不轮询存储；Redis 共享队列保留 0.05s 跨进程回查兜底，其他实例完成的任务最迟约一个回查窗口被观察到。
- 1.13 起等待回查内部使用仓储批量读取 `get_many`（memory 直查、SQLite 分块 `IN`、Redis 分块 `MGET`，每批 500；非公开 API），降低回查往返次数；自定义仓储未实现时自动回退逐条读取。
- 2000 个已终态任务的 `wait_all` 批量回查约快 25%（见 [性能基准](../reference/benchmarks.md)）。
- 数千任务批量等待时建议按 run / batch 分组，避免单次等待集合过大；Redis 下每组仍按 0.05s 窗口回查未结束任务。

## 边界

- 等待只观察终态，不改变任务状态，也不参与重试或死锁检测。
- 结果视图不包含任务 `data`；需要原始数据时用 `get_task()`。
- 流式等待不做跨进程推送（无 Redis pub/sub）；Redis 跨进程仍是 0.05s 回查。
- 任务完成后按 `ttl` 清理终态记录；长时间运行的批处理应及时消费结果并清理。

## 注意事项与建议

- 只需要全量结果且关心输入顺序时用 `wait_all()`；需要“每完成一条即处理”再用流式 API，不要用 `wait_all()` 循环替代流式。
- `wait_any()` 返回首个终态任务（含失败 / 取消），判断业务成功仍需检查 `view["status"]`；空输入或全部缺失返回 `None`。
- 同步 `as_completed()` 不可在 `TaskPool` 事件循环线程（handler 内）调用，否则抛 `RuntimeError`；事件循环内改用 `iter_results_async()`。
- 提前退出流式迭代时必须关闭流（同步 `with` / `close()`，异步 `await stream.aclose()`），否则完成监听器会滞留到任务结束。
- 三个等待 API 超时都不取消任务；需要止损时在捕获超时后自行调用 `cancel()`。
- Redis 跨进程等待存在约 0.05s 回查窗口，20ms 级反馈场景不要把跨进程等待作为主路径；数千任务批量等待建议分组。
