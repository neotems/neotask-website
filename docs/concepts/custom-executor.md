---
title: "自定义执行器"
description: "1.8 执行扩展点：TaskExecutor 协议、entry-point 注册、executor_options 构造期与逐任务透传；1.12 执行器路由配方。"
slug: /custom-executor
sidebar_label: "自定义执行器"
sidebar_position: 11
---

1.8 提供稳定的执行器扩展点：无需修改核心包，即可接入自定义执行器，并把宿主或沙箱选项原样透传给执行器。默认的异步 / 线程 / 进程执行器行为不变。

## 使用场景

- 接入宿主运行时或沙箱协议，例如 WebAssembly、远程执行或私有调度器，通过实现 `execute_with_progress()` 挂到同一执行链路上。
- 让带状态的服务对象复用自定义构造逻辑，超出 `ClassExecutor` 的默认装配方式。
- 在发行版里用 `neotask.executors` entry-point 注册执行器，多个项目共享同一实现而不改核心包。

## 执行器协议

自定义执行器继承 `TaskExecutor`，可覆盖 `execute_with_progress()` 读取逐任务选项：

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

工厂约定为 `factory(func, /, *, options=None, max_workers=None) -> TaskExecutor`，其中 `options` 来自配置的 `executor_options`。

## 注册与使用

进程内注册适合脚本和测试：

```python
from neotask import TaskPool, TaskPoolConfig

get_registry().register("example.label", label_factory)

config = TaskPoolConfig.memory()
config.executor_type = "example.label"      # 使用注册名，而非内置 ExecutorType
config.executor_options = {"env": "example"} # 构造期选项，交给工厂

with TaskPool(uppercase_handler, config=config) as pool:
    task_id = pool.submit({"value": "hello"}, executor_options={"run": 1})
    print(pool.wait_for_result(task_id, timeout=10))
```

发行版中可在 `pyproject.toml` 声明 `[project.entry-points."neotask.executors"]`，启动时由 `ExecutorRegistry.discover()` 发现；未注册的名字会在工厂构造阶段抛 `ExecutorNotFoundError`。

## executor_options 透传

| 入口 | 语义 |
| --- | --- |
| `TaskPoolConfig.executor_options` | 构造期不透明选项，原样传给执行器工厂 |
| `submit(..., executor_options={...})` | 逐任务不透明 JSON（≤ 64 KiB），经 Task、三后端存储与 Worker 原样送达 `execute_with_progress()` |

核心不解释选项内容，也不校验沙箱或宿主协议。`submit_chain` 的每一步同样支持 `executor_options`。完整示例见仓库 `examples/28_custom_executor.py`。

:::note

**边界**：`executor_options` 会随任务落库，不要放密钥或不可序列化对象；需要跨进程隔离、沙箱或资源配额时，由独立伴随组件或宿主负责。

:::

相关：[架构概览](./architecture.md) · [配置参考](../start/configuration.md)

## 执行器路由配方（1.12） {#executor-routing}

1.12 以示例配方演示“逐任务选择执行策略”，核心不新增字段也不解释 `executor_options`：

- 在 `neotask.executors` 注册一个路由工厂（如 `example.routing`），内部按 `executor_options["route"]` 把任务分发到不同内部执行器，例如 `inline`（当前事件循环直接调用）与 `thread`（内部 `ThreadExecutor` 线程池，复制 contextvars，`current_task()` 仍可见）；
- 内部执行器按需缓存并在 `shutdown()` 统一关闭，路由键与稳定性由宿主注册的工厂决定；
- CPU 密集任务无需路由配方，直接把 `config.executor_type = "process"` 使用内置 `ProcessExecutor`（不传 ContextVar，handler 与数据需可序列化）。

完整示例见仓库 `examples/35_executor_routing.py`。

## 注意事项与建议

- `executor_options` 会随任务落库并透传三后端与 Worker，不要写密钥或不可序列化对象。
- 注册名必须先注册再使用；未注册的名字在工厂构造阶段抛 `ExecutorNotFoundError`。
- 核心不解释也不校验选项内容；跨进程隔离、沙箱与资源配额由宿主或伴随组件负责。
- `submit_chain` 的每一步都支持 `executor_options`，若各段不同需逐段传入。
- 1.12 执行器路由只是宿主机加工厂配方，核心不解释 `executor_options`；路由键与稳定性由工厂自行保证，CPU 密集任务直接用内置 `ProcessExecutor` 更简单。
