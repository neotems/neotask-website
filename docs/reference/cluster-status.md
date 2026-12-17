---
title: "cluster status"
description: "只读聚合 Redis 节点心跳与进程摘要，不执行任何写操作。"
slug: /cluster-status
sidebar_label: "cluster status"
sidebar_position: 7
---

`neotask cluster status` 只读聚合 Redis 节点心跳与进程摘要，用于缓解“看全局”的刚需；它不是跨节点控制面。

## 使用场景

- 多节点 Redis 部署中查看各节点心跳与进程摘要（`active / draining / stopped / reclaimed / stale / missing`）。
- 巡检脚本里用 `--json` + `--strict`，存在 stale/stopped/missing 节点时返回非零，接入 CI 或告警。
- 只读的“全局一瞥”：不执行任何写操作。

## 命令

```bash
neotask cluster status --redis-url redis://127.0.0.1:6379/2
neotask cluster status --redis-url ... --full --json
neotask cluster status --redis-url ... --stale-after 30 --strict
```

| 参数 | 说明 |
| --- | --- |
| `--redis-url` | Redis 地址；缺省读取 `NEOTASK_REDIS_URL` |
| `--stale-after` | 心跳超过多少秒显示 `stale`，默认 30 |
| `--full` | 额外读取全局任务状态计数 |
| `--json` | JSON 输出 |
| `--strict` | 存在 stale/stopped/missing 节点时返回非零 |

## 输出与状态

- 状态：`active / draining / stopped / reclaimed / stale / missing`。
- 复用 `neotask:node:*` / `neotask:nodes`，不新增 Redis 键族。
- 全局队列深度只读一次，不按节点求和。
- 心跳摘要由 `HeartbeatManager` 写入；旧节点没有摘要时显示 `-`。

## 边界

- 只读：不清理节点、不重放、不取消任务。
- 只支持 Redis；SQLite/memory 单进程使用 `neotask worker status`。
- 不提供跨节点任务明细或操作。

相关：[运维与诊断](./operations.md)

## 注意事项与建议

- 只读且仅支持 Redis；SQLite/memory 单进程用 `neotask worker status`。
- 不提供跨节点任务明细或操作，也不是控制面。
- 全局队列深度只读一次，不按节点求和。
- 需要写操作时用对应运维入口，本命令不会改变任何状态。