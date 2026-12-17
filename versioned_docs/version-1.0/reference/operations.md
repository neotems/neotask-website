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

## 使用场景

- 找运维入口：cluster status / 死信 / 存储维护各自在哪一页。
- 生成脱敏诊断包：`neotask diagnose` 导出配置白名单、指标、健康与近期失败摘要。
- 单机多进程查看聚合状态：`neotask worker status`。

## 诊断与多进程状态

```bash
neotask diagnose --storage sqlite --sqlite-path data/tasks.db --output bundle.json
neotask worker status --state-file logs/neotask-state.json
```

- `diagnose` 导出脱敏的配置白名单、指标、健康与近期失败摘要，不含业务 `data`，Redis URL 自动脱敏；代码内可调用 `TaskPool.get_diagnostics()` / `get_diagnostics_async()`。
- `worker status` 读取 `neotask worker` 的聚合指标状态文件，适合单机多进程。
- `cluster status` 看多个进程节点的心跳与摘要；三者视角不同。
- 1.9 操作台“运行时状态”面板汇总事件存储、锁可靠性、队列分布（含 `system` 桶与内部重排计数）。

独立页面：[cluster status](./cluster-status.md) · [死信运维](./dead-letters.md) · [存储维护](./storage-maintenance.md)。

:::note

跨节点视图、分布式配额与远程控制面不在 1.x 范围内。

:::

## 注意事项与建议

- 本页只做导航，具体能力与参数到各独立页面查看。
- 所有入口都面向当前节点，不提供跨节点控制面或远程操作。
- `diagnose` 不含业务 `data`、Redis URL 自动脱敏，但输出仍属运维敏感信息，注意存放权限。
- 写操作（如存储迁移、死信清理）通常需要 `--apply` 或二次确认，先在预发验证。