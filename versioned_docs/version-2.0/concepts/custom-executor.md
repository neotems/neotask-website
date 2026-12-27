---
title: "自定义执行器"
description: "1.8 执行扩展点：TaskExecutor 协议、entry-point 注册、executor_options 构造期与逐任务透传；1.12 执行器路由配方。"
slug: /custom-executor
sidebar_label: "自定义执行器"
sidebar_position: 11
---

1.8 提供稳定的执行器扩展点：无需修改核心包，即可接入自定义执行器，并把宿主或沙箱选项原样透传给执行器。默认的异步 / 线程 / 进程执行器行为不变。

## 功能简介

执行器决定“任务代码在哪里、以什么方式运行”。NeoTask 内置异步、线程、进程与类执行器，并预留统一的 `TaskExecutor` 协议和 `neotask.executors` 注册表，让宿主把远程执行、WebAssembly、沙箱或私有调度器接进同一条任务链路。

| 能力 | 说明 |
| --- | --- |
| 统一协议 | 继承 `TaskExecutor`，实现 `execute()` 或覆盖 `execute_with_progress()` |
| 注册发现 | entry-point `neotask.executors` 惰性发现，或 `get_registry().register()` 进程内注册 |
| 两级选项 | 配置级 `executor_options` 交给工厂构造；任务级 `executor_options` 原样送达每次执行 |
| 核心不解释选项 | NeoTask 只负责存储与透传，不校验沙箱或宿主协议 |
| 上下文能力由执行器决定 | 异步/线程可用 ContextVar（进度、checkpoint、成本、等待等）；进程执行器不传播 |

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

## 工作原理

### 执行器如何被创建

1. 启动或构造 `TaskPool` / `TaskEngine` 时，`ExecutorFactory` 读取 `config.executor_type`：
   - 内置枚举/字符串：`auto`、`async`、`thread`、`process`、`class`；
   - 未识别的字符串：当作 `neotask.executors` 注册表中的自定义执行器名，先触发一次 entry-point 发现，再调用对应工厂。
2. `auto` 的推断顺序：协程函数 → `AsyncExecutor`；带可调用 `execute` 方法的对象 → `ClassExecutor`；其他普通函数 → `ThreadExecutor`。
3. 自定义工厂以 `factory(func, *, options=None, max_workers=None)` 被调用，其 `options` 来自 `config.executor_options`；返回对象必须是 `TaskExecutor` 实例，否则构造阶段报错。
4. 注册名不存在会在构造阶段抛 `ExecutorNotFoundError`，不会运行到任务提交时才发现。

| 内置执行器 | 执行位置 | ContextVar（`current_task` / 进度 / checkpoint / 成本 / 等待） | 适用场景 |
| --- | --- | --- | --- |
| `async` | 当前事件循环 | 可用 | 异步 IO、HTTP 调用、LLM 流式 |
| `thread` | 线程池（默认 10 线程） | 可用（复制上下文） | 阻塞 SDK、同步客户端 |
| `process` | 子进程池 | 不可用，父进程需调用任务级 API | CPU 密集、隔离要求高 |
| `class` | 有 `execute()` 方法的对象 | 取决于对象实现 | 复用带状态的服务对象 |
| 自定义 | 由宿主决定 | 由执行器实现决定 | 沙箱、远程执行、私有调度器 |

### 一次任务执行的调用链

```mermaid
flowchart LR
    A["Worker 取出任务"] --> B["检查执行器与任务级 executor_options"]
    B --> C["绑定执行上下文（当前执行器支持时）"]
    C --> D["executor.execute_with_progress(data, progress_callback, executor_options)"]
    D --> E{"自定义执行器是否覆盖 execute_with_progress？"}
    E -- 是 --> F["执行器自行处理选项与回调"]
    E -- 否 --> G["默认实现回退到 execute(data)"]
    F --> H["返回结果或抛出异常"]
    G --> H
    H --> I["Worker 写入终态 / 重试 / 预算与重试策略"]
```

- 任务级 `executor_options` 在提交时作为任务字段写入存储（JSON，≤ 64 KiB），Worker 取出后原样传给 `execute_with_progress()`；内置执行器忽略该参数。
- 默认的 `execute_with_progress()` 直接回退到 `execute()`，所以最小实现只需覆盖 `execute()`；需要读取选项或上报细粒度进度时再覆盖带选项的版本。
- `shutdown()` 是可选清理钩子：优雅停机时由池统一调用；自定义执行器应在其中关闭内部线程池、连接或沙箱会话。

### 选项与上下文边界

- `config.executor_options` 是构造期选项，只在创建执行器时交给工厂，不随任务存储；任务级 `executor_options` 每次提交单独传递，会随任务落库，不要在两者中放密钥。
- 异步与线程执行器会为每次执行绑定 ContextVar，因此 Handler 内可以使用 `current_task()`、`report_progress()`、`save_checkpoint()`、`report_cost()`、`wait_for_signal()` 等；
- 进程执行器运行在独立进程，无法看到任务上下文，父进程需要用任务级 API（如 `pool.save_checkpoint(task_id, ...)`、`pool.report_cost(task_id, ...)`）代为上报。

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
