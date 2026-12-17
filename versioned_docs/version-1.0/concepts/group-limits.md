---
title: "分组限流与周期去重"
description: "v1.5 任务分组、并发与速率准入、strict_groups，以及周期任务 slot 去重对 task_id 的影响。"
slug: /group-limits
sidebar_label: "分组限流与周期去重"
sidebar_position: 9
---

1.5 为任务增加业务分组与准入控制：同一分组可以限制同时执行数与单位时间启动次数；周期任务用确定性 task_id 完成单节点 slot 去重，重启或重复触发不会产生第二条任务。

## 使用场景

- 保护下游服务：限制同组并发（如 `"llm"`）避免打爆外部系统。
- 控制启动速率：用 `rate` 约束邮件、爬虫等按单位时间的启动次数。
- 按用户 / 租户隔离配额：通过 `rate_limit_key` 别名（即 `group`）。
- 周期任务单节点去重：用确定性 slot `task_id` 避免重启或重复触发产生第二条任务。

## 任务分组

`group` 是任务的一等字段，提交时可选填写，例如 `"llm"`、`"email"`、`"crawl:example.com"`。未填写表示不参与任何限流，行为与旧版本一致。

```python
from neotask import GroupLimit, TaskPoolConfig

config = TaskPoolConfig(
    group_limits={
        "llm": GroupLimit(max_concurrency=3, rate=60, per_seconds=60),
        "email": GroupLimit(max_concurrency=8),
    },
    group_limit_default=None,       # 未登记分组的默认上限；None = 不限流
    strict_groups=False,            # True 时提交未登记分组直接报错
    rate_limit_defer_interval=0.05, # 未准入时的重新入队延迟（秒）
)
pool.submit(data, group="llm")
pool.submit_many([data1, data2], group="llm")
```

`TaskScheduler` 的 `submit_delayed`、`submit_interval`、`submit_cron` 同样接受 `group`，每次计划执行重新准入。

## GroupLimit

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `max_concurrency` | `None` | 同组同时执行中的任务上限；挂起与终态都会释放名额 |
| `rate` | `None` | 单位时间内的启动次数上限（令牌桶） |
| `per_seconds` | `1.0` | 速率窗口长度（秒） |
| `burst` | 等于 `rate` | 突发容量 |

- 两个维度可单独或同时配置；同时配置时必须同时满足才准入。
- 两个维度都为 `None` 等价于不限流，该分组不参与门控。
- `rate` 统计的是“启动次数”，与执行时长无关；`max_concurrency` 覆盖“正在执行”的时段。

## 准入语义

- 执行前做**非阻塞**准入：取不到名额的任务带 `rate_limit_defer_interval` 的短延迟重新入队，不在 Worker 上阻塞等待。
- 限流等待不计入 `task_timeout`，也不消耗重试预算；`retry_count` 保持不变。
- 挂起（`wait_for_signal`）释放并发名额，唤醒后重新准入。
- 动态分组状态按 LRU 限制为 1024 个空闲分组，避免高基数分组名导致内存无界增长；活跃分组不会被淘汰。
- 所有节点对等，分组并发是**单节点**口径；多节点共享 Redis 时组上限不会跨节点汇总。

## 分组校验

| 配置 | 行为 |
| --- | --- |
| `group_limit_default` 已设置 | 未登记分组使用默认上限 |
| 未设置且 `strict_groups=False` | 按不限流执行，每个未知分组只告警一次 |
| 未设置且 `strict_groups=True` | 提交时抛 `UnknownGroupError`（继承 `ValueError`），任务不会创建 |

## `rate_limit_key` 别名（1.10）

```python
pool.submit(data, rate_limit_key="user:42")
```

- `rate_limit_key` 是 `group` 的 API 别名，内部仍落为 `group`；
- 同时传不同 `group` 与 `rate_limit_key` 会抛 `InvalidTaskFieldError`；
- 不新增任务字段，查询与持久化语义不变；
- 仍是**进程内**限流，不是 Redis 全局配额。

## 周期任务 slot 去重

周期任务每次计划执行对应一个 slot，由“周期任务 ID + 计划时刻”唯一确定。1.5 把 slot 编码进执行任务的 task_id：

```text
PRD_{periodic_task_id}_{slot}
```

- 同一 slot 的重复触发或调度器重启，再次提交只会命中存储唯一键，不产生第二条任务。
- 去重依赖三后端已有的原子唯一写入，不新增 Redis 键族，也不需要领导者选举。
- 只保证“同一 slot 单节点最多提交一次”，不保证恰好执行一次；Worker 故障、重试与回收仍按至少一次语义处理。
- 不保证周期任务不重叠执行：上一 slot 未完成时，下一 slot 仍会入队。
- 跨实例 slot 认领尚未实现；多实例同时调度同一周期定义仍可能重复提交，需要业务侧只保留一个调度者。

:::warning

**不要解析周期执行任务的 task_id**：1.5 起 ID 改为确定性格式，仅用于去重。依赖旧格式 `PRD_{timestamp}_{random}` 的脚本需要调整，应通过 `parent_task_id` 或业务字段关联。

:::

## 相关配置

`GroupLimit`、`group_limits`、`group_limit_default`、`strict_groups`、`rate_limit_defer_interval` 在 `TaskPoolConfig` 与 `SchedulerConfig` 上都可用，`TaskScheduler` 会把它们透传给内部 `TaskPool`。完整字段见 [配置参考](../start/configuration.md)。

## 注意事项与建议

- 分组限流是单节点口径，多节点共享 Redis 时 `max_concurrency` 与 `rate` 不会跨节点汇总，需要全局配额时在业务侧用 Redis 计数或分布式锁控制。
- 准入是非阻塞的：未获准入的任务带 `rate_limit_defer_interval` 短延迟重新入队，限流等待不计入 `task_timeout`，也不消耗重试预算。
- `strict_groups=True` 时提交未登记分组直接抛 `UnknownGroupError` 且不创建任务；未设置 `group_limit_default` 且非 strict 时按不限流执行，每个未知分组只告警一次。
- `rate_limit_key` 只是 `group` 的 API 别名，同时传不同值会抛 `InvalidTaskFieldError`；它仍是进程内限流，不是 Redis 全局配额。
- 不要解析周期执行任务的 `task_id`：1.5 起为确定性格式 `PRD_{periodic_task_id}_{slot}`，仅用于去重，应通过 `parent_task_id` 或业务字段关联。
- slot 去重只保证同一 slot 单节点最多提交一次，不保证恰好执行一次，也不保证周期任务不重叠执行；跨实例 slot 认领尚未实现。
