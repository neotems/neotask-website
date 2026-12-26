---
title: "分布式锁"
description: "任务级互斥锁、TTL、看门狗续期与手动加锁接口。"
slug: /distributed-lock
sidebar_label: "分布式锁"
sidebar_position: 5
---

任务锁用于避免同一任务被多个节点同时执行。默认使用内存锁，只在进程内有效；跨节点互斥必须使用 Redis 锁。

## 功能简介

任务锁是 NeoTask 在“至少一次”语义之上减少重复执行的第一道防线，由每个 Worker 在执行任务前自动获取、结束时释放，也提供手动加锁接口给业务临界区使用。

| 能力 | 说明 |
| --- | --- |
| 自动任务锁 | Worker 执行前获取 `lock:task:{task_id}`，任务结束后释放；获取失败的任务保持 `pending` 并被跳过 |
| 看门狗续期 | Redis 锁每 `TTL × 0.3`（最小 0.5 秒）续期一次，避免长任务执行期间锁自然过期 |
| fencing token | 锁值为 `{owner}:{fence}`，`fence` 来自全局递增计数；终态写入按 `lock_fence` 做 CAS，拒绝旧执行者覆盖结果 |
| 租约状态 | 续期结果折算为 `HELD` / `LOST` / `LOST_UNCERTAIN` / `RELEASED`，只有 `HELD` 允许继续执行与写入终态 |
| 手动互斥 | `acquire_lock(ttl)` / `release_lock()` 与自动任务锁共用命名空间 |

它解决的是“同一时刻只有一个持有者”，不是“任务恰好执行一次”：进程暂停、网络分区、主从切换等仍可能造成重复执行或锁丢失，业务侧幂等不可省略。

## 使用场景

- 多节点共享 Redis 时防止同一任务被多个节点同时执行：Worker 自动获取并释放任务锁。
- 用 `acquire_lock()` / `release_lock()` 对报表生成等业务临界区做手动互斥。
- 排查锁续期失败、锁丢失或 `stale_fence`：通过 `get_metrics()["lock_metrics"]`、Prometheus 计数器与 `failure_reason` 观测。

## 启用

```python
from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig(
    storage_type="redis",
    redis_url="redis://10.0.0.10:6379/0",
    node_id="worker-1",
    lock_type="redis",       # 关键：显式开启跨节点锁
    lock_timeout=30,
)
pool = TaskPool(executor=handle, config=config)
```

:::warning

**默认值陷阱：**`TaskPoolConfig.redis()` 会同时启用 Redis 存储与 Redis 锁；但手工构造 `TaskPoolConfig(storage_type="redis", ...)` 时，`lock_type` 仍默认为 `"memory"`。多节点部署若不用工厂方法，必须显式设置 `lock_type="redis"`。

:::

## 工作原理

一次带锁的任务执行从获取锁到写入终态：

```mermaid
sequenceDiagram
    participant W as Worker
    participant R as Redis
    participant S as 任务存储

    W->>S: CAS 标记 running（记录 lock_fence）
    W->>R: Lua：INCR lock-fence + SET lock:task:id {owner}:{fence} NX EX 30
    alt 获取成功
        loop 每 TTL × 0.3（30 秒 TTL 时约 9 秒）
            W->>R: Lua：校验 token 后 EXPIRE 续期
            R-->>W: 续期结果（成功 / 键缺失 / owner 不匹配）
        end
        W->>W: 执行 Handler
        W->>R: Lua：校验 token 后 DEL 释放锁
        W->>S: 按 lock_fence CAS 写入 success / failed
    else 获取失败
        R-->>W: NX 失败
        W->>S: 跳过本次执行，任务保持 pending
    end
```

### 加锁与解锁

1. Worker 把任务 CAS 为 `running` 并记录 `lock_fence`。
2. 加锁 Lua 原子执行：先 `INCR neotask:lock-fence` 生成新 fence，再 `SET key {owner}:{fence} NX EX ttl`；返回值区分“拿到锁”与“锁已被占用”。
3. 释放时用 Lua 比较锁值是否等于当前 token，相等才 `DEL`，避免误删其他持有者的锁。
4. 看门狗续期同样先比较 token 再 `EXPIRE`；`owner` 是每个锁实例启动时生成的随机 UUID。

### 看门狗与租约状态

Redis 自动任务锁的 TTL 固定为 30 秒，看门狗约每 9 秒续期一次；内存锁在 Worker 路径上按“持有至 release”处理，不启动看门狗，也不按 TTL 过期。

| 续期结果 | 判定 | 处理 |
| --- | --- | --- |
| 成功 | `HELD` | 继续执行，正常续期 |
| 瞬时异常（网络抖动、超时等） | `HELD` | 在剩余 TTL 预算内按 0.5s / 1s / 2s 退避重试；预算耗尽转 `LOST_UNCERTAIN` |
| 键缺失 | `LOST` 或重取 | 确认无人持有后允许用原持有者安全重取（regrab）；重取失败转 `LOST` |
| owner 不匹配 | `LOST` | 锁已被其他执行者接管，绝不重取，立即判定租约丢失 |

### 锁丢失与 fencing

1.7.1 起，看门狗把“租约丢失”信号交给 Worker；Worker 不再执行到正常结束，而是中止当前执行并写入 `failure_reason="lock_lost"` 或 `lock_lost_uncertain`。

为什么需要 fence：锁丢失后，旧执行者可能仍在后台运行并最终尝试写回结果。每个任务在 `start_task` 时记录当前 `lock_fence`，`complete_task` / `fail_task` / `prepare_retry` 都以执行者持有的 fence 做 CAS；fence 不匹配的旧写入会被丢弃并计入 `stale_fence`，不会覆盖新执行者的记录。fence 只能拒绝旧写入，不能回滚旧执行者已经产生的副作用，所以业务仍需幂等。

## 自动加锁

Worker 在执行每个任务前自动获取锁，键为 `lock:task:{task_id}`（RedisLock 前缀 `lock:`），任务结束后释放。

| 属性 | 行为 |
| --- | --- |
| TTL | Redis 自动加锁固定 30 秒；内存锁在 worker 路径按“持有至 release”处理，不再按 TTL 过期 |
| 续期 | Redis 锁看门狗每 `TTL × 0.3`（最小 0.5 秒）续期一次；内存锁不启动看门狗 |
| 续期失败 | 区分瞬时异常、键缺失与 owner 不匹配；瞬时异常在剩余 TTL 预算内退避重试 |
| 锁丢失 | Worker 中止执行，任务以 `lock_lost` / `lock_lost_uncertain` 写入失败原因 |
| 释放 | Lua 脚本校验 owner 后删除，避免误删他人锁 |
| 获取失败 | 本次执行直接跳过，任务保持 `pending` |

锁在任务开始时获取、结束时释放，不覆盖排队阶段。因此同一个任务不会被两个 Worker 同时开始执行；但执行超时、节点失联后的重复执行仍可能发生，业务侧必须保证幂等。

## 锁丢失与 fencing（1.7.1）

1.7.1 起，Redis 锁不再把“键已过期”和“owner 不匹配”当成同一种失败：

- **键缺失**：只有确认键已过期且无人持有时，才允许安全重取（regrab）。
- **owner 不匹配**：说明锁已被其他执行者接管，绝不重取；看门狗立即判定租约丢失。
- **瞬时异常**：在剩余 TTL 预算内快速退避重试，而不是等下一个完整续期周期。

锁丢失后，Worker 不再继续执行到正常结束，而是中止当前执行并写入 `lock_lost` 或 `lock_lost_uncertain`。Redis 锁值改为 `{owner}:{fence}`，其中 `fence` 由全局 `INCR neotask:lock-fence` 生成；`Task.lock_fence` 在 `start_task` 时写入，`complete_task` / `fail_task` / `prepare_retry` 以执行者持有的 fence 做 CAS。旧执行者的终态写入会被丢弃并计入 `stale_fence`，不会覆盖新执行者的任务记录。

| 观测项 | 位置 |
| --- | --- |
| 续期失败（`transient` / `missing` / `mismatch`）、重取、锁丢失、`stale_fence` | `get_metrics()["lock_metrics"]` |
| Prometheus 计数器 | `neotask_lock_*` |
| 失败原因 | `failure_reason`：`lock_lost` / `lock_lost_uncertain` |

## 手动加锁

```python
if pool.acquire_lock("report-2026-10", ttl=60):
    try:
        generate_report()
    finally:
        pool.release_lock("report-2026-10")
```

| 方法 | 说明 |
| --- | --- |
| `acquire_lock(task_id, ttl=30)` | 获取 `task:{task_id}` 锁，返回是否成功 |
| `release_lock(task_id)` | 释放本实例持有的锁 |

手动锁与自动任务锁使用同一命名空间。不要用正在执行的任务 ID 作为手动锁键，否则会与 Worker 争锁。

## 实现细节

| 环节 | 实现 |
| --- | --- |
| 加锁 | 单条 Lua：全局 `INCR` 生成 fence，再 `SET key {owner}:{fence} NX EX ttl` |
| 解锁 | Lua：值等于当前 token 才 `DEL` |
| 续期 | Lua：值等于当前 token 才 `EXPIRE` |
| owner | 每个锁实例生成随机 UUID，保存在进程内 |
| fence 防护 | `Task.lock_fence` 随状态写入；终态与重试写入按 fence 做 CAS，旧执行者写入被丢弃 |

:::note

**非重入**：同一实例重复获取同一把锁会失败。需要重入语义时，应在业务层合并临界区，而不是重复调用 `acquire_lock()`。

:::

## 正确性边界

- 锁保证“同一时刻只有一个持有者”，不保证任务只执行一次。执行超时、进程暂停（GC、容器冻结）或网络分区都可能造成重复执行。
- 看门狗只能在本进程存活时续期；进程被杀后锁会在 TTL 内自动过期。
- fencing token 能拒绝旧执行者的终态写入，但不能回滚已经发生的副作用；业务仍需按业务键做幂等。
- Redis 主从切换可能丢失未同步的锁写入，强一致场景需要 Redis 集群/Redlock 等额外方案，当前版本未内置。
- 锁 TTL 与任务时长不匹配时，长任务可能在执行期间失去锁。Redis 自动锁固定 30 秒并持续续期，手动锁需要自行设置足够的 `ttl`。

## 注意事项与建议

- 手工构造 `TaskPoolConfig(storage_type="redis", ...)` 时 `lock_type` 默认仍为 `"memory"`；多节点部署必须显式设置 `lock_type="redis"`，或改用 `TaskPoolConfig.redis()`。
- 锁只保证同一时刻只有一个持有者，不保证任务只执行一次；执行超时、进程暂停或网络分区仍可能造成重复执行，业务必须幂等。
- 锁是非重入的：同一实例重复获取同一把锁会失败，需要重入语义时应在业务层合并临界区。
- 手动锁与自动任务锁共用命名空间，不要用正在执行的任务 ID 作为手动锁键，否则会与 Worker 争锁。
- 进程被杀后锁只会在 TTL 内自动过期，看门狗也只能在本进程存活时续期；手动锁需自行设置足够大的 `ttl`。
- fencing token 能拒绝旧执行者的终态写入，但不能回滚已经发生的副作用；Redis 主从切换可能丢失未同步的锁写入，强一致场景需要额外方案。
