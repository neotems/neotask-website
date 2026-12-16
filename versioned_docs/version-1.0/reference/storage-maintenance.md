---
title: "存储维护"
description: "SQLite compact、备份、恢复与 sqlite/redis 迁移。"
slug: /storage-maintenance
sidebar_label: "存储维护"
sidebar_position: 9
---

本页覆盖存储空间与逻辑归档；结果保留期与 `purge_completed` 见[持久化与清理](../concepts/persistence.md)。

## SQLite compact

```bash
neotask storage compact --sqlite-path data/tasks.db
neotask storage compact --sqlite-path data/tasks.db --vacuum
```

- 先执行 WAL checkpoint 与 `PRAGMA optimize`；
- `--vacuum` 需要独占锁，可能阻塞写入；
- 输出 integrity 与压缩前后字节数。

## 备份、恢复与迁移

```bash
neotask backup --from sqlite --sqlite-path data/tasks.db --output archive.json
neotask restore --input archive.json --to redis --redis-url ... --apply
neotask migrate --from sqlite --from-sqlite-path data/tasks.db \
  --to redis --to-redis-url ... --apply
```

归档包含任务、队列、最新 checkpoint、周期任务与执行记录；显式排除事件存储与幂等记录。
恢复默认把 RUNNING 重置为 PENDING 并重新入队，写操作需要 `--apply`。

相关：[持久化存储](../concepts/persistence.md) · [运维与诊断](./operations.md)