---
title: "Deployment guide"
description: "Local, Docker, and production deployment with storage, networking, security, and upgrades."
slug: /deployment
sidebar_label: "Deployment guide"
sidebar_position: 4
---

NeoTask is an embedded library, not a standalone service: deploying NeoTask means deploying your application process and choosing a storage backend. This page covers local, container and production shapes, plus storage, network, security and upgrade notes.

## Use cases

- Choose a deployment shape: local, Docker, Docker Compose or single-host multiprocess (`neotask worker`).
- Configure storage, networking, health checks and the security baseline for production.
- Plan version upgrades: backup, staging validation, rolling restart and metric observation.
- Confirm containerization requirements such as `node_id`, Redis and SQLite volume mounts.

## Local deployment {#local}

A single-machine script or desktop tool uses Memory or SQLite directly with no extra process:

```bash
pip install neotask

# Verify
python -c "import neotask; print(neotask.__version__)"
```

```python
from neotask import TaskPool, TaskPoolConfig

pool = TaskPool(
    executor=handle,
    config=TaskPoolConfig.sqlite("/var/lib/myapp/neotask.db"),
)
```

- During development use `TaskPoolConfig.memory()`; it clears on restart, which keeps runs reproducible.
- Use SQLite when tasks must survive a restart, and make sure the directory exists and the runtime user can write to it.
- Scheduled work uses `SchedulerConfig.sqlite()`; periodic jobs registered against Memory do not recover after a restart.

## Docker deployment {#docker}

NeoTask starts with your application process, so the image is "your app plus the neotask dependency". A generic Dockerfile:

```dockerfile
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Default SQLite path /data/neotask.db; mount a persistent volume
RUN mkdir -p /data && chown -R 10001:10001 /data
USER 10001

CMD ["python", "-m", "myapp.worker"]
```

Declare `neotask[redis]` or `neotask[monitor]` in `requirements.txt` as needed. Application code must handle SIGTERM: call `pool.shutdown(graceful=True, timeout=30)` so in-flight tasks finish and queue state is written back.

```bash
docker build -t myapp-worker .
docker run --rm -v neotask-data:/data --env-file .env myapp-worker
```

## Docker Compose {#docker-compose}

For a shared queue across nodes, start Redis and two peer workers with Compose:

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

`worker-a` and `worker-b` run the same code against the same queue; there is no primary/replica setup. Each process gets a `node_id` that includes its pid, which is already unique inside a container.

:::

## Single-host multiprocessing (1.9) {#multiprocess}

1.9 provides the managed launcher `neotask worker`: one control process runs `TaskScheduler` and N worker processes run `TaskPool`, sharing Redis queues, locks and heartbeats. `--workers > 1` supports Redis only; SQLite remains limited to a single writing process.

```bash
# Start 1 control + 3 workers
neotask worker --workers 3 --concurrency 8 \
  --storage redis --redis-url redis://127.0.0.1:6379/2 \
  --executor app.tasks:handle \
  --state-file logs/neotask-state.json --metrics-interval 5

# Inspect aggregate metrics and process state
neotask worker status --state-file logs/neotask-state.json
```

- Each process gets a unique `node_id = hostname-pid`; child logs go to `neotask_<date>_w<index>.log`.
- Graceful shutdown marks `draining` first, drains or re-enqueues in-flight tasks and releases locks; worker children use `shutdown_drain_scope="local"`.
- A crashed worker is restarted by the parent automatically (at most 5 times in 60 seconds); `RUNNING` tasks from the old node are reclaimed to `PENDING` by peers after heartbeat timeout and re-enqueued in the `RECOVERY` band, still at-least-once.
- If the parent is force-killed, children detect control-pipe EOF and drain and exit on their own.
- Single-host multiprocessing only: no cross-host claiming, control plane or distributed quotas; multi-node shared queues still use the peer deployment above.

## Production deployment {#production}

| Shape | Storage | Scale | Watch out for |
| --- | --- | --- | --- |
| Single process, embedded | SQLite | Low concurrency, one machine | Keep a single writer; back up regularly |
| Multi-process, one machine | SQLite read queries + one writing process | Moderate concurrency | Never let processes write the same file concurrently |
| Shared queue across nodes | Redis | Horizontal scaling | Redis high availability; lock and heartbeat settings |
| Separated scheduler and workers | Redis / SQLite | Many periodic jobs | Register periodic jobs from a single scheduler instance |

Production checklist:

- Since 1.12 use `TaskPoolConfig.production("sqlite" | "redis", ...)` / `SchedulerConfig.production(...)` as a production starting point: persistent storage only, Redis sets `lock_type="redis"` automatically, and `durable_events=True` is optional (noticeable write overhead on SQLite; enable on demand); other concurrency and retry fields keep defaults — see [Production config preset](./configuration.md#production-preset).
- Deploy separately from the web service: the web process only submits, workers execute, so long tasks never occupy request threads.
- Set `task_timeout` and a generous `ttl`; raise both together for long tasks.
- In Kubernetes set `terminationGracePeriodSeconds` above `shutdown(timeout)` so graceful exit can finish.
- Enable metrics and health checks; probe with `get_health_status()`, not high-frequency calls to `get_stats()`.
- Bound `event_queue_max_size` in production so a slow handler cannot grow memory without limit.
- Register periodic jobs on exactly one instance, or rely on Redis periodic persistence and mutual exclusion.
- If you need automatic reclamation of tasks from crashed nodes, use Redis. Memory / SQLite have no heartbeat or reclaimer, so `running` records left by an abnormal exit need manual handling.

## Environment variables {#env}

NeoTask does not read environment variables itself; applications usually assemble config from them:

| Variable | Example | Purpose |
| --- | --- | --- |
| `NEOTASK_STORAGE` | `redis` | Select the backend |
| `NEOTASK_REDIS_URL` | `redis://:pass@redis:6379/0` | Redis connection |
| `NEOTASK_SQLITE_PATH` | `/data/neotask.db` | SQLite path |
| `NEOTASK_CONCURRENCY` | `8` | Worker concurrency |
| `NEOTASK_NODE_ID` | `worker-a` | Optional override of the automatic node ID |

See [Configuration · Environment variables](./configuration.md#env-vars) for the mapping code. Inject passwords and connection strings as secrets; never bake them into images or log them.

## Storage and databases {#storage-database}

| Backend | Strengths | Limits | Backup |
| --- | --- | --- | --- |
| Memory | Zero config, lowest latency | Lost on exit; not shared across processes | None needed |
| SQLite | Single file, transactional, easy to back up | Single writer; unsuitable for network filesystems | `sqlite3 .backup` or a file snapshot |
| Redis | Shared across nodes, low latency | Operational overhead; memory capacity limits | RDB / AOF plus managed snapshots |

- Keep the SQLite file on local persistent disk, never on NFS / SMB mounts.
- Enable AOF or periodic RDB on Redis, and accept a bounded loss window for tasks and events.
- Terminal records are cleaned up per `ttl` or `terminal_retention_seconds`; enable the 1.6 persistent events and export them when you need long-term audit.
- Newer releases automatically add the columns and tables missing from 1.0.x databases (including structured task fields, `lock_fence`, `executor_options` and progress columns); with `event_store` enabled the event tables are also created automatically. For cross-store backup and migration that require `--apply`, see [Storage maintenance](../reference/storage-maintenance.md).

## Network configuration {#network}

- **Redis**: enable authentication and TLS (`rediss://`) in production, and restrict security groups to worker subnets.
- **Connections**: the Redis pool cap is set by `redis_max_connections` (default 50); size it from per-node concurrency and replica count.
- **Latency**: a cross-AZ Redis adds submit and heartbeat latency; co-locate it with workers when latency matters.
- **SQLite**: local file access only, no network port; mount it as a volume inside containers.
- **Health checks**: expose an HTTP probe from your application that calls `get_health_status()`; do not expose the Redis port to the probe system.

## Security deployment {#security}

- Run containers as a non-root user with a read-only root filesystem and only the data volume writable.
- Always set a Redis password; never expose port 6379 to the public internet.
- Task `data`, `result` and checkpoints are persisted; avoid plaintext credentials and encrypt on the application side when required.
- Executors are registered through code; never dynamically import modules or execute arbitrary code from external input.
- Restrict read permissions on SQLite files and backups; backups contain the same business data.
- Read release notes before upgrading and watch for default changes and security fixes.

## Upgrade guide {#upgrade}

1. **Read the release notes**: confirm default changes, deprecations and behavior changes in the target version.
2. **Back up storage**: copy the SQLite database file; trigger one Redis snapshot.
3. **Validate in staging**: run the same submit, retry, cancel and recovery cases with identical config.
4. **Upgrade the dependency**: `pip install -U "neotask[redis,monitor]"` and verify `neotask.__version__`.
5. **Rolling restart**: restart nodes one at a time in a multi-node setup; let old nodes shut down gracefully before new ones take over the queue.
6. **Watch metrics**: queue depth, age of the oldest pending task, failure rate and reclamation count.

:::warning

SQLite upgrades only auto-add columns with defaults. Back up before any major-version or cross-backend migration, validate the scripts in staging, and never trial-run a migration against production.

:::

:::note

**Related:** field meanings in [Configuration](./configuration.md); post-launch diagnosis in [Troubleshooting](../reliability/troubleshooting.md); capacity numbers in [Benchmarks](../reference/benchmarks.md).

:::

## Notes and best practices

- NeoTask is an embedded library rather than a standalone service, so the image packages "your application + the neotask dependency"; containerization belongs to the host and no official Docker/Compose/Helm distribution is published.
- SQLite upgrades only support the "add columns + defaults" automatic backfill (including the 1.13 `max_cost` / `max_tokens` budget columns); back up first for cross-major-version or cross-backend migrations and validate scripts in staging, never trial-run them on production.
- Redis must be password-protected and port 6379 must not be exposed to the public internet; run containers as a non-root user with a read-only root filesystem and only data volumes writable.
- Task `data`, `result` and checkpoints are persisted, so avoid plaintext credentials; executors are registered in code — never dynamically import modules or execute arbitrary code from external input.
- Expose an HTTP probe from your application that calls `get_health_status()` internally, never the Redis port directly; cross-AZ Redis adds submission and heartbeat latency.
- During rolling upgrades let old nodes shut down gracefully so new nodes take over the queue; after upgrading watch queue depth, oldest pending task age, failure rate and reclaim counts.
