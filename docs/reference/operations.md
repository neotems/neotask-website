---
title: "运维与诊断"
description: "NeoTask 本地运维入口导航：cluster status、死信、存储维护与诊断。"
slug: /operations
sidebar_label: "运维与诊断"
sidebar_position: 6
---

本页只做导航；每个运维能力有独立页面。所有入口都面向当前节点，不是跨节点控制面。

| 需求 | 页面 |
| --- | --- |
| 查看 Redis 节点心跳与进程摘要 | [cluster status](./cluster-status.md) |
| 查看/重放/清理死信 | [死信运维](./dead-letters.md) |
| SQLite compact、备份/恢复/迁移 | [存储维护](./storage-maintenance.md) |

## 诊断与多进程状态

```bash
neotask diagnose --storage sqlite --sqlite-path data/tasks.db --output bundle.json
neotask worker status --state-file logs/neotask-state.json
```

- `diagnose` 导出脱敏的配置白名单、指标、健康与近期失败摘要，不含业务 `data`。
- `worker status` 读取 `neotask worker` 的聚合指标状态文件。
- `cluster status` 看多个进程节点的心跳与摘要；三者视角不同。

:::note

跨节点视图、分布式配额与远程控制面不在 1.x 范围内。

:::