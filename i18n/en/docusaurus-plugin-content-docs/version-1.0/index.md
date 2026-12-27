---
title: "Documentation"
description: "NeoTask 1.x documentation entry point: quickstart, core concepts, reliability, reference and roadmap."
slug: /
sidebar_label: "Documentation"
sidebar_position: 0
---

NeoTask is a lightweight, asyncio-native task runtime. This page is the entry point to the 1.x stable documentation: `/docs/v1.0/` keeps the 1.x stable snapshot, while `/docs/latest/` always points to the newest documentation line; see the [v2.x docs](/en/docs/v2.0/) for the 2.0 documentation line.

:::note

Current docs baseline: **{{v1.version}}** ({{v1.releasedAt}}) · Python **≥ 3.10** (validated on 3.10–3.13) · **Apache-2.0** license. See the [roadmap](./roadmap.md) for released, planned and deferred work.

:::

## First steps

| Goal | Guide |
| --- | --- |
| Submit your first task in 5 minutes | [Quickstart](./start/quickstart.md) |
| Tune concurrency, retries, storage and monitoring | [Configuration](./start/configuration.md) |
| Start from a production preset (1.12) | [Production config preset](./start/configuration.md#production-preset) |
| Deploy to production | [Deployment](./start/deployment.md) |
| Understand the layers and execution model | [Architecture](./concepts/architecture.md) |
| Run a step after its parent succeeds | [Task dependencies and chains](./concepts/task-dependencies.md) |
| Integrate with an existing app | [Integration](./start/integration.md) |

## Core concepts

- [Task lifecycle](./concepts/task-lifecycle.md): states, events and terminal queries
- [Priority and delayed tasks](./concepts/priority-queue.md): four priority levels, delays and scheduling
- [Task links and context](./concepts/task-context.md): parent/child links, external `task_id`, structured fields and `current_task`
- [Shared context (Blackboard)](./concepts/blackboard.md): Memory / SQLite / Redis backends, scopes, TTL and LRU cap
- [Session dimension](./concepts/session.md): `session_id` across submit, queries, cost and evaluation aggregation
- [Evaluation reporting (Evals)](./concepts/evaluations.md): `report_evaluation` and `get_evaluation_summary`
- [Task dependencies and chains](./concepts/task-dependencies.md): single-parent dependencies, failure propagation and `submit_chain`
- [RetryPolicy](./concepts/retry-policy.md): fixed / linear / exponential backoff and delay caps, plus 1.13 failure classes
- [Multi-task waiting and streaming](./concepts/result-waiting.md): 1.12 `wait_any` and completion notifications, 1.13 streaming result views
- [Budget guard](./concepts/budget-guard.md): 1.13 `max_cost` / `max_tokens` caps, `BUDGET_EXCEEDED` and cooperative boundaries
- [Custom executors](./concepts/custom-executor.md): 1.8 executor protocol, registration, `executor_options` pass-through and 1.12 routing recipe
- [Distributed execution](./concepts/distributed.md): shared queues, heartbeats and recovery
- [Group limits and periodic dedup](./concepts/group-limits.md): concurrency quotas and periodic slots
- [Human in the loop](./concepts/human-in-the-loop.md): waiting, signals and timeouts
- [Persistence](./concepts/persistence.md): Memory, SQLite and Redis

## Reliability

- [Distributed locks](./reliability/distributed-lock.md): renewal, lock loss and fencing
- [Checkpoints](./reliability/checkpoint.md): save, resume, read history and roll back
- [Failure recovery](./reliability/failure-recovery.md): retries, recovery and dead letters
- [Monitoring](./reliability/monitoring.md): metric snapshots and pushes
- [Durable events](./reliability/event-store.md): atomic writes, replay and consumer offsets
- [Read-only quality report (Analytics)](./reliability/analytics.md): success rate, retry rate and cost by `task_type` / `session` / `group`
- [SQLite group commit](./reliability/sqlite-group-commit.md): optional concurrent transaction batching with ordered replay
- [Prefetch and throughput](./reliability/prefetch.md): prefetch mode and batching
- [Troubleshooting](./reliability/troubleshooting.md): common issues and diagnostics

## Reference

- [Verification / reflection recipe](./start/verify-reflect-recipe.md): `@with_verifier` combining `submit_chain`, checkpoint rollback and retry classes
- [API reference](./reference/api-reference.md): public APIs, parameters and return semantics
- [Task explanation explain_task](./reference/task-explanation.md): queue, dependency, retry and suggestions
- [Web console](./reference/web-console.md): inspect and drive tasks on a single node
- [Benchmarks](./reference/benchmarks.md): throughput, latency and reproduction
- [Glossary](./reference/glossary.md): shared terminology
- [Developer guide](./reference/developer-guide.md): local development, testing and release
- [Roadmap](./roadmap.md): released, planned and deferred
- [Best practices](./start/best-practices.md): idempotency, retries and observability in production

:::tip

Docs offer both version paths and a latest alias: `/docs/latest/` always points to the newest documentation line (currently the v2.x line), while `/docs/v1.0/` keeps the 1.x stable snapshot and `/docs/v2.0/` keeps the 2.x snapshot. Pin `/docs/v1.0/` for production; upgrades never require changing bookmarks or external links.

:::
