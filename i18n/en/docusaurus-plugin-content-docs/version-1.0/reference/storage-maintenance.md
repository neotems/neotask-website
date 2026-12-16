---
title: "Storage maintenance"
description: "SQLite compact, backup, restore and sqlite/redis migration."
slug: /storage-maintenance
sidebar_label: "Storage maintenance"
sidebar_position: 9
---

This page covers storage space and logical archives; result retention and `purge_completed` live in [persistence and cleanup](../concepts/persistence.md).

## SQLite compact

```bash
neotask storage compact --sqlite-path data/tasks.db
neotask storage compact --sqlite-path data/tasks.db --vacuum
```

- runs a WAL checkpoint and `PRAGMA optimize` first;
- `--vacuum` takes an exclusive lock and may block writers;
- prints integrity and before/after byte sizes.

## Backup, restore and migration

```bash
neotask backup --from sqlite --sqlite-path data/tasks.db --output archive.json
neotask restore --input archive.json --to redis --redis-url ... --apply
neotask migrate --from sqlite --from-sqlite-path data/tasks.db \
  --to redis --to-redis-url ... --apply
```

The archive includes tasks, queues, latest checkpoints, periodic tasks and execution records; event storage and idempotency records are explicitly excluded. Restore resets RUNNING to PENDING and re-enqueues by default; writes require `--apply`.

Related: [persistence](../concepts/persistence.md) · [operations](./operations.md)