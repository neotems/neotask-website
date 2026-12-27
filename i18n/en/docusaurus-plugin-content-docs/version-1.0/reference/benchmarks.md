---
title: "Benchmarks"
description: "Measured v1.2.1 data for submission, completion, prefetch, batching and SQLite boundaries, 1.6 persistent event overhead, 1.12–1.14 wait/write-path optimizations and SQLite group commit benchmarks, and the current version scope and reproduction steps."
slug: /benchmarks
sidebar_label: "Benchmarks"
sidebar_position: 2
---

The figures below were measured with the official NeoTask 1.2.1 benchmark scripts and stress suite, with the separately measured overhead of 1.6 persistent events added. They are meant to show relative trends and the effect of configuration, not to serve as a performance promise. Numbers vary with CPU, Python version, storage backend and sidecar components, so re-measure with the same method on your own target environment.

:::note

**Version scope:** the data in the main tables was collected on 1.2.1 (2026-11-22), running on Python 3.13. 1.2.1 fixed prefetch empty-queue backoff, in-memory queue batch write/remove, blocking metric sampling and Redis batch reads, so the throughput and latency figures are not directly comparable with 1.0.x. The [persistent event overhead](#persistent-events) was collected separately from the 1.6.0 acceptance run (2026-12-08) and uses a different task scale and A/B method.

**Current version:** the latest stable release is {{v1.version}}. The main tables below still use the 1.2.1 baseline; 1.8 completion-path copy governance, 1.9 scheduler A/B figures, 1.12 write-path and event-dispatch optimizations, 1.13 waiting and streaming results, and 1.14 SQLite group commit are recorded in [incremental measurements for 1.12–1.14](#v112-v114) and their release notes. After upgrading, re-measure in your target environment with `neotask --benchmark` or the repository benchmark scripts.

:::



| Metric | Result | Detail |
| --- | --- | --- |
| Prefetch throughput | 4,241 tasks/s | 2,000 noop tasks, concurrency 10, prefetch_size=20; after the v1.2.1 empty-queue backoff fix. |
| Sparse latency | 1.1–2.2 ms | Prefetch off, one task after 1s idle, 8 samples; with prefetch on it is 12.2–26.2 ms. |
| Queue batch push | 0.471 ms | Push 1,000 items into a 10,000-item in-memory queue; about 2.12M items/s. |
| Batch remove | 0.668 ms | Remove 1,000 items from an 11,000-item queue; lazy tombstones replace heap rebuilds. |



## Test environment



| Item | Configuration |
| --- | --- |
| CPU | Intel Core i7, 4 cores / 8 threads |
| Memory | 16 GB |
| OS | Windows 10 19045, 64-bit |
| Python | 3.13 |
| Storage | memory (micro and prefetch suites); SQLite / Redis (historical storage comparison) |
| Side components | metrics, health check, reporter, reclaimer, heartbeat, dead letter disabled per suite |



The micro-benchmarks, the prefetch suite and the cross-storage comparison are three independent measurements taken with different methods; they cannot be merged or compared directly. All numbers come from a single developer machine, with sidecar components disabled per suite.

## Measurement method {#method}

| Metric | Definition |
| --- | --- |
| Completion throughput | 2,000 noop tasks at concurrency 10, from submission until all complete; one run with prefetch on and one with prefetch off |
| Sparse task latency | Submit a single task after 1 idle second, 8 times in a row, recording end-to-end latency |
| Queue micro-benchmark | Batch write, batch remove, peek and invariant validation on the in-memory priority queue |
| Cross-storage end to end | One submission-to-completion run each on Memory / SQLite / Redis; scale and concurrency are given in the table |

The prefetch core benchmark (throughput) and sparse latency (single-task response) measure opposite goals: prefetch trades batch dequeue for throughput, at the cost of the fixed latency introduced by the coalescing window. Confirm the method and configuration before comparing.

:::warning

**Two sides of prefetch:** under the same parameters, completion throughput with prefetch on is 4,241 tasks/s and 3,156 tasks/s with prefetch off; but the latency of a single task after idle rises from 1.1–2.2 ms to 12.2–26.2 ms. 1.2.1 fixed exponential backoff on empty queues, so sparse tasks no longer see worst-case 500 ms latency, but the 10 ms prefetch coalescing window still applies.

:::

## Scheduling and execution overhead



| Operation | Scale | Config | Result | Note |
| --- | --- | --- | --- | --- |
| Batch push | 10,000 + 1,000 | memory | 0.471 ms | about 2.12M items/s |
| Batch remove | 11,000 - 1,000 | memory | 0.668 ms | about 1.5M ops/s |
| Pop all + validate | 10,000 | memory | no duplicates or leaks | invariants hold |
| peek(5) | 10,000 | memory | 0.008 ms | heapq.nsmallest |
| Regression | unit + integration | v1.2.1 | 538 / 87 passed | 12 / 1 skipped |



Batch write and removal on the in-memory queue have moved from full heap rebuilds to incremental maintenance with lazy tombstones: writing 1,000 tasks at once into a 10,000-task queue takes about 0.471 ms (about 2.12M tasks/s), and batch removal of 1,000 tasks takes about 0.668 ms. The invariant test that pops everything and validates it confirms there are no duplicates and no tombstone leaks; `peek(5)` on a 10,000-task queue takes 0.008 ms. The complete 1.2.1 regression is 538 passed / 12 skipped unit tests and 87 passed / 1 skipped integration tests.

## Prefetch and completion throughput

2,000 noop tasks with 10 workers, comparing prefetch off against `prefetch_size=20`. Prefetch moves tasks from the shared queue to local queues in batches, raising throughput by about 34%, but single-task P50 rises from 1.20 ms to 11.24 ms.



**Completion throughput**

*Completion throughput · 2,000 noop tasks, 10 workers (linear scale)*

| Configuration | Result |
| --- | --- |
| Prefetch off | █████████ 3,156/s |
| Prefetch 20 | ████████████ 4,241/s |

*Prefetch off 3,156 tasks/s; prefetch 20 gives 4,241 tasks/s on the same machine and parameters.*




| Config | Completion | P50 | P95 |
| --- | --- | --- | --- |
| Prefetch off | 3,156/s | 1.20 ms | 3.07 ms |
| Prefetch 20 | 4,241/s | 11.24 ms | 15.14 ms |



The throughput bottleneck lies in lifecycle transitions, state persistence and event dispatch, not in the executor itself; simply adding workers cannot break through this ceiling. When task bodies have IO waits or run for longer, the batch gain from prefetch is more obvious; for pure micro-tasks that demand low latency, turning prefetch off is the better fit.

## Sparse task latency

Submit a single task after 1 idle second to simulate a low-frequency event trigger. With prefetch off, end-to-end latency is 1.1–2.2 ms; with prefetch on it is 12.2–26.2 ms, mostly from the prefetcher's coalescing window.



**Sparse task latency**

*Sparse end-to-end latency · one task after 1s idle (shorter is better)*

| Configuration | Result |
| --- | --- |
| Prefetch off | █ ≤ 2.2 ms |
| Prefetch on | ████████████ ≤ 26.2 ms |

*Prefetch off 1.1–2.2 ms; prefetch on 12.2–26.2 ms. The 10ms coalescing window trades latency for throughput; disable prefetch for sub-10ms tasks.*



Latency-sensitive scenarios (such as a background action triggered by an interactive request) should disable prefetch or reduce `prefetch_size`; batch, collection and transcoding tasks can keep the default prefetch. See [Prefetch mechanism](../reliability/prefetch.md) for the trade-off between the two.

## Sustained and burst load

Covers four boundary categories: sparse submission, prefetch empty-queue wakeup, batch cancellation and a full queue. The empty-queue backoff fix and lazy tombstones are the main changes in this 1.2.1 round.



| Scenario | Scale | Config | Result | Note |
| --- | --- | --- | --- | --- |
| Sparse · prefetch off | 8 samples | 1s idle | 1.1–2.2 ms | recommended for low latency |
| Sparse · prefetch on | 8 samples | 1s idle | 12.2–26.2 ms | includes 10ms coalescing |
| Empty-queue wakeup | continuous | v1.2.1 | no 0.5s backoff | P0 fix |
| Batch cancel | 1,000 | memory | 0.668 ms | lazy tombstones |
| Queue full | 10,000 | all backends | False / QueueFullError | consistent semantics |



:::note

Regression: 538 unit tests passed / 12 skipped; 87 integration tests passed / 1 skipped. One timing-sensitive test is flaky under full concurrency and passes alone. Empty-queue wakeup no longer stacks a 0.5 s backoff, which is the direct cause of sparse task latency dropping from hundreds of milliseconds to the millisecond range; when the queue is full, all three backends return `False` or `QueueFullError`, with consistent semantics.

:::

## Cross-storage comparison

The same business path end to end on three backends: Memory 2,000 tasks, SQLite and Redis 1,000 tasks each. The scale differs, so look only at the order of magnitude and the relative P50 gap.



| Mode | Workers | Outcome | Details |
| --- | --- | --- | --- |
| End-to-end · Memory | 10 | 4,761 tasks/s, p50 297 ms | Scale: 2,000 · Elapsed: 0.42 s |
| End-to-end · SQLite | 4 | 519 tasks/s, p50 1,036 ms | Scale: 1,000 · Elapsed: 1.93 s |
| End-to-end · Redis | 4 | 232 tasks/s, p50 2,547 ms | Scale: 1,000 · Elapsed: 4.31 s |



Memory uses an in-process queue at 4,761 tasks/s; SQLite is constrained by serial single-file writes at 519 tasks/s; Redis is affected by network round trips and serialization at 232 tasks/s. SQLite suits single-machine persistence and low-frequency writes; switch to Redis when you need multi-node sharing or higher concurrency. Always validate in a staging environment before migrating between backends, and note the acceptable loss window for tasks and events.

## Event bus and wakeup

The event bus delivers lifecycle events to subscribers asynchronously. Since 1.2, events with no subscribers are no longer enqueued, reducing idle work; when a bounded queue is full, new events are dropped and counted, and callbacks slower than the threshold log a warning.



| Capability | Config | Behavior |
| --- | --- | --- |
| Unsubscribed events | since v1.2 | not enqueued, less idle work |
| Bounded queue | event_queue_max_size | drops new events and counts when full |
| Slow handler warning | event_slow_handler_threshold=1.0s | warns without blocking tasks |
| Periodic snapshot | on_metrics(interval=1.0) | counts and queue depth without loading tasks |
| Terminal cleanup | enabled by default | removes SUCCESS/FAILED/CANCELLED by ttl |



When complete auditing is required, keep the event queue unbounded and move time-consuming callbacks out of the event loop; in production, set `event_queue_max_size` and monitor `dropped_events`. For periodic monitoring, prefer pushing snapshots with `on_metrics()` instead of subscribing to events for each metric separately.

## Persistent event overhead (1.6) {#persistent-events}

The reliable events in 1.6 write additional event rows within the same transaction. The official acceptance run used 300 tasks and 3 interleaved A/B rounds (events on / off executed alternately) and took the median, measuring the end-to-end cost once events are explicitly enabled:

| Backend | Events off | Events on | Factor |
| --- | --- | --- | --- |
| Memory | 0.13 s | 0.17 s | 1.28× |
| SQLite | 1.14 s | 2.14 s | 1.87× |
| Redis | 0.74 s | 0.84 s | 1.14× |

SQLite shows the largest increase: each task adds on average 3 lifecycle events plus their indexes, and writes are already serial. Redis embeds the event write in the same Lua script, so the number of round trips is unchanged and the cost rises only slightly. Integrity under burst load was measured separately: with events enabled on SQLite, a single round of 1,500 tasks produced 4,500 events, and a consumer read sequences 1..4500 continuously with no gaps, lag=0 and no dead letters.

:::note

**This is the cost of explicitly enabling events, not a default.** The 1.6 event store is disabled by default, and performance with it disabled matches 1.5.x. Enable it only when you need replay, auditing or compensation; for single-machine SQLite deployments, budget roughly 2× the completion time from the table above.

:::

For configuration fields and capacity limits see [Reliable persistent events](../reliability/event-store.md); when re-measuring, keep the same task scale, event toggle and consumer state.

## Incremental measurements for 1.12–1.14 {#v112-v114}

The numbers below come from acceptance and interleaved A/B runs for each release. They use a different methodology from the main tables and are only meant to show relative changes between versions.

### 1.12 write path and event dispatch

| Change | Effect |
| --- | --- |
| Batched event dispatch and inline sync callbacks | Single async subscriber throughput goes from about 16.5k to 224k events/s |
| SQLite create and enqueue merged into one transaction | Sequential-submit throughput +25%–50%, p50 latency 12.7 → 8.5 ms |
| Empty-queue prefetch without backoff, lazy deletion in the memory queue | Fewer spurious wakeups and no full heap rebuild on bulk cancellation |
| Single `MGET` per state on Redis, psutil sampling moved off the event loop | Fewer round trips and less event-loop blocking from metric sampling |

A SQLite write-path profile shows writes take about 50% of wall time; a B=16 merged-transaction model is projected to lift throughput by 39%–41%; 1.12 does not implement group commit (1.14 C4b implements it as an optional, off-by-default feature — see below). `production("sqlite")` does not lower concurrency automatically — lower `worker_concurrency` manually for high-concurrency writes or switch to Redis; `submit_many` reduces transactions (900→601) but raised p95 latency from 49ms to 2570ms in the profile, so use it cautiously in latency-sensitive scenarios; `durable_events=True` roughly halves SQLite throughput (100.9→48.9/s).

### 1.13 waiting and streaming results

Streaming wait benchmark (1,000 tasks, 8 workers, median of 3 rounds, memory):

| Mode | Median throughput | Median elapsed |
| --- | --- | --- |
| `wait_all` | 4,449.61 tasks/s | 0.225 s |
| `iter_results_async` | 4,445.00 tasks/s | 0.225 s |
| `as_completed` | 4,359.59 tasks/s | 0.229 s |

Streaming entry points are in the same tier as `wait_all` (within noise), with no extra polling overhead.

Interleaved A/B against 1.12.0 (6 rounds, direction alternated per round, 2,000 noop tasks, 10 workers, memory):

| Metric | 1.12.0 median | 1.13.0 median | Paired ratio median | Conclusion |
| --- | --- | --- | --- | --- |
| Completion throughput | 4,541.98 tasks/s | 4,790.36 tasks/s | 1.082× | No regression |
| `wait_all` over 2,000 already-terminal tasks | 58.39 ms | 43.77 ms | 0.747× | Batch `get_many` works, about 25% faster |

1.13.0 full regression: 1,922 unit / integration / benchmark / manual tests passed, 2 skipped (the 2 skipped Redis cases had no `REDIS_URL`; they pass once set).

### 1.14 SQLite group commit (opt-in, off by default)

Environment: Windows 10 / Python 3.13.15 / SQLite 3.50.4, WAL + `synchronous=NORMAL`. Method: median of 3 interleaved A/B rounds, noop handler, per-task `submit_async`, 300 tasks, 16 workers, 8 concurrent submit coroutines, `max_batch=16`, `window_ms=1.0`.

| Metric | Default (off) | Group commit (on) | Change |
| --- | ---: | ---: | ---: |
| Throughput (tasks/s) | 215.70 | 304.16 | **+41.01%** |
| p95 completion latency (ms) | 232.47 | 151.68 | **−80.79 ms** |
| Avg transactions per batch | — | 13.37 | — |
| Success rate | 100% | 100% | — |

With durable events enabled (150 tasks / 16 workers / 8 submitters, single round): throughput 119.5 → 151.3 tasks/s (+26.6%). Group commit only reduces commit count without changing SQLite's single-writer boundary; low-concurrency serial submitters may lose the gain to the 1 ms merge window. See [SQLite group commit](../reliability/sqlite-group-commit.md); data in `benchmarks/sqlite_group_commit_ab.json`.

## Choosing a configuration

| Scenario | Recommended configuration | Basis |
| --- | --- | --- |
| Pure compute micro-tasks of tens of microseconds | Match the worker count to CPU cores; prefetch may be on or off | Prefetch at 4,241 and prefetch off at 3,156 tasks/s are in the same order of magnitude; prefetch mainly reduces dequeue overhead |
| Millisecond-scale IO tasks | Keep the default prefetch, start with 16–32 workers | Prefetch dequeues in batches, so the throughput gain is obvious during IO waits |
| Low latency with sparse submission | Disable prefetch or lower `prefetch_size` below 5 | Prefetch off 1.1–2.2 ms, prefetch on 12.2–26.2 ms |
| CPU-intensive tasks | ProcessExecutor, workers no more than physical cores | Async workers share the GIL, so oversubscription only adds switching overhead |
| Single machine, low frequency, must recover after restart | SQLite, single writer | 519 tasks/s, P50 1.0 s; writes are serialized |
| Single host with many concurrent submitters | SQLite + `sqlite_group_commit=True` | 300 tasks/16 workers/8 submitters benchmark: +41.0% throughput, −80.8ms p95; transaction bodies must be replayable |
| Multiple nodes or high-concurrency writes | Redis, a unique `node_id` | Shared queues, locks, heartbeat and reclamation are only available in Redis mode |
| Strict priority ordering | Disable prefetch or lower the batch size | Prefetch takes tasks ahead of time, so a high-priority task submitted later may end up behind already-taken low-priority tasks |
| Event completeness first | Keep the event queue unbounded and make callbacks return quickly | A bounded queue drops events; slow callbacks delay when `task.completed` is observed |
| Event replay / auditing required | `event_store.enabled=True`, budget overhead per backend | SQLite completion time is about 1.87×, Redis about 1.14×, Memory about 1.28× |

See [Configuration reference](../start/configuration.md) for field defaults and scope; see [Best practices](../start/best-practices.md) for complete guidance on executors and concurrency.

## Reproducing the numbers

```bash
# Quick self-test with the built-in 5 ms executor
neotask --benchmark

# Use your own executor
neotask --benchmark --executor my_tasks:handle --tasks 2000 --json

# Full benchmark suite in the repository
git clone https://github.com/neopen/neotask.git
cd neotask
pip install -e ".[dev]"
python tests/benchmark/run_benchmark.py
```

`neotask --benchmark` ships with the PyPI package and defaults to 200 tasks at concurrency 10, which suits quick comparison; the full benchmark scripts live in the repository under `tests/benchmark/`, and the 1.2.1 regression and suite results come from the same environment. When re-measuring, record the CPU, Python version, storage backend and worker count, otherwise the results are not comparable.

## Interpretation boundaries

- The data comes from a single developer laptop (4 cores / 8 threads, 16 GB, Windows 10, Python 3.13) and does not extrapolate to servers or container environments.
- Throughput, sparse latency and the cross-storage comparison use different methods; the three sets of numbers must not be mixed.
- Sidecar components (metrics, health check, reporter, reclaimer, heartbeat, dead letter) are disabled per suite; enabling them lowers throughput.
- 1.2.1 fixed empty-queue exponential backoff and in-memory queue batch write/remove, so sparse task latency and batch-operation numbers are not directly comparable with 1.0.x; historical figures serve only as a trend reference.
- The 1.6 persistent event overhead comes from a separate acceptance method (300 tasks, median of 3 interleaved A/B rounds) and cannot be merged directly with the 2,000 / 1,000 task suites above.
- Latency percentiles come from a single-run scenario and do not represent long-term stability; evaluate sustained and burst load separately.

:::note

**Do not quote absolute values directly for capacity planning.** Re-measure on your own target environment with the same scripts and the same method, and factor the real duration distribution of your business tasks into the evaluation.

:::
