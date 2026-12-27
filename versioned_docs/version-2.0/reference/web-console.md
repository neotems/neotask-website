---
title: "Web 操作台"
description: "内嵌单节点操作台：启动方式、页面能力、只读接口、写操作安全、事件与死信视图。"
slug: /web-console
sidebar_label: "Web 操作台"
sidebar_position: 5
---

1.4 提供可选的嵌入式任务运营台：在独立线程启动一个轻量 FastAPI 服务，用浏览器查看任务、筛选等待中的任务、查看详情与事件，并对单个或批量任务执行 cancel / retry / signal。它面向单节点运维，不是独立编排后台。

```python
from neotask import TaskScheduler
from neotask.web.server import WebUIServer

scheduler = TaskScheduler(executor=handle)
scheduler.start()

server = WebUIServer(scheduler, host="127.0.0.1", port=8080, token="console-secret")
server.start()          # 后台线程启动，监听成功后返回
# 打开 http://127.0.0.1:8080
server.stop()
```

`WebUIServer` 也可以直接接收 `TaskPool`。需要界面依赖：

```bash
pip install "neotask[ui]"
```

## 使用场景

- 单节点人工排查：浏览任务、筛选 `waiting`、查看详情与事件。
- 人工介入：对单个或批量任务执行 cancel / retry / signal。
- 死信处置：事件死信筛选、批量重放与按消费者清理。

## 参数

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `host` | `"127.0.0.1"` | 监听地址；默认仅本机可访问 |
| `port` | `8080` | 监听端口 |
| `auto_open` | `False` | 启动后自动打开浏览器 |
| `token` | `None` | 设置后，写操作必须携带 `x-neotask-token` |
| `enable_metrics` | `False` | 挂载 Prometheus 指标端点 |
| `metrics_path` | `"/metrics"` | 指标端点路径，必须以 `/` 开头 |

## 页面能力

| 区域 | 能力 |
| --- | --- |
| 概览 | 任务总数、pending / running / waiting / 成功 / 失败 / 取消、成功率、队列与 Worker 状态、存储健康 |
| 任务列表 | 按状态筛选（含 `waiting`）、按任务 ID / 类型 / 数据搜索、分页、结果计数 |
| 任务详情 | 数据、结果、错误与失败原因、重试次数、优先级、分组、父子任务、checkpoint 预览、成本与时间戳 |
| 操作 | 单任务 cancel / retry / signal；批量 cancel / retry；操作审计记录 |
| 事件视图 | 启用持久化事件后展示事件列表、单任务事件与增量推送 |
| 死信视图 | 事件死信筛选、批量重放与按消费者清理；任务死信只读（v1.10） |
| 指标 | 可选 `/metrics`，供 Prometheus 抓取 |

- 状态筛选与搜索都由服务端完成，分页参数有上限（`limit` 默认 50、最大 200），避免一次拉取全量任务。
- 只读页面不会自动执行破坏性操作；所有写操作都有二次确认并记录审计结果。
- v1.10 起任务列表与详情展示 `step/total_steps` 进度阶段；`/deadletters` 页面纳入同样的 token 与审计约束。

## 接口

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/` | GET | 操作台页面 |
| `/api/stats` | GET | 统计、任务计数与运行态指标 |
| `/api/tasks` | GET | 任务列表，支持 `status`、`search`、`limit`、`offset` |
| `/api/tasks/{task_id}` | GET | 任务详情，含子任务与 checkpoint 预览 |
| `/api/tasks/{task_id}/signal` | POST | 唤醒 `waiting` 任务，body 为 `{"payload": ...}` |
| `/api/tasks/{task_id}/cancel` | POST | 取消 `pending` / `running` / `waiting` 任务 |
| `/api/tasks/{task_id}/retry` | POST | 重试终态任务，可带 `delay` |
| `/api/tasks/batch` | POST | 批量 cancel / retry，`task_ids` 上限 200 |
| `/api/events` 等 | GET | 见 [可靠持久化事件](../reliability/event-store.md) |
| `/api/events/stream` | GET | SSE 事件增量推送 |
| `/deadletters` | GET | 死信页面；事件死信可重放/清理，任务死信只读 |
| `/api/deadletters` | GET | 死信列表，支持 `kind`、`consumer`、`event_type`、`reason` 与分页 |
| `/api/deadletters/stats` | GET | 死信总数与原因/事件类型分布 |
| `/api/deadletters/replay` | POST | 批量重放事件死信；任务死信拒绝 |
| `/api/deadletters/purge` | POST | 按消费者清理事件死信，必须 `confirm=true` |
| `/metrics` | GET | 可选 Prometheus 指标 |

## 写操作安全

写接口要求：

- `Content-Type: application/json`，否则返回 `415`；
- 同源请求：`Origin` 必须与当前 Host 一致，跨站 `Sec-Fetch-Site` 请求返回 `403`；
- 配置 `token` 时，请求头必须携带匹配的 `x-neotask-token`，否则返回 `401`；
- 请求体上限 64 KiB。

默认只监听 `127.0.0.1`。需要远程访问时，应置于带鉴权的反向代理之后，并同时启用 `token`；不要把操作台直接暴露到公网。

## 死信视图（v1.10）

死信的筛选、重放、清理与任务死信只读边界见[死信运维](./dead-letters.md)。本页只保留 `/deadletters` 入口与安全约束。

## 与事件视图的关系

- 事件视图复用持久化事件查询接口：未启用事件存储时接口返回 `501`，页面提示未启用；游标过期返回 `409` 并显示可用的最早序号。
- 操作台本身不创建事件存储，也不改变 EventBus 语义；启用方式见 [可靠持久化事件](../reliability/event-store.md)。

:::note

**定位**：操作台用于单节点排查与人工介入，不提供多租户、编排视图、权限体系或历史审计存储。这些能力由上层平台负责。

:::

## 注意事项与建议

- 默认只监听 `127.0.0.1`；远程访问需置于鉴权反向代理后并启用 `token`。
- 写接口要求 JSON `Content-Type` 与同源校验，`token` 缺失返回 `401`。
- 分页与批量有上限（`limit` 默认 50、最大 200，批量 `task_ids` 上限 200）。
- 事件视图依赖持久化事件，未启用返回 `501`。
- 不提供多租户、权限体系或历史审计存储。
