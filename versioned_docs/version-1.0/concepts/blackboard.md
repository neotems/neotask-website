---
title: "共享上下文 Blackboard"
description: "1.14 Blackboard 共享上下文：Memory / SQLite / Redis 三后端、scope 命名空间、TTL 与 max_entries LRU 淘汰。"
slug: /blackboard
sidebar_label: "共享上下文 Blackboard"
sidebar_position: 14
---

Blackboard 是 NeoTask 提供给任务之间的键值共享上下文：提交方、不同 Worker 里的任务以及外部进程都可以读写同一份状态，例如会话草稿、批次游标、临时凭证或功能开关。1.1 只提供 memory 进程内实现；1.14 起统一为 `BlackboardStore` 端口，支持 Memory / SQLite / Redis 三种后端、命名空间、TTL 与容量上限。

## 使用场景

- 同一会话（`session_id`）下的多个任务共享草稿、中间结论或上下文变量。
- 批处理任务共享游标、开关或限流参数，避免把状态塞进每个任务的 `data`。
- 单机 SQLite 部署需要共享上下文跨重启保留；多节点 Redis 部署需要所有节点看到同一份共享状态。
- 需要自带存储实现时，通过 `blackboard_store=` 注入自定义 `BlackboardStore`。

## 快速示例

```python
from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig.sqlite("tasks.db")
config.blackboard_max_entries = 10_000
pool = TaskPool(handler, config)
pool.start()

# 同步 API（外部线程）
pool.context_set("draft", {"step": 1}, ttl=300, scope="session:chat-7")
draft = pool.context_get("draft", scope="session:chat-7")
removed = pool.context_delete("draft", scope="session:chat-7")

# 任务执行体内使用异步 API（外部后端的同步 API 不能在池事件循环线程内调用）
async def handler(data):
    await pool.context_set_async("cursor", data["cursor"], scope="task:batch-1")
    return await pool.context_get_async("cursor", scope="task:batch-1")
```

## 后端与依赖

| 后端 | 创建方式 | 依赖 | 跨进程 / 重启 | 值类型 |
| --- | --- | --- | --- | --- |
| Memory | `TaskPoolConfig.memory()` 自动创建 `MemoryBlackboardStore` | 无 | 进程内，退出即丢失 | 任意可深拷贝对象 |
| SQLite | `TaskPoolConfig.sqlite(path)` 自动创建 `SQLiteBlackboardStore` | `aiosqlite`（基础依赖） | 跨重启；共享同一数据库文件的其他进程可见 | JSON 可序列化值 |
| Redis | `TaskPoolConfig.redis(url)` 自动创建 `RedisBlackboardStore` | `neotask[memory-redis]`（`redis`） | 跨进程、跨节点共享 | JSON 可序列化值 |

- `TaskScheduler` 同样按存储类型自动创建后端，并转发 `context_*` / `context_*_async`。
- 安装别名：Redis 后端使用 `pip install "neotask[memory-redis]"`；SQLite 后端随基础包提供，也可使用 `neotask[memory-sqlite]` 显式声明。
- 外部后端只接受 JSON 可序列化的值（`dict` / `list` / `str` / 数字 / `bool` / `None`）；不可序列化会在写入时抛错，不会部分写入。

## API {#api}

| 方法 | 说明 |
| --- | --- |
| `context_set(key, value, ttl=None, *, scope=None)` | 写入或覆盖；`ttl` 为秒，`None` 表示不过期；同步返回 `None` |
| `context_get(key, *, scope=None)` | 读取；不存在或已过期返回 `None` |
| `context_delete(key, *, scope=None)` | 删除；命中返回 `True`，不存在返回 `False` |
| `context_set_async` / `context_get_async` / `context_delete_async` | 与同步版本参数一致；在任务执行体内始终使用异步版本 |
| `pool._context_store`（内部） | 自动创建的 `BlackboardStore` 实例；通常通过 `context_*` 或注入构造器使用 |

- `TaskPool(..., blackboard_store=...)` 与 `TaskScheduler(..., blackboard_store=...)` 可注入自定义 `BlackboardStore`；注入后 `blackboard_max_entries` 不再参与容量配置，由自定义实现自行负责。
- 底层端口为 `BlackboardStore`（`neotask.BlackboardStore`）：异步 `set` / `get` / `delete` / `count` / `ensure_ready` / `close`；Memory 实现额外提供 `set_sync` / `get_sync` / `delete_sync` / `count_sync`。

## scope 命名空间

`scope` 是可选的命名空间，`None` 表示默认全局命名空间；同一 `key` 在不同 scope 下互不覆盖。

```python
pool.context_set("draft", "global")
pool.context_set("draft", "task-value", scope="task:TSK123")
pool.context_set("draft", "group-value", scope="group:etl")
pool.context_set("draft", "session-value", scope="session:chat-7")

pool.context_get("draft")                    # "global"
pool.context_get("draft", scope="task:TSK123")  # "task-value"
```

建议约定：

- 任务内私有状态：`scope=f"task:{task_id}"`
- 同组共享：`scope=f"group:{group}"`
- 同会话共享：`scope=f"session:{session_id}"`（与 [Session 维度](./session.md) 配合）

`key` 必须是非空字符串；`scope` 必须是 `None` 或非空字符串，否则抛 `ValueError`。NeoTask 不解析 scope 前缀语义，只按不透明字符串隔离。

## TTL 与容量上限 {#ttl-capacity}

| 行为 | 说明 |
| --- | --- |
| `ttl` | 秒；`None` 表示不过期。Memory / SQLite 采用惰性过期（读取时判定、写入时清理过期项）；Redis 通过 Lua 原子维护过期与淘汰 |
| 覆盖写 | 覆盖同一 `(scope, key)` 时以最新写入为准，旧 TTL 被新写入替换；覆盖已有键不触发淘汰 |
| `blackboard_max_entries` | 全局条目上限（跨全部 scope 共享），默认 `None` 不限制；必须是正整数或 `None`，非法值在配置或 store 构造时抛 `ValueError` |
| 淘汰策略 | 达到上限写入新键时，按最近访问时间淘汰最久未使用的条目（LRU）；读取会刷新最近访问时间 |
| 并发写 | 并发写同一键以最后一次写入为准；不提供跨键事务或原子计数，需要原子状态机请使用数据库或 Redis 业务脚本 |

```python
config = TaskPoolConfig.sqlite("/var/lib/neotask.db")
config.blackboard_max_entries = 5_000   # 超过后的新写入按 LRU 淘汰
```

容量建议：单实例可从 `1000~10000` 起步，按平均条目大小评估；Redis 后端的上限为跨进程共享。短期中间状态优先设置 `ttl`，长期状态应落到业务数据库。

## 同步与异步调用边界

- **Memory 后端**：`supports_sync = True`，在 handler 内可直接调用同步 `context_set` / `context_get`；也支持 `pool.context_*_async`。
- **SQLite / Redis 后端**：同步 `context_*` 依赖任务池内部事件循环；在任务执行体（池事件循环线程）内调用会抛 `RuntimeError`，请改用 `context_*_async`。
- 任务池尚未启动或正在关闭时，外部后端同步 API 会按正常启动/关闭语义处理；无法启动时抛 `RuntimeError`。
- 进程执行器没有任务上下文，使用 `pool.context_*`（父进程）或 `_async` 版本。

## 失败与错误语义

| 场景 | 行为 |
| --- | --- |
| 空 `key` / 非字符串 `key` | `ValueError` |
| 空 `scope` 或非字符串 / 非 `None` | `ValueError` |
| `blackboard_max_entries` 非正整数或 `bool` | 配置构造或 store 构造抛 `ValueError` |
| 外部后端写入不可 JSON 序列化值 | 写入失败并抛异常，原值保持不变 |
| 读取不存在的键 / 已过期键 | 返回 `None`，不抛异常 |
| 删除不存在的键 / 已过期键 | 返回 `False` |
| 存储连接不可用 | SQLite / Redis 底层异常原样抛出；外部后端同步调用会抛 `RuntimeError` 或仓储异常 |

## 边界与注意事项

- Blackboard 是键值空间，不是事务或队列；不提供跨键原子操作、CAS 或历史版本。
- `blackboard_max_entries` 只限制条目数量，不限制单值体积；大对象请存对象存储并把引用放进 Blackboard。
- Memory 后端不跨进程、不持久化，适合开发与单进程任务；需要重启保留或多进程共享时改用 SQLite / Redis。
- SQLite Blackboard 与任务/checkpoint 共用数据库文件，受 SQLite 单写入者边界约束；高并发写场景考虑 Redis 或开启 [SQLite 组提交](../reliability/sqlite-group-commit.md)。
- 进程退出后 Memory / EventBus 状态丢失；Redis 键空间与 SQLite 表结构属于内部实现，不要直接读写底层键或表。

:::note

**相关页面：**[Session 维度](./session.md) · [持久化存储](./persistence.md) · [配置参考](../start/configuration.md) · [API 参考](../reference/api-reference.md)

:::

## 注意事项与建议

- 约定 scope 命名：`task:<id>` / `group:<name>` / `session:<id>`，避免不同业务共用同一个键名。
- 在任务执行体内统一使用 `context_*_async`，避免外部后端的同步 API 在事件循环线程内报错。
- 给短期数据设置 `ttl`，给全局缓存设置 `blackboard_max_entries`，防止长期运行内存或 Redis 键无限增长。
- 并发“读-改-写”会互相覆盖；需要原子计数、锁或状态机时使用数据库事务、Redis 脚本或 NeoTask 任务依赖。
- 注入自定义 `BlackboardStore` 时自行管理序列化、TTL 与容量上限，并确保 `ensure_ready()` 幂等。
