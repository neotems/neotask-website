---
title: "分布式锁"
description: "任务级互斥锁、TTL、看门狗续期与手动加锁接口。"
slug: /distributed-lock
sidebar_label: "分布式锁"
sidebar_position: 5
---

任务锁用于避免同一任务被多个节点同时执行。默认使用内存锁，只在进程内有效；跨节点互斥必须使用 Redis 锁。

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
