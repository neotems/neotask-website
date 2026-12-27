---
title: "Progress substeps"
description: "report_progress step/total_steps stages, event payload, persistence and UI rendering."
slug: /progress
sidebar_label: "Progress substeps"
sidebar_position: 10
---

1.10 adds optional stages on top of percentage progress, so long tasks can show `2/3 · inference`. `progress` remains the only authoritative value; `step/total_steps` are display metadata.

## Use cases

- Show staged progress on long tasks with `step` / `total_steps`, such as `2/3 · inference` plus a percentage.
- Render the percentage and current stage in a task detail page, console or host UI.
- Push progress to dashboards or subscribers through the `task.progress` event.

## API

```python
from neotask import report_progress

async def handler(data):
    for step, label in enumerate(("load", "infer", "post"), start=1):
        await report_progress(
            step / 3,
            label,
            step=step,
            total_steps=3,
        )
    return {"ok": True}
```

Thread executors use `report_progress_sync()` with the same signature.

| Argument | Description |
| --- | --- |
| `progress` | 0.0–1.0, the authoritative progress |
| `message` | Optional stage description |
| `step` | Stage index, starting at 1 |
| `total_steps` | Total stage count |

`step` and `total_steps` must be provided together and satisfy `1 <= step <= total_steps`; otherwise `InvalidTaskFieldError` is raised.

## Persistence and events

- Task fields: `progress_step`, `progress_total_steps`; `null` when absent.
- `task.progress` payload: `{progress, message, step, total_steps, timestamp}`.
- Old tasks read the fields as `null`; write throttling is unchanged.
- The task list/detail renders `2/3 · inference`; without stages it falls back to percentage + message.

## Boundaries

- Stages are display metadata only; they do not affect completion, priority or retry decisions.
- The process executor cannot access the ContextVar, so `report_progress()` is unavailable there.
- Related: [task context](../concepts/task-context.md) · [monitoring](../reliability/monitoring.md)

## Notes and best practices

- Provide `step` and `total_steps` together and keep `1 <= step <= total_steps`; otherwise `InvalidTaskFieldError` is raised.
- `progress` remains authoritative and is set to 1.0 on success; stages are display metadata only and never affect retry or priority.
- The process executor cannot access the ContextVar, so `report_progress()` is unavailable; use an async or thread executor.
- Progress writes are throttled and the stage fields are `null` when never reported; do not use them for timing control.
