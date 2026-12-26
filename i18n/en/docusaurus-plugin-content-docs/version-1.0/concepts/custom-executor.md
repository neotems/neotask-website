---
title: "Custom executors"
description: "1.8 execution extension points: TaskExecutor protocol, entry-point registration, constructor and per-task executor_options pass-through; 1.12 executor routing recipe."
slug: /custom-executor
sidebar_label: "Custom executors"
sidebar_position: 11
---

1.8 provides stable executor extension points: plug in a custom executor without modifying the core package and pass host or sandbox options through unchanged. Built-in async / thread / process executor behavior is unchanged.

## Overview

Executors decide "where and how task code runs". NeoTask ships built-in async, thread, process and class executors, and reserves a unified `TaskExecutor` protocol plus a `neotask.executors` registry so hosts can plug remote execution, WebAssembly, sandboxes or private schedulers into the same task pipeline.

| Capability | Description |
| --- | --- |
| Unified protocol | Subclass `TaskExecutor` and implement `execute()` or override `execute_with_progress()` |
| Registration and discovery | Lazy discovery via the `neotask.executors` entry-point group, or in-process `get_registry().register()` |
| Two option levels | Configured `executor_options` go to the factory constructor; per-task `executor_options` reach each execution unchanged |
| Core never interprets options | NeoTask only stores and passes them through; sandbox or host protocols are not validated |
| Context availability depends on the executor | Async/thread support ContextVar (progress, checkpoint, cost, waiting and so on); the process executor does not propagate it |

## Use cases

- Plug a host runtime or sandbox protocol (WebAssembly, remote execution, a private scheduler) into the same execution pipeline by implementing `execute_with_progress()`.
- Give stateful service objects a custom construction lifecycle beyond the default `ClassExecutor` wiring.
- Distribute an executor via the `neotask.executors` entry-point so projects share one implementation without touching the core package.

## Executor protocol

Subclass `TaskExecutor` and override `execute_with_progress()` to read per-task options:

```python
from neotask.executor import TaskExecutor, get_registry

class LabelExecutor(TaskExecutor):
    def __init__(self, func, *, options=None, max_workers=None):
        self._func = func
        self.options = options or {}

    async def execute(self, task_data):
        return self._func(task_data)

    async def execute_with_progress(
        self, task_data, progress_callback=None, executor_options=None
    ):
        result = await self.execute(task_data)
        result["executor_options"] = executor_options
        return result

def label_factory(func, *, options=None, max_workers=None):
    return LabelExecutor(func, options=options, max_workers=max_workers)
```

The factory convention is `factory(func, /, *, options=None, max_workers=None) -> TaskExecutor`, where `options` comes from the configured `executor_options`.

## Register and use

In-process registration suits scripts and tests:

```python
from neotask import TaskPool, TaskPoolConfig

get_registry().register("example.label", label_factory)

config = TaskPoolConfig.memory()
config.executor_type = "example.label"       # registered name, not a built-in ExecutorType
config.executor_options = {"env": "example"} # constructor options passed to the factory

with TaskPool(uppercase_handler, config=config) as pool:
    task_id = pool.submit({"value": "hello"}, executor_options={"run": 1})
    print(pool.wait_for_result(task_id, timeout=10))
```

Packages can declare `[project.entry-points."neotask.executors"]` in `pyproject.toml`, discovered by `ExecutorRegistry.discover()` at startup; an unregistered name raises `ExecutorNotFoundError` during factory construction.

## executor_options pass-through

| Entry | Semantics |
| --- | --- |
| `TaskPoolConfig.executor_options` | Opaque constructor options passed unchanged to the executor factory |
| `submit(..., executor_options={...})` | Opaque per-task JSON (≤ 64 KiB), stored with the task and delivered unchanged to `execute_with_progress()` through all three backends and workers |

The core never interprets the options or validates sandbox or host protocols. Every `submit_chain` step accepts `executor_options` too. See `examples/28_custom_executor.py` in the repository.

:::note

**Boundaries:** `executor_options` is persisted with the task; do not store secrets or non-serializable objects. Cross-process isolation, sandboxes and resource quotas belong to a companion component or the host.

:::

Related: [Architecture overview](./architecture.md) · [Configuration reference](../start/configuration.md)

## How it works

### How an executor is created

1. When constructing `TaskPool` / `TaskEngine`, `ExecutorFactory` reads `config.executor_type`:
   - Built-in enum/string: `auto`, `async`, `thread`, `process`, `class`;
   - Unrecognized string: treated as a custom executor name in the `neotask.executors` registry; entry points are discovered once, then the matching factory is called.
2. `auto` resolution order: coroutine function → `AsyncExecutor`; object with a callable `execute` method → `ClassExecutor`; any other plain function → `ThreadExecutor`.
3. Custom factories are called as `factory(func, *, options=None, max_workers=None)`, where `options` comes from `config.executor_options`; the returned object must be a `TaskExecutor` instance or construction fails.
4. An unknown registered name raises `ExecutorNotFoundError` during construction instead of surfacing at submit time.

| Built-in executor | Runs on | ContextVar (`current_task` / progress / checkpoint / cost / waiting) | Fits |
| --- | --- | --- | --- |
| `async` | Current event loop | Available | Async IO, HTTP calls, LLM streaming |
| `thread` | Thread pool (10 threads by default) | Available (contextvars copied) | Blocking SDKs, sync clients |
| `process` | Subprocess pool | Unavailable; the parent process uses task-level APIs | CPU-bound work, isolation boundaries |
| `class` | Object with an `execute()` method | Depends on the implementation | Reusing stateful service objects |
| Custom | Decided by the host | Decided by the executor | Sandboxes, remote execution, private schedulers |

### Call path of a single task

```mermaid
flowchart LR
    A["Worker dequeues task"] --> B["Check executor and per-task executor_options"]
    B --> C["Bind execution context (when supported)"]
    C --> D["executor.execute_with_progress(data, progress_callback, executor_options)"]
    D --> E{"Custom executor overrides execute_with_progress?"}
    E -- Yes --> F["Executor handles options and callbacks itself"]
    E -- No --> G["Default implementation falls back to execute(data)"]
    F --> H["Return result or raise"]
    G --> H
    H --> I["Worker writes terminal state / retry / budget and retry policy"]
```

- Per-task `executor_options` are stored as task fields at submit time (JSON, ≤ 64 KiB) and passed unchanged to `execute_with_progress()` by the worker; built-in executors ignore the argument.
- The default `execute_with_progress()` falls back to `execute()`, so a minimal implementation only overrides `execute()`; override the option-aware version when you need options or finer-grained progress reporting.
- `shutdown()` is an optional cleanup hook called by the pool during graceful shutdown; custom executors should close internal thread pools, connections or sandbox sessions there.

### Option and context boundaries

- `config.executor_options` are constructor-time options handed to the factory only and are not stored with tasks; per-task `executor_options` are passed separately on each submit and persisted with the task, so keep secrets out of both.
- Async and thread executors bind ContextVar for each execution, so handlers can use `current_task()`, `report_progress()`, `save_checkpoint()`, `report_cost()`, `wait_for_signal()` and so on;
- The process executor runs in a separate process without task context; the parent process must report through task-level APIs such as `pool.save_checkpoint(task_id, ...)` and `pool.report_cost(task_id, ...)`.

## Executor routing recipe (1.12) {#executor-routing}

1.12 demonstrates per-task execution strategy selection as an example recipe; the core adds no fields and never interprets `executor_options`:

- Register a routing factory in the `neotask.executors` entry-point group (for example `example.routing`) that dispatches tasks by `executor_options["route"]` to different internal executors, such as `inline` (direct call on the current event loop) and `thread` (an internal `ThreadExecutor` pool that copies contextvars, so `current_task()` remains visible);
- Internal executors are cached as needed and shut down together in `shutdown()`; route keys and stability are decided by the host-registered factory;
- For CPU-bound tasks no routing recipe is needed: set `config.executor_type = "process"` to use the built-in `ProcessExecutor` (no ContextVar propagation; handler and data must be serializable).

See `examples/35_executor_routing.py` in the repository.

## Notes and best practices

- `executor_options` is persisted with the task and passed through all three backends and workers; keep secrets and non-serializable objects out of it.
- Register the name before using it; an unregistered name raises `ExecutorNotFoundError` during factory construction.
- The core never interprets or validates the options; cross-process isolation, sandboxes and resource quotas belong to the host or a companion component.
- Every `submit_chain` step accepts `executor_options`; pass them per step when later steps need different options.
- The 1.12 executor routing recipe is a host-registered factory; the core never interprets `executor_options`, and route keys and stability are the factory's responsibility. Use the built-in `ProcessExecutor` directly for CPU-bound tasks.
