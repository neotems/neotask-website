---
title: "只读质量报表 Analytics"
description: "1.14 只读 Analytics：neotask analytics 与 build_quality_report 消费持久化事件，按 task_type / session / group 聚合成功率、重试率与 token 成本。"
slug: /analytics
sidebar_label: "只读质量报表 Analytics"
sidebar_position: 9
---

1.14 提供本地的只读质量报表：直接消费 [持久化事件](./event-store.md)，按 `task_type` / `session` / `group` 维度聚合任务成功率、重试率与 token 成本，并对样本不足的分组标记 `cold_start`。它不启动任务池、不修改事件或消费者位点，也不依赖额外第三方库。

## 使用场景

- 本地开发或单机生产巡检：快速查看哪些任务类型失败率高、重试多或 token 成本高。
- 智能体/会话质量回顾：按 `session_id` 聚合完成率、重试与成本，配合 [评估上报](../concepts/evaluations.md) 做人工复盘。
- CI 或运维脚本：通过 `--json` 消费结构化报表，自行接入告警或看板。

## 前提：开启持久化事件

`analytics` 只读取持久化事件，必须先在任务池开启 `EventStoreConfig(enabled=True)`（或使用 `TaskPoolConfig.production(..., durable_events=True)`），否则事件存储没有数据可供聚合。

| 数据来源 | 说明 |
| --- | --- |
| `task.created` | 提供任务的 `task_type` / `session_id` / `group` 维度 |
| `task.completed` / `task.failed` / `task.cancelled` | 同一任务的最新终态事件决定最终状态；多次终态只计最后一次 |
| `task.retry` | 统计重试次数与发生重试的任务数 |
| `task.cost_reported` | 1.14 起随成本写入同事务持久化，成本优先累加该事件的增量；缺失时回退到终态事件携带的成本 |

`task.progress` 等无关事件不参与聚合；事件按自身保留策略清理，已清理的历史不会出现在报表中。

## 快速示例

### CLI

```bash
# 文本输出（SQLite）
neotask analytics --storage sqlite --sqlite-path tasks.db --min-samples 20

# JSON 输出，便于脚本消费
neotask analytics \
  --storage sqlite --sqlite-path tasks.db \
  --min-samples 20 --json

# Redis 事件存储
neotask analytics \
  --storage redis --redis-url redis://127.0.0.1:6379/0 \
  --min-samples 20

# 只统计序号大于 100 的事件
neotask analytics \
  --storage sqlite --sqlite-path tasks.db --after 100 --json
```

### Python API

```python
from neotask import EventStoreConfig, StorageConfig
from neotask.contrib.analytics import build_quality_report
from neotask.storage.factory import StorageFactory

config = StorageConfig.sqlite("tasks.db")
repository = StorageFactory.create_event_repository(
    config, EventStoreConfig(enabled=True)
)
await repository.ensure_ready()
try:
    report = await build_quality_report(
        repository,
        min_samples=20,
        after_sequence=None,
    )
    print(report["overall"]["success_rate"])
finally:
    await repository.close()
```

`build_quality_report(repository, *, min_samples=20, after_sequence=None, batch_size=500)` 只读消费事件仓储；不会写入事件、推进消费者位点或启动 `TaskPool`。

## CLI 参数

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--storage sqlite\|redis` | `sqlite` | 事件存储后端 |
| `--sqlite-path` | 无 | `--storage sqlite` 时必填 |
| `--redis-url` | 无 | `--storage redis` 时必填 |
| `--min-samples N` | `20` | 冷启动阈值（终态任务数）；必须 ≥ 1 |
| `--after N` | 不传 | 只统计 `sequence > N` 的事件；必须 ≥ 0；默认从最旧保留事件开始 |
| `--json` | 关闭 | 输出 JSON 报表；否则输出文本摘要 |

退出码：`0` 成功；`2` 参数错误或缺少必填参数；`3` 显式 `--after` 游标早于已清理水位（`EventCursorExpiredError`）；`1` 其他执行失败。

## 报表结构

```json
{
  "schema_version": 1,
  "min_samples": 20,
  "window": {
    "after_sequence": 0,
    "oldest_sequence": 1,
    "latest_sequence": 128,
    "events_scanned": 64,
    "partial": false
  },
  "overall": {"task_count": 20, "sample_size": 20, "success_rate": 0.95, "cold_start": false},
  "by_task_type": {"chat": {"...": "..."}},
  "by_session": {"chat-7": {"...": "..."}},
  "by_group": {"llm": {"...": "..."}}
}
```

### 顶层与窗口

| 字段 | 说明 |
| --- | --- |
| `schema_version` | 当前固定 `1` |
| `min_samples` | 本次报表使用的冷启动阈值 |
| `window.after_sequence` | 实际扫描起点（`after_sequence=None` 时从最旧保留事件前一位开始） |
| `window.oldest_sequence` / `latest_sequence` | 扫描时的事件存储保留区间 |
| `window.events_scanned` | 本次消费的事件条数 |
| `window.partial` | 起点 > 0 时为 `true`，表示当前事件存储可能已清理更早历史 |
| `overall` / `by_task_type` / `by_session` / `by_group` | 各维度分桶；未设置维度值归入 `""` 键 |

### 指标桶字段

| 字段 | 说明 |
| --- | --- |
| `task_count` | 桶内出现过的任务数（含未终态） |
| `completed_count` / `failed_count` / `cancelled_count` | 各终态任务数；`terminal_count` 为三者之和，`sample_size` 等于 `terminal_count` |
| `tasks_with_retry` / `retry_count` | 发生过重试的任务数与重试事件总次数 |
| `success_rate` | `completed_count / (completed_count + failed_count)`；分母为 0 或冷启动时为 `null` |
| `retry_rate` | `tasks_with_retry / sample_size`；冷启动时为 `null` |
| `cold_start` | `sample_size < min_samples` 时为 `true` |
| `tokens_in` / `tokens_out` / `total_tokens` | token 合计（`total_tokens = tokens_in + tokens_out`） |
| `api_calls` | API 调用次数合计 |
| `estimated_cost` | 成本合计（浮点） |
| `currency` | 单一币种字符串；没有币种为 `""`；混用多种币种为 `"MIXED"` |

## 窗口与游标语义

- `after_sequence=None`：自动从当前最旧保留事件的前一位开始扫描；若历史已被清理，报表照常返回并标记 `window.partial=true`，不抛异常。
- 显式 `after_sequence`：只读取序号更大的事件；若该游标落在已清理区间，抛 `EventCursorExpiredError`（CLI 退出码 `3`），不静默跳回最早事件。
- 报表只读：不修改事件、序号、索引或消费者位点，可与消费者、事件巡检和备份并行运行。
- 单任务多次终态（例如人工重试后再次完成）只以最后一条终态事件为准；成本按 `task.cost_reported` 累计，避免重试/补报成本漏记。
- 事件存储为空时返回零值报表（`events_scanned=0`、`partial=false`）。

## 边界与注意事项

- 报表只做确定性聚合，不解释业务语义、不做告警、不修改任务或事件；需要跨节点统一报表时自行汇聚各节点结果或使用上层平台。
- 分组名来自 `task_type` / `session_id` / `group` 字符串，未设置归入空字符串桶；不要把高基数随机值放进这些字段做分组。
- `cold_start` 仅隐藏比率字段，数量、token 与成本仍然累计；样本阈值按终态任务数计算，不按事件数计算。
- 报表口径中的成功率不含 `cancelled`；需要观察取消率时请直接使用 `cancelled_count` 与 `task_count`。
- 事件保留期决定可回溯窗口；需要长期趋势分析时，请定期导出 JSON 报表或归档事件。

:::note

**相关页面：**[可靠持久化事件](./event-store.md) · [评估上报](../concepts/evaluations.md) · [Session 维度](../concepts/session.md) · [API 参考](../reference/api-reference.md)

:::

## 注意事项与建议

- 运行 `neotask analytics` 前确认事件存储已开启且有保留中的事件；关闭时命令返回失败而不是伪造空报表。
- 自动化脚本优先使用 `--json` 并检查退出码 `2` / `3`，区分参数错误与游标过期。
- 先用默认 `min_samples=20` 观察冷启动分组，样本积累后再根据业务调整阈值。
- 成本分析中混用币种会得到 `currency="MIXED"`；需要按币种统计时在业务侧统一币种或在宿主记录币种维度。
