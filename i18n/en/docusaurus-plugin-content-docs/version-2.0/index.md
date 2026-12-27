---
title: "Documentation"
description: "NeoTask 2.x documentation entry point: {{v2.version}} pre-release (NeoFlow execution plane integration), 1.13.1 baseline and version paths."
slug: /
sidebar_label: "Documentation"
sidebar_position: 0
---

NeoTask is a lightweight, asyncio-native task runtime. This page is the entry point to the **2.x documentation line**: v2.0 incrementally adds **NeoFlow execution plane integration** on top of the {{v2.basedOn}} baseline. Everything else keeps its 1.13 baseline behavior unless marked as 2.0. The 1.14 Blackboard backends / Session / Evals / read-only Analytics / SQLite group commit / checkpoint rollback currently live only on the [1.x stable line](https://task.helpenx.com/en/docs/v1.0/) ({{v1.version}}) and have not been synced into 2.0.0rc1.

:::warning

**{{v2.version}} pre-release is published on PyPI**: this is the first Release Candidate on the 2.x line, validating the optional NeoFlow execution plane integration (four ports, Redis Streams and HTTPS Webhook adapters, multi-target outbound, task-level pause/resume and observability). `pip install neotask` still resolves to the 1.x stable line by default; install the RC explicitly with `pip install "neotask=={{v2.version}}"` or `pip install --pre "neotask>=2,<3"`, and the execution plane integration with `pip install "neotask[flow]=={{v2.version}}"`.

For production, keep using the **{{v1.version}} stable** docs: [v1.x documentation](/en/docs/v1.0/) or see the [roadmap](./roadmap.md).

:::

:::note

**Current version status**: latest stable **{{v1.version}}** ({{v1.releasedAt}}) · {{v2.version}} pre-release ({{v2.releasedAt}}) · Python **≥ 3.10** (validated on 3.10–3.13) · **Apache-2.0** license · Shared Contracts **{{contracts.version}}**. Released, pre-release, planned and deferred items are tracked in the [roadmap](./roadmap.md).

:::

## New in 2.0: execution plane integration

| Goal | Guide |
| --- | --- |
| Upgrade from 1.x, install, mix transports, verify and roll back | [2.0 upgrade guide](./flow/upgrade-guide.md) |
| Understand how the four ports connect to the NeoFlow control plane | [NeoFlow execution plane integration](./flow/neoflow-integration.md) |
| Learn invariants, crash windows, retry classes and D1–D11 | [Delivery semantics and the three-port model](./flow/delivery-semantics.md) |
| Configure `FlowConfig`, `ExecutionConfig`, Webhook and `NeoFlowAdapter` | [Execution plane configuration](./flow/configuration.md) |
| Look up port protocols, exception hierarchy and error codes | [Ports and error codes](./flow/ports-and-errors.md) |
| Understand `PAUSED`, `neotask.flow` and 1.x/2.x data compatibility | [HelpenX contract adapter](./start/helpenx-contract-adapter.md#version-compatibility) |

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

- [Task lifecycle](./concepts/task-lifecycle.md): states, events and terminal queries (`PAUSED` in 2.0)
- [Priority and delayed tasks](./concepts/priority-queue.md): four priority levels, delays and scheduling
- [Task context](./concepts/task-context.md): parent/child links, structured fields and the Blackboard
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
- [Checkpoints](./reliability/checkpoint.md): save and resume long tasks
- [Failure recovery](./reliability/failure-recovery.md): retries, recovery and dead letters
- [Monitoring](./reliability/monitoring.md): metric snapshots and pushes
- [Durable events](./reliability/event-store.md): atomic writes, replay and consumer offsets
- [Prefetch and throughput](./reliability/prefetch.md): prefetch mode and batching
- [Troubleshooting](./reliability/troubleshooting.md): common issues and diagnostics

## Reference

- [API reference](./reference/api-reference.md): public APIs, parameters and return semantics (including the 2.0 execution plane and task-level pause/resume entry points)
- [Task explanation explain_task](./reference/task-explanation.md): queue, dependency, retry and suggestions
- [Web console](./reference/web-console.md): inspect and drive tasks on a single node
- [Benchmarks](./reference/benchmarks.md): throughput, latency and reproduction
- [Glossary](./reference/glossary.md): shared terminology
- [Developer guide](./reference/developer-guide.md): local development, testing and release
- [Roadmap](./roadmap.md): released, pre-release, planned and deferred
- [Best practices](./start/best-practices.md): idempotency, retries and observability in production

:::tip

Docs offer both version paths and a latest alias: `/docs/latest/` always points to the newest documentation line (currently v2.x, with {{v2.version}} as a pre-release), while `/docs/v1.0/` keeps the 1.x stable snapshot ({{v1.version}}) and `/docs/v2.0/` keeps the 2.x snapshot. Pin `/docs/v1.0/` when you need guidance that is safe for production today.

:::
