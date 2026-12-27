---
title: "Read-only quality report (Analytics)"
description: "1.14 read-only Analytics: neotask analytics and build_quality_report consume durable events and aggregate success rate, retry rate and token cost by task_type / session / group."
slug: /analytics
sidebar_label: "Read-only quality report (Analytics)"
sidebar_position: 9
---

1.14 provides a local read-only quality report: it consumes [durable events](./event-store.md) directly and aggregates task success rate, retry rate and token cost by `task_type` / `session` / `group`, marking buckets below the sample threshold as `cold_start`. It does not start a pool, never modifies events or consumer offsets, and adds no third-party dependency.

## Use cases

- Local development or single-host production inspection: quickly see which task types fail, retry or spend more tokens.
- Agent/session quality reviews: aggregate completion rate, retries and cost by `session_id` alongside [evaluation reporting](../concepts/evaluations.md).
- CI or operations scripts: consume `--json` output and feed your own alerts or dashboards.

## Prerequisite: enable durable events

`analytics` reads durable events only, so the pool must have `EventStoreConfig(enabled=True)` (or use `TaskPoolConfig.production(..., durable_events=True)`); otherwise there is no event data to aggregate.

| Source | Role |
| --- | --- |
| `task.created` | Supplies `task_type` / `session_id` / `group` dimensions |
| `task.completed` / `task.failed` / `task.cancelled` | The latest terminal event for a task decides its final state; multiple terminal events count only the last |
| `task.retry` | Counts retries and tasks with retries |
| `task.cost_reported` | Persisted atomically with cost writes since 1.14; cost prefers accumulated deltas from this event and falls back to cost carried by terminal events |

Unrelated events such as `task.progress` are ignored; events follow their own retention policy, so pruned history does not appear in reports.

## Quick example

### CLI

```bash
# Text output (SQLite)
neotask analytics --storage sqlite --sqlite-path tasks.db --min-samples 20

# JSON output for scripts
neotask analytics \
  --storage sqlite --sqlite-path tasks.db \
  --min-samples 20 --json

# Redis event store
neotask analytics \
  --storage redis --redis-url redis://127.0.0.1:6379/0 \
  --min-samples 20

# Only events with sequence > 100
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

`build_quality_report(repository, *, min_samples=20, after_sequence=None, batch_size=500)` only reads the event repository; it never writes events, advances consumer offsets or starts a `TaskPool`.

## CLI options

| Option | Default | Description |
| --- | --- | --- |
| `--storage sqlite\|redis` | `sqlite` | Event store backend |
| `--sqlite-path` | none | Required for `--storage sqlite` |
| `--redis-url` | none | Required for `--storage redis` |
| `--min-samples N` | `20` | Cold-start threshold (terminal task count); must be ≥ 1 |
| `--after N` | omitted | Only count events with `sequence > N`; must be ≥ 0; by default scan from the oldest retained event |
| `--json` | off | Print the JSON report; otherwise print a text summary |

Exit codes: `0` success; `2` invalid arguments or missing required options; `3` an explicit `--after` cursor is older than the retained watermark (`EventCursorExpiredError`); `1` other failures.

## Report structure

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

### Top level and window

| Field | Description |
| --- | --- |
| `schema_version` | Currently fixed at `1` |
| `min_samples` | Threshold used for this report |
| `window.after_sequence` | Actual scan start (with `after_sequence=None`, starts one before the oldest retained event) |
| `window.oldest_sequence` / `latest_sequence` | Retained event range at scan time |
| `window.events_scanned` | Number of events consumed |
| `window.partial` | `true` when the start cursor > 0, meaning earlier history may have been pruned |
| `overall` / `by_task_type` / `by_session` / `by_group` | Dimension buckets; unset dimension values land in the `""` key |

### Metric bucket fields

| Field | Description |
| --- | --- |
| `task_count` | Tasks seen in the bucket (including non-terminal) |
| `completed_count` / `failed_count` / `cancelled_count` | Terminal task counts; `terminal_count` is their sum and `sample_size` equals `terminal_count` |
| `tasks_with_retry` / `retry_count` | Tasks that retried and total retry events |
| `success_rate` | `completed_count / (completed_count + failed_count)`; `null` when denominator is 0 or during cold start |
| `retry_rate` | `tasks_with_retry / sample_size`; `null` during cold start |
| `cold_start` | `true` when `sample_size < min_samples` |
| `tokens_in` / `tokens_out` / `total_tokens` | Token totals (`total_tokens = tokens_in + tokens_out`) |
| `api_calls` | Total API calls |
| `estimated_cost` | Total estimated cost (float) |
| `currency` | Single currency string; `""` when none; `"MIXED"` when multiple currencies are mixed |

## Window and cursor semantics

- `after_sequence=None`: starts one position before the oldest retained event; if history was pruned the report still returns with `window.partial=true` instead of raising.
- Explicit `after_sequence`: reads only events with a larger sequence; if the cursor is older than the retained range, raises `EventCursorExpiredError` (CLI exit code `3`) rather than silently jumping to the oldest event.
- Read-only: never changes events, sequences, indexes or consumer offsets; safe to run alongside consumers, event inspection and backups.
- Multiple terminal events for one task (for example after manual retry) count only the last terminal state; cost accumulates `task.cost_reported` to avoid missing retries or late reports.
- An empty event store returns a zero report (`events_scanned=0`, `partial=false`).

## Boundaries and notes

- The report performs deterministic aggregation only; it does not interpret business semantics, alert, or modify tasks or events. Aggregate per-node reports or use an upper platform for cross-node reporting.
- Dimensions are strings from `task_type` / `session_id` / `group`; unset values fall into the empty-string bucket. Avoid high-cardinality random values in these fields.
- `cold_start` only hides rate fields; counts, tokens and cost are still accumulated. The threshold counts terminal tasks, not events.
- Success rate excludes `cancelled`; inspect `cancelled_count` vs `task_count` when cancellation matters.
- Event retention defines the lookback window; export JSON reports or archive events for long-term trends.

:::note

**Related pages:** [Reliable durable events](./event-store.md) · [Evaluation reporting](../concepts/evaluations.md) · [Session dimension](../concepts/session.md) · [API reference](../reference/api-reference.md)

:::

## Notes and best practices

- Make sure durable events are enabled and retained before running `neotask analytics`; the command fails rather than faking an empty report when disabled.
- Scripts should use `--json` and check exit codes `2` / `3` to distinguish usage errors from expired cursors.
- Start with `min_samples=20`, then tune the threshold once samples accumulate.
- Mixed currencies yield `currency="MIXED"`; standardize currency in the business layer or add a currency dimension in the host when you need per-currency totals.
