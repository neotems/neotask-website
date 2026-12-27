---
title: "文档总览"
description: "NeoTask 2.x 文档入口：{{v2.version}} 预发布（NeoFlow 执行面接入）、1.13.1 基线与版本路径说明。"
slug: /
sidebar_label: "文档总览"
sidebar_position: 0
---

NeoTask 是一个 asyncio 原生的轻量任务运行时。本页是 **2.x 文档线**的总览：v2.0 在 {{v2.basedOn}} 基线上增量增加 **NeoFlow 执行面接入**，除特别标注 2.0 的内容外，1.13 基线的能力与行为保持不变。1.14 新增的 Blackboard 三后端 / Session / Evals / 只读 Analytics / SQLite 组提交 / Checkpoint 回退目前仅在 [v1.x 稳定版](https://task.helpenx.com/docs/v1.0/)（{{v1.version}}），尚未同步到 2.0.0rc1。

:::warning

**{{v2.version}} 预发布已发布 PyPI**：这是 2.x 线的首个 Release Candidate，用于验证可选 NeoFlow 执行面接入（四端口、Redis Streams 与 HTTPS Webhook 适配器、多目标出站、任务级暂停/恢复、可观测性）。`pip install neotask` 默认仍解析到 1.x 稳定版；安装 RC 请显式执行 `pip install "neotask=={{v2.version}}"` 或 `pip install --pre "neotask>=2,<3"`，执行面接入安装 `pip install "neotask[flow]=={{v2.version}}"`。

生产环境请继续使用 **{{v1.version}} 稳定版**文档：[v1.x 文档](/docs/v1.0/) 或参见 [版本路线图](./roadmap.md)。

:::

:::note

**当前版本状态**：最新稳定版 **{{v1.version}}**（{{v1.releasedAt}}）· {{v2.version}} 预发布（{{v2.releasedAt}}）· Python **≥ 3.10**（已验证 3.10–3.13）· 许可证 **Apache-2.0** · Shared Contracts **{{contracts.version}}**。已交付、预发布、规划中与后移项见 [版本路线图](./roadmap.md)。

:::

## 2.0 新内容：执行面接入

| 目标 | 文档 |
| --- | --- |
| 从 1.x 升级、安装、混合传输、验证与回退 | [2.0 升级指南](./flow/upgrade-guide.md) |
| 了解四端口如何接入 NeoFlow 控制面 | [NeoFlow 执行面接入](./flow/neoflow-integration.md) |
| 理解不变量、崩溃窗口、重试分类与 D1–D11 | [投递语义与三端口模型](./flow/delivery-semantics.md) |
| 配置 `FlowConfig`、`ExecutionConfig`、Webhook 与 `NeoFlowAdapter` | [执行面配置参考](./flow/configuration.md) |
| 查端口协议、异常层级与错误码 | [端口协议与错误码](./flow/ports-and-errors.md) |
| 了解 `PAUSED`、`neotask.flow` 与 1.x/2.x 数据兼容 | [HelpenX 契约适配](./start/helpenx-contract-adapter.md#version-compatibility) |

## 第一次使用

| 目标 | 文档 |
| --- | --- |
| 5 分钟提交第一个任务 | [快速开始](./start/quickstart.md) |
| 调整并发、重试、存储与监控 | [配置参考](./start/configuration.md) |
| 生产环境起点配置（1.12） | [生产配置预设](./start/configuration.md#production-preset) |
| 部署到生产环境 | [部署指南](./start/deployment.md) |
| 了解整体分层与执行模型 | [架构概览](./concepts/architecture.md) |
| 父任务成功后执行下一步 | [任务依赖与链式提交](./concepts/task-dependencies.md) |
| 接入现有应用 | [集成指南](./start/integration.md) |

## 核心概念

- [任务生命周期](./concepts/task-lifecycle.md)：状态流转、事件与终态查询（2.0 含 `PAUSED`）
- [优先级与延时任务](./concepts/priority-queue.md)：四级优先级、延迟与调度
- [任务关联与共享上下文](./concepts/task-context.md)：父子任务、结构化字段与 Blackboard
- [任务依赖与链式提交](./concepts/task-dependencies.md)：单父依赖、失败传播与 `submit_chain`
- [重试策略 RetryPolicy](./concepts/retry-policy.md)：fixed / linear / exponential 与延迟上限，1.13 失败分类
- [多任务等待与流式回收](./concepts/result-waiting.md)：1.12 `wait_any` 与完成通知快路径、1.13 流式结果视图
- [预算护栏](./concepts/budget-guard.md)：1.13 `max_cost` / `max_tokens` 上限、`BUDGET_EXCEEDED` 与协作式边界
- [自定义执行器](./concepts/custom-executor.md)：1.8 执行器协议、注册、`executor_options` 透传与 1.12 路由配方
- [分布式执行](./concepts/distributed.md)：多节点共享队列、心跳与回收
- [分组限流与周期去重](./concepts/group-limits.md)：并发配额与周期 slot
- [人工介入](./concepts/human-in-the-loop.md)：等待、信号与超时
- [持久化与存储后端](./concepts/persistence.md)：Memory、SQLite 与 Redis

## 可靠性

- [分布式锁](./reliability/distributed-lock.md)：续期、锁丢失与 fencing
- [断点续跑](./reliability/checkpoint.md)：长任务保存与恢复
- [故障恢复](./reliability/failure-recovery.md)：重试、回收与死信
- [监控与健康检查](./reliability/monitoring.md)：指标快照与推送
- [可靠持久化事件](./reliability/event-store.md)：原子写入、重放与消费者位点
- [预取与吞吐](./reliability/prefetch.md)：预取模式与批量处理
- [故障排查](./reliability/troubleshooting.md)：常见问题与诊断路径

## 参考

- [API 参考](./reference/api-reference.md)：公开接口、参数与返回语义（含 2.0 执行面接入与任务级暂停/恢复入口）
- [任务解释 explain_task](./reference/task-explanation.md)：队列、依赖、重试与建议
- [Web 操作台](./reference/web-console.md)：单节点任务查看与操作
- [性能基准](./reference/benchmarks.md)：吞吐、延迟与复现方法
- [术语表](./reference/glossary.md)：核心术语的统一解释
- [开发者指南](./reference/developer-guide.md)：本地开发、测试与发布
- [版本路线图](./roadmap.md)：已交付、预发布、规划中与后移项
- [最佳实践](./start/best-practices.md)：生产环境的幂等、重试与观测建议

:::tip

文档同时提供版本路径与 latest 别名：`/docs/latest/` 始终指向当前最新文档线（当前为 v2.x，{{v2.version}} 预发布）；`/docs/v1.0/` 保留 1.x 稳定版快照（{{v1.version}}），`/docs/v2.0/` 保留 2.x 文档快照。需要可直接用于生产的说明时请固定使用 `/docs/v1.0/`。

:::
