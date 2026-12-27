---
title: "部署指南"
description: "本地、Docker 与生产环境部署，含存储、网络、安全与升级核对。"
slug: /deployment
sidebar_label: "部署指南"
sidebar_position: 4
---

NeoTask 是嵌入式库，不是独立服务：部署 NeoTask 意味着部署你的应用进程，并按需选择存储后端。本文给出本地、容器与生产环境的推荐形态，以及存储、网络、安全与升级要点。

## 使用场景

- 选择本地、Docker、Docker Compose 或单机多进程（`neotask worker`）等部署形态。
- 面向生产环境配置存储、网络、健康检查与安全基线。
- 规划版本升级：备份、预发验证、滚动重启与观察指标。
- 确认容器化与 `node_id`、Redis、SQLite 卷挂载等部署要求。

## 本地部署 {#local}

单机脚本或桌面工具直接使用 Memory 或 SQLite，无需额外进程：

```bash
pip install neotask

# 验证
python -c "import neotask; print(neotask.__version__)"
```

```python
from neotask import TaskPool, TaskPoolConfig

pool = TaskPool(
    executor=handle,
    config=TaskPoolConfig.sqlite("/var/lib/myapp/neotask.db"),
)
```

- 开发阶段用 `TaskPoolConfig.memory()`，重启即清空，便于复现。
- 需要跨重启保留任务时用 SQLite，并确保目录存在且运行用户可写。
- 定时任务使用 `SchedulerConfig.sqlite()`；Memory 下周期任务不会跨重启恢复。

## Docker 部署 {#docker}

NeoTask 随应用进程启动，因此镜像构建的是「你的应用 + neotask 依赖」。以下是通用 Dockerfile：

```dockerfile
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# SQLite 默认路径 /data/neotask.db，挂载持久卷
RUN mkdir -p /data && chown -R 10001:10001 /data
USER 10001

CMD ["python", "-m", "myapp.worker"]
```

`requirements.txt` 中按需声明 `neotask[redis]` 或 `neotask[monitor]`。应用代码需处理 SIGTERM：收到信号后调用 `pool.shutdown(graceful=True, timeout=30)`，让执行中的任务完成、队列状态落库。

```bash
docker build -t myapp-worker .
docker run --rm -v neotask-data:/data --env-file .env myapp-worker
```

## Docker Compose {#docker-compose}

多节点共享队列时，用 Compose 启动 Redis 与两个对等 Worker：

```yaml
services:
  redis:
    image: redis:7-alpine
    command: ["redis-server", "--appendonly", "yes", "--requirepass", "${REDIS_PASSWORD}"]
    volumes:
      - redis-data:/data
    healthcheck:
      test: ["CMD", "redis-cli", "-a", "${REDIS_PASSWORD}", "ping"]
      interval: 10s
      timeout: 3s
      retries: 5

  worker-a:
    build: .
    command: ["python", "-m", "myapp.worker"]
    environment:
      NEOTASK_REDIS_URL: "redis://:${REDIS_PASSWORD}@redis:6379/0"
      NEOTASK_CONCURRENCY: "8"
    depends_on:
      redis:
        condition: service_healthy
    stop_grace_period: 40s

  worker-b:
    build: .
    command: ["python", "-m", "myapp.worker"]
    environment:
      NEOTASK_REDIS_URL: "redis://:${REDIS_PASSWORD}@redis:6379/0"
      NEOTASK_CONCURRENCY: "8"
    depends_on:
      redis:
        condition: service_healthy
    stop_grace_period: 40s

volumes:
  redis-data: {}
```

:::tip

`worker-a` / `worker-b` 使用同一份代码、同一队列，无需主从配置。每个进程的 `node_id` 默认包含 pid，容器内也天然唯一。

:::

## 单机多进程（1.9） {#multiprocess}

1.9 提供受管启动器 `neotask worker`：一个 control 进程运行 `TaskScheduler`，N 个 worker 进程运行 `TaskPool`，共享 Redis 队列、锁与心跳。`--workers > 1` 仅支持 Redis；SQLite 仍限制单写入进程。

```bash
# 启动 1 个 control + 3 个 worker
neotask worker --workers 3 --concurrency 8 \
  --storage redis --redis-url redis://127.0.0.1:6379/2 \
  --executor app.tasks:handle \
  --state-file logs/neotask-state.json --metrics-interval 5

# 查看聚合指标与进程状态
neotask worker status --state-file logs/neotask-state.json
```

- 每个进程 `node_id = hostname-pid` 自动唯一；子进程日志写入 `neotask_<date>_w<index>.log`。
- 优雅停机先标记 `draining`，排空或回灌在途任务并释放锁；worker 子进程使用 `shutdown_drain_scope="local"`。
- worker 崩溃后由父进程自动重启（60 秒内最多 5 次）；旧节点的 `RUNNING` 任务在心跳超时后由同伴回收为 `PENDING`，按 `RECOVERY` 档重新入队，语义仍为至少一次。
- 父进程被强杀时子进程检测到控制管道 EOF，自行排空退出。
- 仅单机多进程：不做跨主机认领、控制面或分布式配额；多节点共享队列仍按上方的对等部署方式。

## 生产环境部署 {#production}

| 形态 | 存储 | 适用规模 | 注意点 |
| --- | --- | --- | --- |
| 单进程嵌入 | SQLite | 低并发、单机 | 保持单写入者；定期备份 |
| 多进程单机 | SQLite 只读查询 + 单写进程 | 中等并发 | 避免多进程同时写同一文件 |
| 多节点共享队列 | Redis | 横向扩展 | Redis 高可用、锁与心跳参数 |
| 调度 + 执行分离 | Redis / SQLite | 周期任务较多 | 周期任务只由一个调度实例注册 |

生产建议：

- 1.12 起可直接用 `TaskPoolConfig.production("sqlite" | "redis", ...)` / `SchedulerConfig.production(...)` 作为生产起点配置：仅接受持久化存储，Redis 自动 `lock_type="redis"`，可选 `durable_events=True`（SQLite 下写入开销明显，按需开启）；其余并发与重试参数保持默认，详见 [生产配置预设](./configuration.md#production-preset)。
- 与 Web 服务分离部署：Web 进程只提交任务，Worker 进程执行，避免长任务占用请求线程。
- 设置 `task_timeout` 与足够的 `ttl`；长任务同时调大两者。
- K8s 中把 `terminationGracePeriodSeconds` 设为大于 `shutdown(timeout)`，确保优雅退出。
- 开启指标与健康检查；探针使用 `get_health_status()`，不要用 `get_stats()` 做高频探针。
- 生产为 `event_queue_max_size` 设置上限，避免慢回调导致内存增长。
- 周期性任务只在一个实例注册，或使用 Redis 后端的周期任务持久化与互斥。
- 需要自动回收崩溃节点任务时使用 Redis 后端；Memory / SQLite 模式没有心跳与回收器，进程异常退出后需人工处理遗留的 `running` 记录。

## 环境变量 {#env}

NeoTask 不直接读取环境变量，但应用侧通常按以下变量装配配置：

| 变量 | 示例 | 用途 |
| --- | --- | --- |
| `NEOTASK_STORAGE` | `redis` | 选择后端 |
| `NEOTASK_REDIS_URL` | `redis://:pass@redis:6379/0` | Redis 连接 |
| `NEOTASK_SQLITE_PATH` | `/data/neotask.db` | SQLite 路径 |
| `NEOTASK_CONCURRENCY` | `8` | Worker 并发 |
| `NEOTASK_NODE_ID` | `worker-a` | 可选，覆盖自动节点 ID |

映射代码见 [配置文档 · 环境变量](./configuration.md#env-vars)。密码与连接串应通过 Secret 注入，不要写入镜像或日志。

## 存储与数据库 {#storage-database}

| 后端 | 优势 | 限制 | 备份方式 |
| --- | --- | --- | --- |
| Memory | 零配置、最低延迟 | 进程退出即丢失；不跨进程 | 无需备份 |
| SQLite | 单文件、事务、易备份 | 单写入者；不适合网络文件系统 | `sqlite3 .backup` 或文件快照 |
| Redis | 多节点共享、低延迟 | 需运维；内存容量约束 | RDB / AOF 与托管快照 |

- SQLite 文件放在本地持久盘，不要放在 NFS / SMB 等网络挂载上。
- Redis 建议开启 AOF 或定期 RDB；任务与事件需要可接受的丢失窗口。
- 终态记录按 `ttl` 或 `terminal_retention_seconds` 清理；需要长期审计时开启 1.6 持久化事件并导出。
- 较新版本启动时会自动补齐 1.0.x 老库的缺失列与表（包括结构化任务字段、`lock_fence`、`executor_options`、进度列与 1.13 的 `max_cost` / `max_tokens` 预算列）；开启 `event_store` 后事件表也会自动创建。写操作需 `--apply` 的跨存储迁移与备份流程见 [存储维护](../reference/storage-maintenance.md)。

## 网络配置 {#network}

- **Redis**：生产启用认证与 TLS（`rediss://`），限制安全组仅允许 Worker 网段访问。
- **超时**：Redis 连接池上限由 `redis_max_connections`（默认 50）控制，按节点并发与副本数核算。
- **延迟**：跨可用区 Redis 会增加提交与心跳延迟；对延迟敏感时与 Worker 同区域部署。
- **SQLite**：仅本地文件访问，不涉及网络端口；容器内通过卷挂载。
- **健康检查**：由应用暴露 HTTP 探针，内部调用 `get_health_status()`，不要把 Redis 端口直接暴露给探针系统。

## 安全部署 {#security}

- 容器以非 root 用户运行，根文件系统只读，仅挂载数据卷可写。
- Redis 必须设置密码；不要把 6379 暴露到公网。
- 任务 `data`、`result` 与断点会落库，避免存放明文凭证；必要时业务侧加密。
- 执行器通过代码注册，禁止根据外部输入动态导入模块或执行任意代码。
- 限制 SQLite 文件与备份的读权限；备份文件同样包含业务数据。
- 升级前阅读发布说明，关注默认值变化与安全修复。

## 升级指南 {#upgrade}

1. **阅读发布说明**：确认目标版本的默认值、弃用项与行为变化。
2. **备份存储**：SQLite 复制数据库文件；Redis 触发一次快照。
3. **先在预发验证**：用相同配置跑一轮提交、重试、取消与恢复用例。
4. **升级依赖**：`pip install -U "neotask[redis,monitor]"`，确认 `neotask.__version__`。
5. **滚动重启**：多节点环境逐个重启；旧节点退出前完成优雅关闭，新节点接管队列。
6. **观察指标**：重点看队列深度、最老待处理任务年龄、失败率与回收次数。

:::warning

SQLite 升级只支持「新增列 + 默认值」的自动补齐。跨大版本或跨后端迁移前先备份，并在预发环境验证脚本；不要直接对生产库试跑迁移。

:::

:::note

**相关**：参数含义见 [配置文档](./configuration.md)；上线后的问题定位见 [问题排查](../reliability/troubleshooting.md)；容量数字见 [性能基准](../reference/benchmarks.md)。

:::

## 注意事项与建议

- NeoTask 是嵌入式库而非独立服务，镜像构建的是「你的应用 + neotask 依赖」；容器化由宿主负责，官方不发布 Docker/Compose/Helm 发行物。
- SQLite 升级只支持「新增列 + 默认值」的自动补齐；跨大版本或跨后端迁移前先备份并在预发环境验证脚本，不要直接对生产库试跑迁移。
- Redis 必须设置密码且不要把 6379 暴露到公网；容器以非 root 用户运行、根文件系统只读，仅挂载数据卷可写。
- 任务 `data`、`result` 与断点会落库，避免存放明文凭证；执行器通过代码注册，禁止根据外部输入动态导入模块或执行任意代码。
- 健康检查由应用暴露 HTTP 探针并内部调用 `get_health_status()`，不要把 Redis 端口直接暴露给探针系统；跨可用区 Redis 会增加提交与心跳延迟。
- 滚动升级时旧节点退出前完成优雅关闭，由新节点接管队列；升级后重点观察队列深度、最老待处理任务年龄、失败率与回收次数。
