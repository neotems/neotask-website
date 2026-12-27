---
title: "文档总览"
description: "NeoTask 1.x 文档入口：快速开始、核心概念、可靠性、参考与版本路线。"
slug: /
sidebar_label: "文档总览"
sidebar_position: 0
---

NeoTask 是一个 asyncio 原生的轻量任务运行时。本页是 1.x 稳定版文档的总览：`/docs/v1.0/` 保留 1.x 稳定版快照；`/docs/latest/` 始终指向最新文档线，2.0 文档线见 [v2.x 文档](/docs/v2.0/)。

:::note

当前文档基线：**{{v1.version}}**（{{v1.releasedAt}}）· Python **≥ 3.10**（已验证 3.10–3.13）· 许可证 **Apache-2.0**。已交付、规划中与后移项见 [版本路线图](./roadmap.md)。

:::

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

- [任务生命周期](./concepts/task-lifecycle.md)：状态流转、事件与终态查询
- [优先级与延时任务](./concepts/priority-queue.md)：四级优先级、延迟与调度
- [任务关联与上下文](./concepts/task-context.md)：父子任务、外部 `task_id`、结构化字段与 `current_task`
- [共享上下文 Blackboard](./concepts/blackboard.md)：Memory / SQLite / Redis 三后端、scope、TTL 与 LRU 上限
- [Session 会话维度](./concepts/session.md)：`session_id` 贯穿提交、查询、成本与评估聚合
- [评估上报 Evals](./concepts/evaluations.md)：`report_evaluation` 与 `get_evaluation_summary`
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
- [断点续跑](./reliability/checkpoint.md)：长任务保存、历史版本读取与回退
- [故障恢复](./reliability/failure-recovery.md)：重试、回收与死信
- [监控与健康检查](./reliability/monitoring.md)：指标快照与推送
- [可靠持久化事件](./reliability/event-store.md)：原子写入、重放与消费者位点
- [只读质量报表 Analytics](./reliability/analytics.md)：按 `task_type` / `session` / `group` 聚合成功率、重试率与成本
- [SQLite 组提交](./reliability/sqlite-group-commit.md)：可选的并发事务合并提交与失败重放
- [预取与吞吐](./reliability/prefetch.md)：预取模式与批量处理
- [故障排查](./reliability/troubleshooting.md)：常见问题与诊断路径

## 参考

- [验证 / 反思配方](./start/verify-reflect-recipe.md)：`@with_verifier` 组合 `submit_chain`、checkpoint 回退与重试分类
- [API 参考](./reference/api-reference.md)：公开接口、参数与返回语义
- [任务解释 explain_task](./reference/task-explanation.md)：队列、依赖、重试与建议
- [Web 操作台](./reference/web-console.md)：单节点任务查看与操作
- [性能基准](./reference/benchmarks.md)：吞吐、延迟与复现方法
- [术语表](./reference/glossary.md)：核心术语的统一解释
- [开发者指南](./reference/developer-guide.md)：本地开发、测试与发布
- [版本路线图](./roadmap.md)：已交付、规划中与后移项
- [最佳实践](./start/best-practices.md)：生产环境的幂等、重试与观测建议

:::tip

文档同时提供版本路径与 latest 别名：`/docs/latest/` 始终指向最新文档线（当前指向 v2.x 文档线）；`/docs/v1.0/` 保留 1.x 稳定版快照，`/docs/v2.0/` 保留 2.x 快照。生产使用请固定 `/docs/v1.0/`，升级后无需更换收藏或外部链接。

:::
