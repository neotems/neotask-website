---
title: "Storage maintenance"
description: "SQLite compact, backup, restore and sqlite/redis migration."
slug: /storage-maintenance
sidebar_label: "Storage maintenance"
sidebar_position: 9
---

This page covers storage space and logical archives; result retention and `purge_completed` live in [persistence and cleanup](../concepts/persistence.md).

## Use cases

- Reclaim SQLite space with `neotask storage compact`, optionally `--vacuum`.
- Back up, restore or migrate tasks and queues between sqlite and redis with `backup` / `restore` / `migrate`.
- Rehearse logical archives and cross-store migrations before going live.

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

## Notes and best practices

- `--vacuum` takes an exclusive lock and may block writers; run it in a low-traffic window.
- Archives explicitly exclude event storage and idempotency records; restore resets `RUNNING` to `PENDING` and re-enqueues.
- Writes require `--apply`; rehearse without it first.
- Validate scripts in staging and back up before a cross-store migration.