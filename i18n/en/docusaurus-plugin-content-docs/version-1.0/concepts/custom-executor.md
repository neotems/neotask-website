---
title: "Custom executors"
description: "1.8 execution extension points: TaskExecutor protocol, entry-point registration, constructor and per-task executor_options pass-through; 1.12 executor routing recipe."
slug: /custom-executor
sidebar_label: "Custom executors"
sidebar_position: 11
---

1.8 provides stable executor extension points: plug in a custom executor without modifying the core package and pass host or sandbox options through unchanged. Built-in async / thread / process executor behavior is unchanged.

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
