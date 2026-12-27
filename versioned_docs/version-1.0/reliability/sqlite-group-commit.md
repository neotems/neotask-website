---
title: "SQLite 组提交"
description: "1.14 可选 SQLite 组提交：合并并发事务提交次数，失败整批回滚并按序逐条重放；默认关闭。"
slug: /sqlite-group-commit
sidebar_label: "SQLite 组提交"
sidebar_position: 10
---

1.14 为 SQLite 后端增加可选的组提交（group commit，C4b）：把同一 SQLite 连接上并发的事务合并为更少的 `BEGIN/COMMIT` 提交，从而降低写路径固定开销。它**默认关闭**，显式开启后不改变任务语义、线协议或失败隔离。

## 使用场景

- SQLite 单机持久化部署，存在多个并发提交协程或较高 `worker_concurrency`，写事务占比高。
- 同时开启持久化事件（`durable_events=True`），写事务数量更多，希望复用组提交减少提交次数。
- 希望保留 SQLite 单写入者边界，但降低逐事务 `BEGIN/COMMIT` 开销。

不适用：单提交协程串行提交且并发很低，或事务体依赖不可重放的 Python 副作用。

## 开启方式

```python
from neotask import SchedulerConfig, TaskPool, TaskPoolConfig

config = TaskPoolConfig.sqlite("tasks.db")
config.sqlite_group_commit = True
config.sqlite_group_commit_max_batch = 16
config.sqlite_group_commit_window_ms = 1.0
pool = TaskPool(handler, config)
pool.start()

scheduler_config = SchedulerConfig.sqlite("tasks.db")
scheduler_config.sqlite_group_commit = True
```

也可在 `StorageConfig.sqlite(...)` 直接传参：

```python
from neotask import StorageConfig

config = StorageConfig.sqlite(
    "tasks.db",
    group_commit=True,
    group_commit_max_batch=16,
    group_commit_window_ms=1.0,
)
```

| 位置 | 字段 | 默认 | 说明 |
| --- | --- | --- | --- |
| `StorageConfig.sqlite(...)` | `group_commit` → `sqlite_group_commit` | `False` | 是否启用组提交 |
| `StorageConfig` / `TaskPoolConfig` / `SchedulerConfig` / `EngineConfig` | `sqlite_group_commit` | `False` | 总开关 |
| 同上 | `sqlite_group_commit_max_batch` | `16` | 单批最多合并事务数；必须是正整数 |
| 同上 | `sqlite_group_commit_window_ms` | `1.0` | 合并窗口（毫秒）；非负有限数，`0` 表示不等待窗口 |

非法值在配置构造或连接配置时抛 `ValueError`。`StorageConfig.sqlite` 的参数名是 `group_commit` / `group_commit_max_batch` / `group_commit_window_ms`，对应配置对象字段带 `sqlite_` 前缀。

## 执行语义

1. 每个 `run_transaction` 调用进入共享连接所在专用事件循环的组提交队列，等待所属批次结果。
2. 队列达到 `max_batch` 或合并窗口到期时切出一个批次；协调任务持有写串行锁执行一次 `BEGIN IMMEDIATE`，顺序执行批内事务体，最后统一 `COMMIT`。
3. 成功路径不额外执行逐条 `SAVEPOINT`，避免额外 SQLite 命令抵消合并收益。
4. 批内任一条事务体抛错时，整批回滚，再按原顺序逐条重放（每条独立 `BEGIN IMMEDIATE / COMMIT`）：成功项各自提交，失败项各自回滚并返回原异常。
5. 批内顺序执行，后一条事务可以看到前一条的写入；失败项回滚后不会被后续事务或后续批次看到。
6. 每个调用在所属批次 `COMMIT` 成功后才返回；批内 `BEGIN/COMMIT` 失败时全部调用收到异常，外层事务回滚。
7. 组提交批次与直接写、其他事务原语共用写串行锁，普通单条写在批次执行期间不会插入。

## 适用范围

- **覆盖**：`LoopBoundSQLiteConnection.run_transaction` 路径，包括任务创建/入队、状态 CAS、终态写入、事件追加、checkpoint、Blackboard 等事务写入；同进程内同数据库路径的 SQLite 仓储共享连接，因此复用同一组提交协调器。
- **不覆盖**：单语句直接 `execute`（自动提交）、`executemany_transaction` / `statements_transaction` 保持原有行为；Memory / Redis 后端不受影响。
- 组配置按连接/数据库路径生效；同进程内同路径的其他 SQLite 仓储会沿用该配置。

## 可重放性要求与失败隔离

- 事务体在批内失败重放时可能执行 **两次以上**，因此事务体应只做可重放的数据库操作，不要在其中修改外部状态（文件、网络请求、计数器）或依赖不可回滚的 Python 副作用。
- 成功路径下事务体通常执行一次；发生批内错误时，整批先回滚再逐条重放，最终每个成功项只提交一次、失败项回滚。
- 失败隔离等价于逐事务提交：失败项不影响同批其他事务的提交，也不会被后续事务看到。

## 性能参考

仓库基准（Windows 10 / Python 3.13.15 / SQLite 3.50.4，WAL + `synchronous=NORMAL`；300 任务、16 workers、8 个并发提交协程、3 轮交错 A/B 中位数，noop handler）：

| 指标 | 默认（关闭） | 组提交（开启） | 变化 |
| --- | ---: | ---: | ---: |
| 吞吐（任务/秒） | 215.70 | 304.16 | **+41.01%** |
| p95 完成延迟（ms） | 232.47 | 151.68 | **−80.79 ms** |
| 平均每批事务数 | — | 13.37 | — |
| 成功率 | 100% | 100% | — |

持久化事件开启时（150 任务 / 16 workers / 8 提交协程单轮对比）：吞吐 119.5 → 151.3 任务/秒（+26.6%）。数字来自单机开发环境，仅作趋势参考；请在自己的目标环境复测。

复现命令：

```bash
PYTHONPATH=src python scripts/benchmark_sqlite_group_commit.py \
  --tasks 300 --concurrency 16 --submit-concurrency 8 --rounds 3
```

完整报告见仓库 `docs/neotask-v1.14-sqlite-group-commit.md` 与 `benchmarks/sqlite_group_commit_ab.json`。

## 边界与注意事项

- 组提交只减少提交次数，不改变 SQLite 单写入者边界与跨进程锁竞争；多进程部署仍应保持合理的 `sqlite_busy_timeout`。
- 写入窗口为 `window_ms=1.0` 表示最多等待约 1ms 以凑批；单提交协程、低并发场景可能因等待窗口抵消收益，可调小 `sqlite_group_commit_window_ms` 或设为 `0`。
- `max_batch` 过大会增加批内失败时的重放范围与单次写锁持有时间；默认 16 适合作为起点。
- 组提交不改变任务状态机、事件顺序或可见性契约；关闭后回到逐事务提交路径。
- 连接关闭时会取消协调任务并让等待中的事务失败，避免悬挂。

:::note

**相关页面：**[持久化存储](../concepts/persistence.md) · [可靠持久化事件](./event-store.md) · [配置参考](../start/configuration.md) · [性能基准](../reference/benchmarks.md)

:::

## 注意事项与建议

- 仅在 SQLite 后端且并发写明显时开启；默认关闭不影响既有行为。
- 从 `max_batch=16`、`window_ms=1.0` 起步，用真实任务压测后再调参；单提交协程串行场景优先不开启或把窗口调为 `0`。
- 自定义 `run_transaction` 事务体必须可重放，不要在事务体内依赖不可逆的外部副作用。
- 实时延迟敏感且流量稀疏时，谨慎评估 1ms 合并窗口带来的额外等待。
