---
title: "延时与周期任务"
description: "延时、指定时间、固定间隔与 Cron 任务的提交、管理和错过策略。"
slug: /delayed-tasks
sidebar_label: "延时与周期任务"
sidebar_position: 6
---

延时任务是“在某个时间点执行一次”，周期任务是“按间隔或 Cron 重复执行”。两者都由 `TaskScheduler` 提供，底层复用 `TaskPool` 的执行与存储。

## 使用场景

- 预约提醒或一次性定时触发：用 `submit_delayed` / `submit_at` 在指定时刻执行一次。
- 心跳、轮询等固定节奏任务：用 `submit_interval` 按固定间隔重复。
- 日报、定时报表等按日历触发的任务：用 `submit_cron` 与 Cron 表达式。
- 需要错过补偿时，通过 `missed_policy` 选择跳过或补跑策略。

## 延时一次

```python
from datetime import datetime, timedelta
from neotask import TaskScheduler

scheduler = TaskScheduler(executor=send_reminder)

# 相对延迟
task_id = scheduler.submit_delayed({"user_id": 42}, delay_seconds=300)

# 指定时间
run_at = datetime.now() + timedelta(hours=2)
task_id = scheduler.submit_at({"user_id": 42}, execute_at=run_at)
```

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `delay_seconds` | 必填 | 延迟秒数；小于等于 0 时立即入队 |
| `task_id` | 自动生成 | 自定义 ID 需保证唯一 |
| `priority` | `NORMAL` | 到期后按该优先级入队 |
| `ttl` | `3600` | 任务级超时 / 回收阈值 |

## 时间轮

`SchedulerConfig(enable_time_wheel=True)` 后，延时任务会先写入存储（状态 `pending`），再加入时间轮。到期时只把任务推入队列，因此等待期间仍可通过任务 ID 查询和取消。

```python
from neotask import TaskScheduler, SchedulerConfig

config = SchedulerConfig.high_performance()  # 360 槽 × 1 秒
scheduler = TaskScheduler(executor=handle, config=config)
scheduler.start()
```

- 默认量程为 `slots × tick × max_rounds`，即 60 × 1 秒 × 100 轮 ≈ 100 分钟。
- 超过量程的延迟会退回普通延时队列，不会丢失。
- 时间轮本身不持久化，进程重启后未到期的任务不会自动入队。

## 固定间隔

```python
periodic_id = scheduler.submit_interval(
    {"job": "heartbeat"},
    interval_seconds=30,
    run_immediately=True,
    max_runs=None,
    name="service-heartbeat",
    missed_policy="skip",
)
```

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `interval_seconds` | 必填 | 两次执行的间隔 |
| `run_immediately` | `True` | 是否立即执行第一次 |
| `max_runs` | `None` | 最大执行次数；`None` 表示不限 |
| `missed_policy` | `"skip"` | 错过执行的补偿策略 |

## Cron

```python
report_id = scheduler.submit_cron(
    {"job": "daily-report"},
    "0 9 * * *",          # 每天 09:00
    name="daily-report",
    max_runs=None,
    missed_policy="run_once",
)
```

Cron 表达式由 `croniter` 解析，支持标准五段格式。首次执行时间为下一个匹配时刻，不会立即执行。

| `missed_policy` | 行为 |
| --- | --- |
| `skip` | 跳过所有错过的槽位，从当前时间继续（默认） |
| `ignore` | 忽略错过的槽位，与 `skip` 类似 |
| `run_once` | 错过后只补跑一次 |
| `catch_up` | 补跑错过的槽位，单轮最多 5 次 |

## 管理周期任务

| 方法 | 说明 |
| --- | --- |
| `get_periodic_tasks()` | 列出全部周期任务 |
| `get_periodic_task(task_id)` | 查询单个周期任务 |
| `pause_periodic(task_id)` | 暂停，保留定义 |
| `resume_periodic(task_id)` | 恢复并重新计算下次执行时间 |
| `cancel_periodic(task_id)` | 删除周期任务 |

`cancel(task_id)` 会先尝试按周期任务取消，找不到时再按普通任务取消。

## 持久化

| 存储 | 周期任务跨重启 | 延时任务跨重启 |
| --- | --- | --- |
| memory | 否，注册时输出一次告警 | 否 |
| SQLite | 是，需 `enable_persistence=True` | 否，未到期任务不会自动入队 |
| Redis | 是，需 `enable_persistence=True` | 否，未到期任务不会自动入队 |

:::warning

**重启边界**：任务记录会保留，但延时堆与时间轮都在进程内存中。重启后，处于等待期的延时任务会停留在 `pending`，不会自动执行；需要业务侧在启动时扫描并重新提交，或改用周期任务表达重复调度。

:::

## 关闭

```python
scheduler.shutdown(graceful=True, timeout=30)
```

优雅关闭会先停止接收新任务，等待队列清空，再停止周期管理器与时间轮。

1.0.8 新增 `drain_delayed_on_shutdown`（默认 `False`）。开启后，关闭时会把尚未到期的延时任务立即转入优先队列并等待执行，适合“宁可提前，也不要丢失”的任务；代价是这些任务不再按原定时间运行。

## 注意事项与建议

- 延时堆与时间轮都在进程内存中、不随存储持久化；重启后等待中的延时任务停留在 `pending`，需要业务侧启动时扫描重提或改用周期任务表达重复调度。
- 超过时间轮量程（`slots × tick × max_rounds`）的延迟会退回普通延时队列，不会丢失；需要精确到秒的调度可对照量程调整槽位数或 tick。
- Cron 首次执行时间是下一个匹配时刻，不会立即执行；`catch_up` 单轮最多补跑 5 次，按业务对漏跑敏感度选择 `missed_policy`。
- 多节点部署时每个调度器实例都会按自己的时钟触发相同周期任务，周期任务应只在一个实例注册，或保证幂等并加分布式互斥。
- 周期任务跨重启需 `enable_persistence=True`；`cancel(task_id)` 会先尝试按周期任务取消，找不到时再按普通任务取消。
- 开启 `drain_delayed_on_shutdown` 会提前执行尚未到期的任务，只适用于能接受提前运行的场景。
