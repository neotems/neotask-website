---
title: "分组限流与周期去重"
description: "v1.5 任务分组、并发与速率准入、strict_groups，以及周期任务 slot 去重对 task_id 的影响。"
slug: /group-limits
sidebar_label: "分组限流与周期去重"
sidebar_position: 9
---

1.5 为任务增加业务分组与准入控制：同一分组可以限制同时执行数与单位时间启动次数；周期任务用确定性 task_id 完成单节点 slot 去重，重启或重复触发不会产生第二条任务。

## 功能简介

分组限流用于在任务真正开始执行前做一次**非阻塞准入**，避免某一类任务同时打爆外部系统（典型场景是 `"llm"` 分组限制并发调用外部模型，或 `"email"` 分组限制发送速率）。它包含两个维度：

| 维度 | 控制什么 | 何时释放/补充 |
| --- | --- | --- |
| 并发 `max_concurrency` | 同组同时处于执行中的任务数 | 任务结束、失败、取消或进入 `waiting` 挂起时释放名额 |
| 速率 `rate` / `per_seconds` / `burst` | 单位时间内允许启动的次数（令牌桶） | 令牌按 `rate / per_seconds` 匀速补充，启动一次消耗 1 个，执行结束不退还 |

另外，周期任务的每次计划执行由一个确定性 slot 标识，slot 去重保证同一 slot 在单节点最多提交一次。限流与去重都是**单节点口径**，不提供 Redis 全局配额或跨实例 slot 认领。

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

## 工作原理

### 准入流程

```mermaid
flowchart TD
    A["Worker 准备执行任务"] --> B{"任务带 group / rate_limit_key？"}
    B -- 否 --> C["直接执行"]
    B -- 是 --> D["按配置查 GroupLimit（未登记走默认或按不限流）"]
    D --> E{"并发已满或令牌不足？"}
    E -- 否 --> F["扣减 1 个令牌、占用 1 个并发名额"]
    F --> G["执行 Handler"]
    G --> H["结束/失败/取消/挂起：释放并发名额"]
    E -- 是 --> I["记录一次延迟，带 rate_limit_defer_interval 短延迟重新入队"]
    I --> J["不计入 task_timeout，不消耗重试预算，retry_count 不变"]
```

- **并发判定**：当前分组执行中数量小于 `max_concurrency` 才有资格；`max_concurrency=None` 不限并发。
- **令牌桶判定**：每次准入按经过时间补充令牌，公式为 `tokens = min(burst, tokens + elapsed × rate / per_seconds)`；令牌不足 1 个则拒绝。`burst` 默认等于 `rate`，初始令牌桶为满桶。
- **两个维度同时配置**：必须同时满足才准入；只配置一个时只检查该维度；两者都为 `None` 等价于不限流。
- **非阻塞延迟**：取不到名额时不占用 Worker 等待，而是带短延迟重新入队；`retry_count` 保持不变，限流等待也不计入 `task_timeout`。因此高并发下会出现任务反复短延迟入队的现象，这是预期行为。
- **挂起释放**：任务调用 `wait_for_signal()` 进入 `waiting` 时释放并发名额，唤醒后重新走准入，不会绕过限流。
- **动态分组状态**：运行时分组状态按 LRU 上限 1024 个空闲分组淘汰；有执行中任务或有等待者的活跃分组不会被淘汰，避免高基数分组名导致内存无界增长。

### 周期任务 slot 去重原理

周期任务下次执行时间确定后，调度器把“周期任务 ID + 计划时刻（微秒精度）”编码为确定性 slot，再拼成执行任务的 task_id（`PRD_{periodic_task_id}_{slot}`）。触发时先尝试以该 task_id 写入存储：存储层的唯一键保证同一 slot 只有一个实例能成功创建任务，其余实例发现冲突后直接收编存储状态，不记失败也不重复提交。这就是“不需要领导者选举、也不需要额外 Redis 键族”的去重基础；它只保证同 slot 单节点最多提交一次，不保证恰好执行一次。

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
