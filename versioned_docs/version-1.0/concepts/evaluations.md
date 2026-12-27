---
title: "评估上报 Evals"
description: "1.14 Evals 写读链路：report_evaluation 写入最新评估、task.evaluation_reported 事件、get_evaluation_summary 聚合与展示。"
slug: /evaluations
sidebar_label: "评估上报 Evals"
sidebar_position: 16
---

1.14 增加评估（Evals）写读链路：外部评估器或执行器通过 `report_evaluation` 给任务写入最新评估 `{score, labels, evaluator}`，通过 `get_evaluation_summary` 按任务或会话聚合。NeoTask **不解释分数含义**，也不会因为评估结果改变任务状态、重试、死信或预算判定。

## 使用场景

- 执行器/评审模型对任务输出打分后，把结果挂到任务记录上，供结果视图、`explain_task()` 与本地质量报表消费。
- 同一任务多次复评：以最新一次评估为准，不需要保留历史评分。
- 按任务、`session_id` 或任务列表统计平均分、最低/最高分、标签分布与评估器分布。

## 快速示例

```python
from neotask import TaskPool, TaskPoolConfig

with TaskPool(handler, TaskPoolConfig.memory()) as pool:
    task_id = pool.submit({"prompt": "写一段产品介绍"}, session_id="chat-7")
    pool.wait_for_result(task_id)

    # 终态任务也可以上报评估
    pool.report_evaluation(
        task_id,
        score=0.86,
        labels=["pass", "needs_review"],
        evaluator="rubric-v2",
    )

    task = pool.get_task(task_id)
    print(task["evaluation"])
    # {'score': 0.86, 'labels': ['pass', 'needs_review'], 'evaluator': 'rubric-v2'}

    view = pool.get_result(task_id)
    print(view["evaluation"])
    print(pool.explain_task(task_id)["evaluation"])

    summary = pool.get_evaluation_summary(session_id="chat-7")
    # {task_count, evaluated_count, average_score, min_score, max_score,
    #  label_counts, evaluator_counts}
    summary = pool.get_evaluation_summary([task_id])
```

执行体内调用请使用异步版本：

```python
async def handler(data):
    score = await judge_output(data)
    await current_pool.report_evaluation_async(
        current_task().task_id, score=score, labels=["auto"], evaluator="judge-1"
    )
    return {"score": score}
```

## API 与字段

| 方法 | 说明 |
| --- | --- |
| `report_evaluation(task_id, score, labels=None, evaluator="")` | 写入最新评估，成功返回 `True`；任务不存在返回 `False`；提供 `_async` 版本；`TaskScheduler` 透传 |
| `get_evaluation_summary(task_ids=None, *, session_id=None)` | 聚合评估结果；`task_ids=None` 聚合全部任务；提供 `_async` 版本；`TaskScheduler` 透传 |
| `get_task(task_id)["evaluation"]` / 结果视图 `evaluation` | 当前评估 `{score, labels, evaluator}`；从未上报时为 `None` |
| `explain_task(task_id)["evaluation"]` | 仅在存在评估时出现的可选段，`schema_version` 保持 1 |
| 事件 `task.evaluation_reported` | 成功写入后发布；`data` 为 `{score, labels, evaluator}` |

### 评估对象校验

| 字段 | 校验与归一化 |
| --- | --- |
| `score` | 必须是有限数字（`int` / `float`，拒绝 `bool`、`NaN`、`Inf` 与非数字）；保存为浮点值；**不解释范围、不裁剪** |
| `labels` | 字符串序列（`None` 等价空列表；拒绝字符串本身作为序列）；每个标签去首尾空白，空白标签被丢弃，按首次出现顺序去重；最多 16 个，单个最长 64 字符 |
| `evaluator` | 字符串或 `None`（归一化为 `""`）；去首尾空白；最长 128 字符 |

`labels` 与 `evaluator` 的校验失败、非法 `score`、非法路径都由 `InvalidTaskFieldError` 拒绝。校验在读任务、写入与发布事件之前完成，**失败不会修改任务，也不会发布事件**。

### 汇总结构

`get_evaluation_summary` 返回稳定字典：

| 字段 | 说明 |
| --- | --- |
| `task_count` | 范围内的任务总数（全部任务、指定 `task_ids` 或 `session_id` 过滤后） |
| `evaluated_count` | 其中存在评估记录的任务数 |
| `average_score` / `min_score` / `max_score` | 对已评估任务计算；没有任何评估时为 `None` |
| `label_counts` | 各标签出现次数（按已评估任务的当前评估累计） |
| `evaluator_counts` | 非空 `evaluator` 出现次数；空串不计入 |

`task_ids` 中不存在的任务被忽略；`session_id` 与 `task_ids` 同时给出取交集；`session_id=None` 不按会话过滤。

## 写入语义

- **最新覆盖**：同一任务多次调用 `report_evaluation` 时，以最后一次成功写入为准；没有历史评分列表。
- **终态可写**：任务处于 `pending` / `running` / `waiting` / `success` / `failed` / `cancelled` 时都接受评估上报。
- **无调度副作用**：评估不参与调度、重试、死信、预算判定或失败分类；不会因为低分自动重试或取消任务。
- **持久化**：Memory / SQLite / Redis 三后端均保存 `evaluation`；Redis 任务 JSON 与 SQLite `evaluation TEXT` 列为 JSON；SQLite 老库启动自动补列，旧任务读取为 `None`。
- **事件**：写入成功后发布 `EventBus` 事件 `task.evaluation_reported`；启用持久化事件（`event_store`）时是否写入事件存储按当前持久化事件集合规则执行（`evaluation_reported` 默认仅走 EventBus，不进入持久化事件集合）。

## 失败与错误语义

| 场景 | 行为 |
| --- | --- |
| 任务不存在 | 返回 `False`，不发布事件 |
| `score` 为 `bool` / `NaN` / `Inf` / 字符串 | 抛 `InvalidTaskFieldError`，任务不变 |
| `labels` 为字符串、含非字符串元素、单个超 64 字符或去重后超过 16 个 | 抛 `InvalidTaskFieldError` |
| `evaluator` 非字符串或超过 128 字符 | 抛 `InvalidTaskFieldError` |
| 存储写入失败 | 异常向上抛出，任务不留下半写入评估，不发布事件 |
| 任务从未上报评估 | `evaluation` 为 `None`；汇总中 `evaluated_count=0`，分数/标签/评估器统计为空或 `None` |

## 边界与注意事项

- `score` 的量纲与方向由业务自己定义（0–1、1–5、负分惩罚均可）；NeoTask 只保存有限数字并做算术汇总。
- `labels` 是自由文本，不提供标签白名单、互斥或层级；不同评估器写入的标签会混合统计。
- 评估是“当前值”而非历史账本；需要保留历次评分或审计轨迹时，请在事件消费方或业务表中持久化。
- 评估不替代任务 `result`；不要把评估结果当作执行结果使用。
- `explain_task` 只在存在评估时附加 `evaluation` 段，不改变 schema v1 的其他字段。

:::note

**相关页面：**[只读质量报表](../reliability/analytics.md) · [Session 维度](./session.md) · [任务解释 explain_task](../reference/task-explanation.md) · [API 参考](../reference/api-reference.md)

:::

## 注意事项与建议

- 评估器在独立进程中完成时使用 `pool.report_evaluation(task_id, ...)`；任务执行体内使用 `_async` 版本。
- 统一 `evaluator` 命名与 `labels` 词表，便于 `get_evaluation_summary` 与质量报表聚合。
- 需要“评估失败不中断主流程”时，在宿主侧捕获 `InvalidTaskFieldError` 并记录告警，再决定是否重试评估。
- 评估写入不改写 `max_cost` / 预算或任务终态；如果业务需要低分触发重跑，请通过宿主侧流程或 [验证/反思配方](../start/verify-reflect-recipe.md) 显式实现。
