---
title: "死信运维"
description: "事件死信与任务死信的 UI/CLI 视图、重放与清理边界。"
slug: /dead-letters
sidebar_label: "死信运维"
sidebar_position: 8
---

死信分两类：事件死信可以重放；任务死信只读，重放需要运行中的任务池。

## 事件死信

Web 操作台 `/deadletters` 支持：

- 按 consumer / event type / reason 筛选；
- 查看原因分布；
- 批量 replay；
- 按消费者 purge，必须二次确认并走 token/审计。

API：

| 接口 | 说明 |
| --- | --- |
| `GET /api/deadletters?kind=event` | 列表与筛选 |
| `GET /api/deadletters/stats?kind=event` | 总数与原因/事件类型分布 |
| `POST /api/deadletters/replay` | 批量重放 |
| `POST /api/deadletters/purge` | 按消费者清理，需要 `confirm=true` |

CLI：

```bash
neotask deadletters list --storage redis --redis-url ...
neotask deadletters replay --event-id EVT... --storage redis --redis-url ...
neotask deadletters purge --kind event --yes --storage redis --redis-url ...
```

## 任务死信

- 仅 Redis；只读列表/状态/purge。
- 不支持离线 replay；需要在运行中的任务池里 `retry()` 或重新提交。
- Web 页面不显示任务死信 replay 按钮。

## 安全边界

- purge 会删除数据；类型/原因筛选不限制清理范围。
- 写操作复用现有同源校验、token 与审计日志。
- 单节点视图；不跨节点聚合。

相关：[Web 操作台](./web-console.md) · [可靠持久化事件](../reliability/event-store.md)