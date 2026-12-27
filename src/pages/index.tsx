import React, {useState} from 'react';
import clsx from 'clsx';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import CodeBlock from '@theme/CodeBlock';
import Heading from '@theme/Heading';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import versions from '../../versions.json';
import releaseVersions from '../constants/release-versions.json';
import styles from './index.module.css';

const {v1: STABLE_RELEASE, v2: PRERELEASE} = releaseVersions;
const DOCS = `/docs/v${versions[0]}`;
const GITHUB = 'https://github.com/neopen/neotask';
const PYPI = 'https://pypi.org/project/neotask/';
const INSTALL = 'pip install neotask';

type IconName =
  | 'bolt'
  | 'clock'
  | 'refresh'
  | 'database'
  | 'lock'
  | 'activity'
  | 'box'
  | 'nodes'
  | 'arrow'
  | 'check'
  | 'copy'
  | 'terminal';

const ICON_PATHS: Record<IconName, string> = {
  bolt: 'M13 2 4.5 13.5H11l-1 8.5 8.5-11.5H12l1-8.5Z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3.5 2',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  database: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  lock: 'M6 11h12v9H6v-9Zm3 0V7a3 3 0 0 1 6 0v4',
  activity: 'M3 12h4l2.5-7 4 14 2.5-7H21',
  box: 'M12 3 3 7.5v9L12 21l9-4.5v-9L12 3Zm0 0v18M3 7.5l9 4.5 9-4.5',
  nodes: 'M5 6h5v5H5V6Zm9 8h5v5h-5v-5ZM10 8.5h4v4M9 11h6',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  check: 'M4 12.5 9 17.5 20 6.5',
  copy: 'M9 9h11v11H9V9ZM5 15H4V4h11v1',
  terminal: 'M4 5h16v14H4V5Zm4 5 3 3-3 3m6 0h4',
};

function Icon({name, className}: {name: IconName; className?: string}): JSX.Element {
  return (
    <svg
      className={className}
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true">
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

const SNIPPETS = {
  'zh-Hans': [
    {
      key: 'instant',
      label: '即时任务',
      title: '提交即执行',
      desc: 'TaskPool 接住每一个可调用对象，自动完成排队、并发、状态记录与结果回传。',
      points: ['同步与异步两种 API', '批量提交与结果聚合', '返回值自动 JSON 序列化'],
      file: 'tasks/instant.py',
      code: `import asyncio
from neotask import TaskPool

async def handle(data):
    await asyncio.sleep(0.1)
    return {"value": data["value"] * 2}

pool = TaskPool(executor=handle)
task_id = pool.submit({"value": 21})

print(pool.wait_for_result(task_id))
# {'value': 42}
pool.shutdown()`,
    },
    {
      key: 'schedule',
      label: '定时调度',
      title: '延时与周期',
      desc: 'TaskScheduler 支持延时执行、Cron 表达式与固定间隔，所有计划持久化到存储层。',
      points: ['Cron / interval / 指定时间', '任务计划落盘可恢复', '暂停、恢复与取消调度'],
      file: 'tasks/schedule.py',
      code: `from neotask import TaskScheduler

scheduler = TaskScheduler(executor=handle)

scheduler.submit_cron(
    data={"scope": "daily"},
    cron_expr="0 9 * * *",
    task_id="report",
)

scheduler.submit_delayed(
    data={"scope": "retry"},
    delay_seconds=30,
    task_id="retry-once",
)

scheduler.start()`,
    },
    {
      key: 'distributed',
      label: '分布式',
      title: '多节点协作',
      desc: '切换 Redis 后端即可横向扩展：队列共享、分布式锁、预取与故障恢复全部生效。',
      points: ['Redis 队列与存储后端', '分布式锁避免重复执行', 'Worker 崩溃后可恢复'],
      file: 'tasks/distributed.py',
      code: `from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig(
    max_workers=8,
    redis_url="redis://127.0.0.1:6379/0",
    enable_distributed_lock=True,
    enable_prefetch=True,
)

pool = TaskPool(executor=handle, config=config)
pool.start()`,
    },
  ],
  en: [
    {
      key: 'instant',
      label: 'Instant tasks',
      title: 'Submit and run',
      desc: 'TaskPool accepts any callable and handles queuing, concurrency, state, and result delivery.',
      points: ['Sync and async APIs', 'Batch submission and aggregation', 'Results serialized as JSON'],
      file: 'tasks/instant.py',
      code: `import asyncio
from neotask import TaskPool

async def handle(data):
    await asyncio.sleep(0.1)
    return {"value": data["value"] * 2}

pool = TaskPool(executor=handle)
task_id = pool.submit({"value": 21})

print(pool.wait_for_result(task_id))
# {'value': 42}
pool.shutdown()`,
    },
    {
      key: 'schedule',
      label: 'Scheduling',
      title: 'Delay and repeat',
      desc: 'TaskScheduler covers delayed runs, Cron expressions, and fixed intervals, persisted to storage.',
      points: ['Cron, interval, or one-off time', 'Persisted plans survive restarts', 'Pause, resume, and cancel'],
      file: 'tasks/schedule.py',
      code: `from neotask import TaskScheduler

scheduler = TaskScheduler(executor=handle)

scheduler.submit_cron(
    data={"scope": "daily"},
    cron_expr="0 9 * * *",
    task_id="report",
)

scheduler.submit_delayed(
    data={"scope": "retry"},
    delay_seconds=30,
    task_id="retry-once",
)

scheduler.start()`,
    },
    {
      key: 'distributed',
      label: 'Distributed',
      title: 'Scale across nodes',
      desc: 'Switch the backend to Redis and scale out: shared queues, locks, prefetch, and recovery.',
      points: ['Redis queue and storage', 'Distributed locks prevent duplicate runs', 'Recover after worker crashes'],
      file: 'tasks/distributed.py',
      code: `from neotask import TaskPool, TaskPoolConfig

config = TaskPoolConfig(
    max_workers=8,
    redis_url="redis://127.0.0.1:6379/0",
    enable_distributed_lock=True,
    enable_prefetch=True,
)

pool = TaskPool(executor=handle, config=config)
pool.start()`,
    },
  ],
};

const COPY = {
  'zh-Hans': {
    announce: `NeoTask v${PRERELEASE.version} 预发布 · NeoFlow 执行面接入`,
    announceLink: '查看升级指南',
    eyebrow: '轻量级 Python 异步任务队列',
    heroA: '把异步任务从',
    heroB: '麻烦事',
    heroC: '变成基础设施',
    lede: '一个 asyncio 原生、开箱即用的任务运行时：排队、并发、定时、持久化、分布式与可观测性，全部收在同一个包里。',
    heroPrimary: '5 分钟上手',
    heroSecondary: '阅读文档',
    facts: ['零外部依赖即可运行', 'SQLite 或 Redis 持久化', 'Apache-2.0 许可证开源'],
    consoleTitle: 'neotask · worker pool',
    consoleLive: '运行中',
    consoleFoot: '12 个 Worker · 队列 0 · 已处理 4,182',
    proof: [
      ['4,241', '任务/秒 吞吐'],
      ['1.1–2.2', 'ms p99 端到端延迟'],
      ['0.471', 'ms SQLite 单次写入'],
      ['0', '必需外部服务'],
    ],
    proofNote: '数据来源官方内置基准（1.2.1 实测），事件存储默认关闭，口径与环境见性能基准页。',
    whyEyebrow: '为什么是 NeoTask',
    whyTitle: '少写胶水代码，多交付业务',
    whyLede: '把调度、并发、重试和状态管理留在库内部，业务代码只关心「做什么」。',
    why: [
      {
        icon: 'bolt' as IconName,
        title: 'asyncio 原生，不是双栈补丁',
        desc: '全链路 async/await 设计，同步函数会被自动包装；需要线程或进程时显式切换执行器，模型一致。',
      },
      {
        icon: 'clock' as IconName,
        title: '即时任务与定时调度统一',
        desc: 'TaskPool 与 TaskScheduler 共享执行模型与存储层，不用为定时任务再引入一套调度服务。',
      },
      {
        icon: 'database' as IconName,
        title: '默认可用，也能真上生产',
        desc: '内存模式零配置启动；切到 SQLite 得到落盘与断点续跑，切到 Redis 得到多节点协作与分布式锁；production() 预设提供生产起点。',
      },
    ],
    featuresEyebrow: '产品能力',
    featuresTitle: '一个运行时，覆盖任务全生命周期',
    featuresLede: '提交、排队、执行、失败、重试、观测——每一段都有明确的行为约定。',
    features: [
      {
        icon: 'nodes' as IconName,
        title: '优先级队列',
        kicker: 'priority queue',
        desc: 'CRITICAL / HIGH / NORMAL / LOW 四级队列按权重出队，支持 PENDING 阶段动态调整优先级。',
        visual: 'priority',
      },
      {
        icon: 'refresh' as IconName,
        title: '重试与退避',
        kicker: 'retry & backoff',
        desc: 'RetryPolicy 支持固定、线性与指数退避和延迟上限；NonRetryableError 零重试零死信，可重试业务失败进入既有重试链路。',
        visual: 'retry',
      },
      {
        icon: 'database' as IconName,
        title: '三种存储后端',
        kicker: 'memory / sqlite / redis',
        desc: '同一套接口切换内存、SQLite 与 Redis。开发追求快，生产追求稳，代码不用改。',
        visual: 'storage',
      },
      {
        icon: 'lock' as IconName,
        title: '分布式锁',
        kicker: 'distributed lock',
        desc: '多 Worker 抢占同一资源时只允许一个执行者，锁带过期与续期，避免重复计费或重复写入。',
        visual: 'lock',
      },
      {
        icon: 'activity' as IconName,
        title: '监控与健康检查',
        kicker: 'metrics & health',
        desc: 'get_metrics() 返回轻量快照，on_metrics() 周期推送；健康检查适配容器探针。',
        visual: 'event',
      },
      {
        icon: 'box' as IconName,
        title: '断点续跑与成本采集',
        kicker: 'checkpoint & cost',
        desc: '长任务定期保存进度，故障后可续跑，并支持历史版本与带原因回退；token、API 调用与耗时按任务维度汇总。',
        visual: 'event',
      },
      {
        icon: 'nodes' as IconName,
        title: '任务依赖与链式提交',
        kicker: 'dependency & chain',
        desc: '父任务成功后再执行子任务；submit_chain 一次提交线性依赖链，可选注入父结果。',
        visual: 'deps',
      },
      {
        icon: 'activity' as IconName,
        title: '智能体嵌入',
        kicker: 'agent embedding',
        desc: 'handler 内读取 current_task()，上报阶段进度，并用 snapshot() 向宿主展示运行态；支持流式消费与预算护栏。',
        visual: 'agent',
      },
      {
        icon: 'refresh' as IconName,
        title: '多任务等待与流式回收',
        kicker: 'wait & stream',
        desc: 'wait_all 按输入顺序返回，wait_any 取首个终态；iter_results_async / as_completed 按完成顺序逐条产出结果视图。',
        visual: 'agent',
      },
      {
        icon: 'activity' as IconName,
        title: '成本预算护栏',
        kicker: 'budget guard',
        desc: '任务级 max_cost / max_tokens 上限，严格超限以 BUDGET_EXCEEDED 终结；执行体内 remaining_budget() 协作止损。',
        visual: 'event',
      },
      {
        icon: 'database' as IconName,
        title: '共享上下文与 Session',
        kicker: 'blackboard & session',
        desc: 'Blackboard 支持 Memory / SQLite / Redis 三后端与 scope / TTL / LRU；session_id 贯穿查询、成本与评估聚合。',
        visual: 'storage',
      },
      {
        icon: 'check' as IconName,
        title: '评估与本地质量报表',
        kicker: 'evals & analytics',
        desc: 'report_evaluation 记录最新评分并透传结果；neotask analytics 只读聚合成功率、重试率与 token 成本。',
        visual: 'event',
      },
      {
        icon: 'box' as IconName,
        title: '自定义执行器',
        kicker: 'custom executor',
        desc: '1.8 执行器协议与 entry-point 注册，不修改核心包即可接入宿主或沙箱执行环境。',
        visual: 'executor',
      },
      {
        icon: 'terminal' as IconName,
        title: '运维与单机多进程',
        kicker: 'operations & multiprocess',
        desc: 'neotask worker 受管启动 control + N worker，配合 diagnose、cluster status 与存储维护。',
        visual: 'ops',
      },
      {
        icon: 'check' as IconName,
        title: '幂等与结构化查询',
        kicker: 'idempotency & query',
        desc: 'idempotency_key 防止重复提交，task_type / batch_id / tags / metadata 支持精确检索与批量清理。',
        visual: 'idempotency',
      },
      {
        icon: 'clock' as IconName,
        title: '持久化事件与人工介入',
        kicker: 'durable events & signals',
        desc: '事件与状态同事务落库、可按位点重放；任务可等待 signal() 唤醒，释放并发槽位。',
        visual: 'events',
      },
    ],
    bentoPriority: ['CRITICAL', 'HIGH', 'NORMAL', 'LOW'],
    retrySteps: ['执行失败', '记录错误', '指数退避', '重新入队', '成功'],
    storageModes: ['memory', 'sqlite', 'redis'],
    eventChips: ['task.created', 'task.started', 'task.completed', 'task.failed', 'task.retry'],
    visualChips: {
      deps: ['depends_on', 'submit_chain', 'parent_trigger'],
      agent: ['current_task()', 'report_progress()', 'snapshot()'],
      executor: ['TaskExecutor', 'executor_options', 'entry-point'],
      ops: ['neotask worker', 'cluster status', 'diagnose'],
      idempotency: ['idempotency_key', 'TaskQuery', 'purge_completed()'],
      events: ['EventStoreConfig', 'wait_for_signal()', 'deadletters'],
    },
    compareEyebrow: '选型对比',
    compareTitle: '什么时候该用 NeoTask',
    compareLede: '如果你的任务不超过 10 万/天、团队只有几个人、又不想维护一堆中间件，它比重型方案更合适。',
    compareCols: ['NeoTask', 'Celery + Redis', '云托管队列'],
    compareRows: [
      ['部署成本', '单进程或单镜像', '需 Redis + Worker', '需云账号与网络'],
      ['异步模型', 'asyncio 原生', '同步 Worker 为主', '取决于供应商'],
      ['定时任务', '内置 Cron 调度', '依赖 beat 进程', '额外计费项'],
      ['持久化', '内存 / SQLite / Redis', '依赖 Broker', '托管'],
      ['断点续跑', '内置 checkpoint', '需自行实现', '通常不支持'],
      ['本地开发', 'pip 安装即跑', '需本地 Redis', '需云端环境'],
      ['最小团队', '1 人可维护', '需要运维投入', '按量付费'],
    ],
    compareNote: '超过 10 万/天或需要跨团队共享平台时，建议评估 Kafka、Temporal 或云队列。',
    useEyebrow: '使用场景',
    useTitle: '它已经在这些地方工作',
    useLede: '只要你需要在请求链路之外执行、重试或按计划执行代码，就是它的用武之地。',
    useCases: [
      {icon: 'box' as IconName, title: '数据采集与清洗', desc: '定时抓取、分页回溯、失败重跑，单机就能跑完整条链路。', tags: ['定时抓取', '失败重跑', '限速']},
      {icon: 'activity' as IconName, title: 'AI 与批处理', desc: '把模型调用拆成任务，记录 token 与耗时，超时与重试统一处理。', tags: ['模型调用', '成本采集', '并发控制']},
      {icon: 'refresh' as IconName, title: '内容与报表生成', desc: '日报、周报、导出文件按计划生成，生成过程不阻塞 Web 请求。', tags: ['Cron', '文件导出', '通知']},
      {icon: 'bolt' as IconName, title: 'Web 后台任务', desc: '注册邮件、图片转码、索引重建丢进队列，接口立即返回。', tags: ['异步解耦', '优先级', '结果回查']},
      {icon: 'nodes' as IconName, title: '多节点爬虫', desc: 'Redis 后端共享队列，分布式锁保证同一 URL 不被重复处理。', tags: ['Redis', '分布式锁', '预取']},
      {icon: 'lock' as IconName, title: '定时对账与同步', desc: '夜间对账、跨系统同步，长任务断点续跑，失败可定位到具体批次。', tags: ['断点续跑', '对账', '审计']},
    ],
    archEyebrow: '架构',
    archTitle: '五层结构，边界清晰',
    archLede: '每层只依赖下一层的接口，可以独立替换或单独使用。',
    archLayers: [
      {index: '05', name: '接入层', desc: 'TaskPool / TaskScheduler 暴露同步、异步与上下文管理器三种用法。', tags: ['sync', 'async', 'context']},
      {index: '04', name: '调度层', desc: '优先级队列、Cron 与延时计划、预取与分布式锁都在这一层决策。', tags: ['priority', 'cron', 'prefetch']},
      {index: '03', name: '执行层', desc: 'Worker 池并发消费，支持协程、线程与进程执行器。', tags: ['workers', 'executors', 'timeout']},
      {index: '02', name: '状态层', desc: '任务状态机、重试策略、断点与成本记录，全部落可查询的记录。', tags: ['lifecycle', 'retry', 'checkpoint']},
      {index: '01', name: '存储层', desc: '内存、SQLite、Redis 三种后端实现同一接口，按需切换。', tags: ['memory', 'sqlite', 'redis']},
    ],
    deployTitle: '三种落地形态',
    deployLink: '部署指南',
    deploy: [
      {tag: '单机脚本', title: '进程内运行', desc: '与业务同进程，适合脚本、小服务与本地开发。'},
      {tag: '单机服务', title: '独立 Worker', desc: 'SQLite 持久化，重启不丢任务，适合中等流量服务。'},
      {tag: '多节点', title: 'Redis 集群', desc: '共享队列与锁，Worker 水平扩展，适合持续高负载。'},
    ],
    benchEyebrow: '性能',
    benchTitle: '先看数字，再看场景',
    benchLede: '以下为官方内置基准在 4 vCPU / 8 GB 环境下的结果（1.2.1 实测，事件存储默认关闭），完整报告见性能基准页。',
    bench: [
      {label: '吞吐', value: '4,241', unit: 'tasks/s', note: '200 并发，5 ms 执行器'},
      {label: 'p99 延迟', value: '1.1–2.2', unit: 'ms', note: '提交到结果回传'},
      {label: 'SQLite 写入', value: '0.471', unit: 'ms', note: '单次状态落盘'},
      {label: '事件总线', value: '0.668', unit: 'ms', note: '单事件端到端分发'},
    ],
    benchLink: '查看完整基准与方法',
    docsEyebrow: '文档',
    docsTitle: '从安装到多节点，一条路径走完',
    docsLede: `文档同时提供版本路径与 latest 别名：/docs/latest/ 始终指向最新文档线（当前 v2.x，${PRERELEASE.version} 预发布），/docs/v1.0/ 保留 ${STABLE_RELEASE.version} 稳定版快照，/docs/v2.0/ 为 2.x 快照；生产使用请固定 /docs/v1.0/。`,
    docsLinks: [
      {cat: '开始', title: '快速开始', desc: '安装、校验与第一个任务', slug: 'quickstart'},
      {cat: '开始', title: '配置参考', desc: '并发、超时、存储与重试参数', slug: 'configuration'},
      {cat: '核心', title: '架构概览', desc: '分层设计与执行模型', slug: 'architecture'},
      {cat: '核心', title: '任务生命周期', desc: '状态流转与事件', slug: 'task-lifecycle'},
      {cat: '核心', title: '等待与信号', desc: '人工审批与外部回调', slug: 'human-in-the-loop'},
      {cat: '核心', title: '分组限流', desc: '并发配额与周期去重', slug: 'group-limits'},
      {cat: '可靠性', title: '可靠持久化事件', desc: '原子写入、重放与死信', slug: 'event-store'},
      {cat: '可靠性', title: '断点续跑', desc: '长任务保存与恢复', slug: 'checkpoint'},
      {cat: '可靠性', title: '监控与健康检查', desc: '指标快照与推送', slug: 'monitoring'},
      {cat: '参考', title: 'API 参考', desc: '公开接口与参数', slug: 'api-reference'},
      {cat: '参考', title: 'Web 操作台', desc: '浏览器查看与操作任务', slug: 'web-console'},
      {cat: '参考', title: '性能基准', desc: '吞吐、延迟与方法', slug: 'benchmarks'},
      {cat: '核心', title: '任务依赖与链式提交', desc: '单父依赖、失败传播与 submit_chain', slug: 'task-dependencies'},
      {cat: '核心', title: '多任务等待与流式回收', desc: 'wait_all / wait_any 与按完成顺序回收结果', slug: 'result-waiting'},
      {cat: '核心', title: '预算护栏', desc: 'max_cost / max_tokens 上限与协作止损', slug: 'budget-guard'},
      {cat: '核心', title: '重试策略', desc: 'fixed / linear / exponential、上限与失败分类', slug: 'retry-policy'},
      {cat: '核心', title: '共享上下文 Blackboard', desc: 'Memory / SQLite / Redis 三后端、scope、TTL 与 LRU', slug: 'blackboard', to: '/docs/v1.0/blackboard'},
      {cat: '核心', title: 'Session 会话维度', desc: 'session_id 贯穿查询、成本与评估聚合', slug: 'session', to: '/docs/v1.0/session'},
      {cat: '核心', title: '评估上报 Evals', desc: 'report_evaluation 与 get_evaluation_summary', slug: 'evaluations', to: '/docs/v1.0/evaluations'},
      {cat: '可靠性', title: '只读质量报表 Analytics', desc: '按 task_type / session / group 聚合成功率与成本', slug: 'analytics', to: '/docs/v1.0/analytics'},
      {cat: '可靠性', title: 'SQLite 组提交', desc: '可选并发事务合并提交与失败重放', slug: 'sqlite-group-commit', to: '/docs/v1.0/sqlite-group-commit'},
      {cat: '开始', title: '验证 / 反思配方', desc: '@with_verifier 组合 checkpoint 回退与重试分类', slug: 'verify-reflect-recipe', to: '/docs/v1.0/verify-reflect-recipe'},
      {cat: '核心', title: '自定义执行器', desc: '执行器协议、注册与选项透传', slug: 'custom-executor'},
      {cat: '参考', title: '任务解释', desc: '队列、依赖阻塞、重试与预算诊断', slug: 'task-explanation'},
    ],
    docsAll: '浏览全部文档',
    faqEyebrow: '常见问题',
    faqTitle: '上手前你可能想问',
    faq: [
      ['NeoTask 和 Celery 有什么区别？', 'NeoTask 面向 asyncio 原生、单进程可跑的场景，内置定时调度、断点续跑与成本采集，不需要先搭 Redis 与 beat。规模上到多节点时再切 Redis 后端。'],
      ['必须安装 Redis 吗？', '不必须。默认内存模式零配置运行，生产可用 SQLite 落盘；只有多节点共享队列时才需要 Redis。'],
      ['支持 Python 3.8 吗？', '不支持。NeoTask 要求 Python ≥ 3.10，已验证 3.10–3.13；基础依赖为 aiosqlite、croniter 与 colorama。'],
      ['进程重启后事件还在吗？', '开启 1.6 持久化事件后，生命周期事件与任务状态同事务落库，SQLite / Redis 重启后可查询与重放；默认关闭，关闭时性能与 1.5 一致。'],
      ['重复提交会创建两个任务吗？', '默认会，每个提交都是一个独立任务。1.7 起可传 idempotency_key：同键同参数只创建一个任务并返回原 task_id，同键不同参数抛幂等冲突。'],
      ['任务失败了会怎样？', '按配置的重试策略自动重试，每次尝试的错误都会写入任务记录；超过重试上限后进入 failed 状态并可查询原因。'],
      ['能跑阻塞函数吗？', '可以。传入普通同步函数会被包装为异步执行器；CPU 密集型或阻塞 IO 建议显式使用 ThreadExecutor 或 ProcessExecutor。'],
      ['父任务成功后如何继续下一步？', '用 depends_on=parent_id 提交子任务，或 submit_chain() 一次提交线性链；子任务在父成功前保持 pending 且不占队列。仅支持单父、线性、同存储，不是 DAG。'],
      ['支持自定义执行器或沙箱吗？', '1.8 提供 TaskExecutor.execute_with_progress() 协议、entry-point 注册与 executor_options 透传；沙箱资源能力由独立伴随组件承载，不在核心包内。'],
    ],
    ctaTitle: '把下一个后台任务交给 NeoTask',
    ctaLede: '安装只需要一条命令，五分钟内你能看到第一个任务的结果。',
    ctaPrimary: '开始阅读文档',
    ctaSecondary: '在 GitHub 查看源码',
    copied: '已复制',
    copy: '复制',
    codeLink: '查看快速开始',
  },
  en: {
    announce: `NeoTask v${PRERELEASE.version} pre-release · NeoFlow execution plane`,
    announceLink: 'Read the upgrade guide',
    eyebrow: 'Lightweight async task queue for Python',
    heroA: 'Turn async work from ',
    heroB: 'a chore',
    heroC: 'into infrastructure',
    lede: 'An asyncio-native task runtime with queuing, concurrency, scheduling, persistence, distribution, and observability in a single package.',
    heroPrimary: 'Start in 5 minutes',
    heroSecondary: 'Read the docs',
    facts: ['Runs with zero external services', 'SQLite or Redis persistence', 'Apache-2.0 licensed'],
    consoleTitle: 'neotask · worker pool',
    consoleLive: 'live',
    consoleFoot: '12 workers · queue 0 · 4,182 processed',
    proof: [
      ['4,241', 'tasks/s throughput'],
      ['1.1–2.2', 'ms p99 end-to-end'],
      ['0.471', 'ms SQLite write'],
      ['0', 'required services'],
    ],
    proofNote: 'Numbers from the official built-in benchmark (measured on 1.2.1; the 1.6 event store is off by default). Environment and method on the benchmarks page.',
    whyEyebrow: 'Why NeoTask',
    whyTitle: 'Less glue code, more product',
    whyLede: 'Scheduling, concurrency, retries, and state live inside the library. Your code only says what to do.',
    why: [
      {
        icon: 'bolt' as IconName,
        title: 'asyncio-native, not bolted on',
        desc: 'The whole path is async/await. Sync functions are wrapped automatically; switch to thread or process executors explicitly when needed.',
      },
      {
        icon: 'clock' as IconName,
        title: 'Instant and scheduled, unified',
        desc: 'TaskPool and TaskScheduler share the same execution model and storage layer, so you do not run a second scheduler service.',
      },
      {
        icon: 'database' as IconName,
        title: 'Works out of the box, scales to production',
        desc: 'Zero-config in-memory mode, SQLite for durability and checkpoints, Redis for multi-node coordination and locks, plus production() presets as a starting point.',
      },
    ],
    featuresEyebrow: 'Capabilities',
    featuresTitle: 'One runtime for the whole task lifecycle',
    featuresLede: 'Submit, queue, execute, fail, retry, observe — every stage has a defined contract.',
    features: [
      {
        icon: 'nodes' as IconName,
        title: 'Priority queue',
        kicker: 'priority queue',
        desc: 'CRITICAL, HIGH, NORMAL, and LOW dequeue by priority, with live priority updates while pending.',
        visual: 'priority',
      },
      {
        icon: 'refresh' as IconName,
        title: 'Retries and backoff',
        kicker: 'retry & backoff',
        desc: 'RetryPolicy covers fixed, linear, and exponential backoff with delay caps; NonRetryableError skips retries, while retryable business failures re-enter the retry path.',
        visual: 'retry',
      },
      {
        icon: 'database' as IconName,
        title: 'Three storage backends',
        kicker: 'memory / sqlite / redis',
        desc: 'Switch between memory, SQLite, and Redis behind one interface. Fast in development, durable in production.',
        visual: 'storage',
      },
      {
        icon: 'lock' as IconName,
        title: 'Distributed locks',
        kicker: 'distributed lock',
        desc: 'Only one worker runs a contended job at a time. Locks expire and renew, preventing duplicate charges or writes.',
        visual: 'lock',
      },
      {
        icon: 'activity' as IconName,
        title: 'Metrics and health checks',
        kicker: 'metrics & health',
        desc: 'get_metrics() returns a lightweight snapshot and on_metrics() pushes periodically; health checks fit container probes.',
        visual: 'event',
      },
      {
        icon: 'box' as IconName,
        title: 'Checkpoints and cost tracking',
        kicker: 'checkpoint & cost',
        desc: 'Long tasks save progress, resume and roll back to earlier versions with a reason. Tokens, API calls, and duration are aggregated per task.',
        visual: 'event',
      },
      {
        icon: 'nodes' as IconName,
        title: 'Dependencies and chains',
        kicker: 'dependency & chain',
        desc: 'Run a child only after its parent succeeds; submit_chain submits a linear chain with optional result injection.',
        visual: 'deps',
      },
      {
        icon: 'activity' as IconName,
        title: 'Agent embedding',
        kicker: 'agent embedding',
        desc: 'Read current_task() in handlers, report stage progress, and expose runtime state to hosts with snapshot(); supports streaming results and budget guards.',
        visual: 'agent',
      },
      {
        icon: 'refresh' as IconName,
        title: 'Multi-task waiting and streaming',
        kicker: 'wait & stream',
        desc: 'wait_all returns in input order, wait_any returns the first terminal task; iter_results_async / as_completed stream result views as tasks finish.',
        visual: 'agent',
      },
      {
        icon: 'activity' as IconName,
        title: 'Cost budget guard',
        kicker: 'budget guard',
        desc: 'Per-task max_cost / max_tokens caps fail with BUDGET_EXCEEDED once strictly exceeded; check remaining_budget() inside handlers to stop early.',
        visual: 'event',
      },
      {
        icon: 'database' as IconName,
        title: 'Shared context and Session',
        kicker: 'blackboard & session',
        desc: 'Blackboard runs on Memory / SQLite / Redis with scope / TTL / LRU; session_id ties queries, cost and evaluation summaries together.',
        visual: 'storage',
      },
      {
        icon: 'check' as IconName,
        title: 'Evals and local quality report',
        kicker: 'evals & analytics',
        desc: 'report_evaluation stores the latest score and exposes it in views; neotask analytics aggregates success rate, retries and token cost read-only.',
        visual: 'event',
      },
      {
        icon: 'box' as IconName,
        title: 'Custom executors',
        kicker: 'custom executor',
        desc: '1.8 executor protocol and entry-point registration bring host or sandbox runtimes in without touching the core.',
        visual: 'executor',
      },
      {
        icon: 'terminal' as IconName,
        title: 'Operations and multiprocessing',
        kicker: 'operations & multiprocess',
        desc: 'neotask worker launches a control plus N workers, with diagnose, cluster status, and storage maintenance.',
        visual: 'ops',
      },
      {
        icon: 'check' as IconName,
        title: 'Idempotency and structured queries',
        kicker: 'idempotency & query',
        desc: 'idempotency_key prevents duplicate submission; task_type / batch_id / tags / metadata power precise queries and purges.',
        visual: 'idempotency',
      },
      {
        icon: 'clock' as IconName,
        title: 'Durable events and signals',
        kicker: 'durable events & signals',
        desc: 'Events commit atomically with state and replay by offset; tasks can wait for signal() while freeing their worker slot.',
        visual: 'events',
      },
    ],
    bentoPriority: ['CRITICAL', 'HIGH', 'NORMAL', 'LOW'],
    retrySteps: ['fail', 'record', 'backoff', 'requeue', 'succeed'],
    storageModes: ['memory', 'sqlite', 'redis'],
    eventChips: ['task.created', 'task.started', 'task.completed', 'task.failed', 'task.retry'],
    visualChips: {
      deps: ['depends_on', 'submit_chain', 'parent_trigger'],
      agent: ['current_task()', 'report_progress()', 'snapshot()'],
      executor: ['TaskExecutor', 'executor_options', 'entry-point'],
      ops: ['neotask worker', 'cluster status', 'diagnose'],
      idempotency: ['idempotency_key', 'TaskQuery', 'purge_completed()'],
      events: ['EventStoreConfig', 'wait_for_signal()', 'deadletters'],
    },
    compareEyebrow: 'Comparison',
    compareTitle: 'When NeoTask fits',
    compareLede: 'If you run under ~100k tasks/day with a small team and no appetite for middleware, it is a better fit than heavy stacks.',
    compareCols: ['NeoTask', 'Celery + Redis', 'Managed queue'],
    compareRows: [
      ['Deployment', 'One process or image', 'Redis plus workers', 'Cloud account and network'],
      ['Async model', 'asyncio-native', 'Mostly sync workers', 'Vendor dependent'],
      ['Scheduling', 'Built-in Cron', 'Separate beat process', 'Separate billing'],
      ['Persistence', 'Memory / SQLite / Redis', 'Broker dependent', 'Managed'],
      ['Checkpoints', 'Built in', 'Build it yourself', 'Usually absent'],
      ['Local dev', 'pip install and run', 'Needs local Redis', 'Needs cloud env'],
      ['Smallest team', 'One maintainer', 'Needs ops effort', 'Pay as you go'],
    ],
    compareNote: 'Past ~100k tasks/day or when multiple teams need a shared platform, evaluate Kafka, Temporal, or a cloud queue.',
    useEyebrow: 'Use cases',
    useTitle: 'Where it already works',
    useLede: 'Any code that should run outside the request path — retried, delayed, or scheduled — is a candidate.',
    useCases: [
      {icon: 'box' as IconName, title: 'Crawling and cleanup', desc: 'Scheduled fetches, pagination backfills, and retries complete on a single host.', tags: ['scheduled', 'retries', 'rate limits']},
      {icon: 'activity' as IconName, title: 'AI and batch work', desc: 'Split model calls into tasks with token and duration accounting, plus unified timeouts.', tags: ['model calls', 'cost tracking', 'concurrency']},
      {icon: 'refresh' as IconName, title: 'Reports and exports', desc: 'Daily and weekly reports build on schedule without blocking web requests.', tags: ['cron', 'exports', 'notifications']},
      {icon: 'bolt' as IconName, title: 'Web background jobs', desc: 'Signup emails, image transcoding, and index rebuilds return instantly at the API edge.', tags: ['decoupling', 'priority', 'status lookup']},
      {icon: 'nodes' as IconName, title: 'Multi-node crawlers', desc: 'A Redis backend shares the queue while locks keep duplicate URLs out.', tags: ['redis', 'locks', 'prefetch']},
      {icon: 'lock' as IconName, title: 'Nightly reconciliation', desc: 'Reconciliation and cross-system sync resume checkpoints and trace failures by batch.', tags: ['checkpoints', 'reconcile', 'audit']},
    ],
    archEyebrow: 'Architecture',
    archTitle: 'Five layers, clear boundaries',
    archLede: 'Each layer depends only on the interface below it and can be replaced or used alone.',
    archLayers: [
      {index: '05', name: 'API layer', desc: 'TaskPool and TaskScheduler expose sync, async, and context-manager usage.', tags: ['sync', 'async', 'context']},
      {index: '04', name: 'Scheduling layer', desc: 'Priority queues, Cron and delayed plans, prefetch, and distributed locks are decided here.', tags: ['priority', 'cron', 'prefetch']},
      {index: '03', name: 'Execution layer', desc: 'Worker pools consume concurrently with coroutine, thread, or process executors.', tags: ['workers', 'executors', 'timeout']},
      {index: '02', name: 'State layer', desc: 'State machines, retry policies, checkpoints, and cost records stay queryable.', tags: ['lifecycle', 'retry', 'checkpoint']},
      {index: '01', name: 'Storage layer', desc: 'Memory, SQLite, and Redis implement one interface and switch on demand.', tags: ['memory', 'sqlite', 'redis']},
    ],
    deployTitle: 'Three deployment shapes',
    deployLink: 'Deployment guide',
    deploy: [
      {tag: 'single script', title: 'In-process', desc: 'Runs beside your app for scripts, small services, and local development.'},
      {tag: 'single service', title: 'Dedicated worker', desc: 'SQLite keeps tasks across restarts; fits moderate traffic services.'},
      {tag: 'multi-node', title: 'Redis cluster', desc: 'Shared queues and locks with horizontally scaled workers for sustained load.'},
    ],
    benchEyebrow: 'Performance',
    benchTitle: 'Numbers first, context second',
    benchLede: 'Official built-in benchmark results on 4 vCPU / 8 GB (measured on 1.2.1 with the event store off by default). The full report lives on the benchmarks page.',
    bench: [
      {label: 'Throughput', value: '4,241', unit: 'tasks/s', note: '200 concurrent, 5 ms executor'},
      {label: 'p99 latency', value: '1.1–2.2', unit: 'ms', note: 'Submit to result delivery'},
      {label: 'SQLite write', value: '0.471', unit: 'ms', note: 'Single state flush'},
      {label: 'Event bus', value: '0.668', unit: 'ms', note: 'Single event end-to-end'},
    ],
    benchLink: 'Read the full benchmark',
    docsEyebrow: 'Documentation',
    docsTitle: 'From install to multi-node, one path',
    docsLede: `Docs offer both version paths and a latest alias: /docs/latest/ always points to the newest documentation line (currently v2.x, with ${PRERELEASE.version} as a pre-release), /docs/v1.0/ keeps the ${STABLE_RELEASE.version} stable snapshot, and /docs/v2.0/ keeps the 2.x snapshot; pin /docs/v1.0/ for production.`,
    docsLinks: [
      {cat: 'Start', title: 'Quickstart', desc: 'Install, verify, first task', slug: 'quickstart'},
      {cat: 'Start', title: 'Configuration', desc: 'Concurrency, timeouts, storage, retries', slug: 'configuration'},
      {cat: 'Core', title: 'Architecture', desc: 'Layers and execution model', slug: 'architecture'},
      {cat: 'Core', title: 'Task lifecycle', desc: 'States and events', slug: 'task-lifecycle'},
      {cat: 'Core', title: 'Waiting & signals', desc: 'Approvals and external callbacks', slug: 'human-in-the-loop'},
      {cat: 'Core', title: 'Group limits', desc: 'Concurrency quotas and slot dedup', slug: 'group-limits'},
      {cat: 'Reliability', title: 'Durable events', desc: 'Atomic writes, replay, dead letters', slug: 'event-store'},
      {cat: 'Reliability', title: 'Checkpoints', desc: 'Save and resume long tasks', slug: 'checkpoint'},
      {cat: 'Reliability', title: 'Monitoring', desc: 'Metric snapshots and pushes', slug: 'monitoring'},
      {cat: 'Reference', title: 'API reference', desc: 'Public interfaces and parameters', slug: 'api-reference'},
      {cat: 'Reference', title: 'Web console', desc: 'Inspect and drive tasks in a browser', slug: 'web-console'},
      {cat: 'Reference', title: 'Benchmarks', desc: 'Throughput, latency, method', slug: 'benchmarks'},
      {cat: 'Core', title: 'Dependencies & chains', desc: 'Single parent, failure propagation, submit_chain', slug: 'task-dependencies'},
      {cat: 'Core', title: 'Waiting & streaming', desc: 'wait_all / wait_any and streaming result views', slug: 'result-waiting'},
      {cat: 'Core', title: 'Budget guard', desc: 'max_cost / max_tokens caps and cooperative stops', slug: 'budget-guard'},
      {cat: 'Core', title: 'RetryPolicy', desc: 'Fixed / linear / exponential, caps and failure classes', slug: 'retry-policy'},
      {cat: 'Core', title: 'Shared context (Blackboard)', desc: 'Memory / SQLite / Redis backends, scopes, TTL and LRU', slug: 'blackboard', to: '/en/docs/v1.0/blackboard'},
      {cat: 'Core', title: 'Session dimension', desc: 'session_id across queries, cost and evaluation summaries', slug: 'session', to: '/en/docs/v1.0/session'},
      {cat: 'Core', title: 'Evaluation reporting (Evals)', desc: 'report_evaluation and get_evaluation_summary', slug: 'evaluations', to: '/en/docs/v1.0/evaluations'},
      {cat: 'Reliability', title: 'Read-only Analytics', desc: 'Success rate and cost by task_type / session / group', slug: 'analytics', to: '/en/docs/v1.0/analytics'},
      {cat: 'Reliability', title: 'SQLite group commit', desc: 'Optional transaction batching and ordered replay', slug: 'sqlite-group-commit', to: '/en/docs/v1.0/sqlite-group-commit'},
      {cat: 'Start', title: 'Verification / reflection recipe', desc: '@with_verifier combining checkpoint rollback and retry classes', slug: 'verify-reflect-recipe', to: '/en/docs/v1.0/verify-reflect-recipe'},
      {cat: 'Core', title: 'Custom executors', desc: 'Executor protocol, registry and option pass-through', slug: 'custom-executor'},
      {cat: 'Reference', title: 'Task explanation', desc: 'Queue, dependency, retry and budget diagnosis', slug: 'task-explanation'},
    ],
    docsAll: 'Browse all docs',
    faqEyebrow: 'FAQ',
    faqTitle: 'Questions before you start',
    faq: [
      ['How is NeoTask different from Celery?', 'NeoTask targets asyncio-native, single-process workloads with built-in scheduling, checkpoints, and cost tracking — no Redis or beat required upfront. Switch to Redis when you need multiple nodes.'],
      ['Do I need Redis?', 'No. The default in-memory mode needs no configuration; SQLite adds durability for production. Redis is only needed for shared queues across nodes.'],
      ['Does it support Python 3.8?', 'No. NeoTask requires Python ≥ 3.10 and is verified on 3.10–3.13, with aiosqlite, croniter, and colorama as base dependencies.'],
      ['Do events survive a restart?', 'With the 1.6 durable event store enabled, lifecycle events and task state commit in one transaction, so SQLite / Redis keep them queryable and replayable after a restart. It is off by default, and performance matches 1.5 when disabled.'],
      ['Can a duplicate submit create two tasks?', 'Yes by default: every submit creates a separate task. Since 1.7 you can pass idempotency_key; the same key and parameters return the original task_id, while different parameters raise an idempotency conflict.'],
      ['What happens when a task fails?', 'It retries per the configured policy. Each attempt and error is recorded; after the retry limit the task enters failed with a queryable reason.'],
      ['Can I run blocking functions?', 'Yes. Plain sync callables are wrapped automatically. For CPU-bound or blocking IO, use ThreadExecutor or ProcessExecutor explicitly.'],
      ['How do I run a step after its parent succeeds?', 'Submit the child with depends_on=parent_id, or use submit_chain() for a linear chain; the child stays pending without a queue slot until the parent succeeds. Single parent, linear, same store — not a DAG.'],
      ['Can I plug in a custom executor or sandbox?', '1.8 provides the TaskExecutor.execute_with_progress() protocol, entry-point registration and executor_options pass-through; sandbox resources belong to an optional companion component, not the core package.'],
    ],
    ctaTitle: 'Hand your next background job to NeoTask',
    ctaLede: 'One command to install. Five minutes to your first result.',
    ctaPrimary: 'Read the docs',
    ctaSecondary: 'View source on GitHub',
    copied: 'Copied',
    copy: 'Copy',
    codeLink: 'Open quickstart',
  },
};

const TASKS = [
  {id: '#a3f1', name: 'generate_image', prio: 'HIGH', prioClass: 'prioHigh' as const, state: 'running', pct: 76},
  {id: '#b91c', name: 'transcode_video', prio: 'NORMAL', prioClass: 'prioNormal' as const, state: 'queued', pct: 0},
  {id: '#7d02', name: 'send_daily_report', prio: 'LOW', prioClass: 'prioLow' as const, state: 'done · 1.2s', pct: 100},
  {id: '#c40e', name: 'crawl_prices', prio: 'NORMAL', prioClass: 'prioNormal' as const, state: 'running', pct: 42},
];

function InstallBox({t}: {t: (typeof COPY)['zh-Hans']}): JSX.Element {
  const [copied, setCopied] = useState(false);
  const onCopy = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(INSTALL).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      });
    }
  };
  return (
    <div className={styles.installBox}>
      <span className={styles.prompt}>$</span>
      <code>{INSTALL}</code>
      <button type="button" className={styles.copyBtn} onClick={onCopy} aria-label={t.copy}>
        <Icon name={copied ? 'check' : 'copy'} className={styles.iconXs} />
        {copied ? t.copied : t.copy}
      </button>
    </div>
  );
}

function Console({t}: {t: (typeof COPY)['zh-Hans']}): JSX.Element {
  return (
    <div className={styles.heroVisual}>
      <div className={styles.consoleGlow} />
      <div className={styles.heroChip + ' ' + styles.chipRedis}>
        <span className={styles.chipDot} />
        redis://queue
      </div>
      <div className={styles.heroChip + ' ' + styles.chipAsync}>
        <span className={styles.chipDot} />
        asyncio
      </div>
      <div className={styles.console}>
        <div className={styles.consoleTop}>
          <span className={styles.consoleDots}>
            <i />
            <i />
            <i />
          </span>
          <span className={styles.consoleTitle}>{t.consoleTitle}</span>
          <span className={styles.consoleLive}>
            <span className={styles.liveDot} />
            {t.consoleLive}
          </span>
        </div>
        <div className={styles.consoleStats}>
          <div>
            <strong>4,182</strong>
            <span>processed</span>
          </div>
          <div>
            <strong>0.471</strong>
            <span>ms write</span>
          </div>
          <div>
            <strong>12</strong>
            <span>workers</span>
          </div>
        </div>
        <div className={styles.taskList}>
          {TASKS.map((task) => (
            <div className={styles.task} key={task.id}>
              <span className={styles.taskId}>{task.id}</span>
              <span className={styles.taskName}>{task.name}</span>
              <span className={clsx(styles.prio, styles[task.prioClass])}>{task.prio}</span>
              <span
                className={clsx(styles.taskState, task.pct === 100 && styles.stateDone)}>
                {task.state}
              </span>
              <span className={styles.taskBar}>
                <i style={{width: `${task.pct}%`}} />
              </span>
            </div>
          ))}
        </div>
        <div className={styles.consoleFoot}>
          <Icon name="terminal" className={styles.iconSm} />
          <span>{t.consoleFoot}</span>
        </div>
      </div>
    </div>
  );
}

function FeatureVisual({kind, t}: {kind: string; t: (typeof COPY)['zh-Hans']}): JSX.Element {
  if (kind === 'priority') {
    return (
      <div className={styles.priorityVisual}>
        {t.bentoPriority.map((label, i) => (
          <div className={styles.prioRow} key={label}>
            <span>{label}</span>
            <i style={{width: `${[96, 78, 56, 32][i]}%`}} />
          </div>
        ))}
      </div>
    );
  }
  if (kind === 'retry') {
    return (
      <div className={styles.miniFlow}>
        {t.retrySteps.map((step, i) => (
          <React.Fragment key={step}>
            <span className={clsx(styles.vnode, i === t.retrySteps.length - 1 && styles.ok)}>{step}</span>
            {i < t.retrySteps.length - 1 && <span className={styles.varrow}>›</span>}
          </React.Fragment>
        ))}
      </div>
    );
  }
  if (kind === 'storage') {
    return (
      <div className={styles.storageVisual}>
        {t.storageModes.map((mode, i) => (
          <span key={mode} className={clsx(styles.vnode, i === 1 && styles.active)}>
            {mode}
          </span>
        ))}
      </div>
    );
  }
  if (kind === 'lock') {
    return (
      <div className={styles.lockVisual}>
        {[
          ['lock:invoice:2026-12-09', 'held'],
          ['lock:crawl:prices', 'waiting'],
          ['lock:export:weekly', 'held'],
        ].map(([name, state]) => (
          <div className={styles.lockRow} key={name}>
            <Icon name="lock" className={styles.iconXs} />
            <code>{name}</code>
            <span className={state === 'held' ? styles.lockHeld : styles.lockWait}>{state}</span>
          </div>
        ))}
      </div>
    );
  }
  const chipMap: Record<string, string[]> = t.visualChips;
  const chips = chipMap[kind];
  if (chips) {
    return (
      <div className={styles.eventChips}>
        {chips.map((chip) => (
          <code key={chip}>{chip}</code>
        ))}
      </div>
    );
  }
  return (
    <div className={styles.eventChips}>
      {t.eventChips.map((event) => (
        <code key={event}>{event}</code>
      ))}
    </div>
  );
}

export default function Home(): JSX.Element {
  const {i18n} = useDocusaurusContext();
  const isZh = i18n.currentLocale === 'zh-Hans';
  const t = COPY[isZh ? 'zh-Hans' : 'en'];
  const snippets = SNIPPETS[isZh ? 'zh-Hans' : 'en'];
  const [activeSnippet, setActiveSnippet] = useState(0);
  const snippet = snippets[activeSnippet];

  return (
    <Layout
      title={isZh ? 'NeoTask · 轻量级 Python 异步任务队列' : 'NeoTask · Lightweight async task queue for Python'}
      description={isZh ? 'asyncio 原生的 Python 任务队列与调度器：即时任务、Cron 定时、持久化、分布式锁、断点续跑与可观测性。' : 'An asyncio-native Python task queue and scheduler: immediate tasks, Cron scheduling, persistence, distributed locks, checkpoints and observability.'}>
      <main className={styles.page}>
        <section className={styles.hero}>
          <div className={styles.heroGridBg} aria-hidden="true" />
          <div className={styles.container}>
            <div className={styles.heroLayout}>
              <div className={styles.heroCopy}>
                <a className={styles.announce} href={`${GITHUB}/releases`}>
                  <span className={styles.announceTag}>NEW</span>
                  {t.announce}
                  <Icon name="arrow" className={styles.iconXs} />
                </a>
                <h1>
                  {t.heroA}<span className={styles.gradText}>{t.heroB}</span>
                  <br />
                  {t.heroC}
                </h1>
                <p className={styles.heroLede}>{t.lede}</p>
                <InstallBox t={t} />
                <div className={styles.heroActions}>
                  <Link className={styles.btnPrimary} to={`${DOCS}/quickstart`}>
                    {t.heroPrimary}
                    <Icon name="arrow" className={styles.iconSm} />
                  </Link>
                  <Link className={styles.btnGhost} to={`${DOCS}/`}>
                    <Icon name="terminal" className={styles.iconSm} />
                    {t.heroSecondary}
                  </Link>
                </div>
                <ul className={styles.heroFacts}>
                  {t.facts.map((fact) => (
                    <li key={fact}>
                      <Icon name="check" className={styles.iconXs} />
                      {fact}
                    </li>
                  ))}
                </ul>
              </div>
              <Console t={t} />
            </div>
          </div>
        </section>

        <section className={styles.proofStrip}>
          <div className={styles.container}>
            <div className={styles.proofGrid}>
              {t.proof.map(([num, label]) => (
                <div key={label} className={styles.proofItem}>
                  <strong className={styles.proofNum}>{num}</strong>
                  <span className={styles.proofLabel}>{label}</span>
                </div>
              ))}
            </div>
            <p className={styles.proofNote}>{t.proofNote}</p>
          </div>
        </section>

        <section className={styles.section}>
          <div className={styles.container}>
            <div className={styles.sectionHead}>
              <span className={styles.eyebrow}>{t.whyEyebrow}</span>
              <h2>{t.whyTitle}</h2>
              <p>{t.whyLede}</p>
            </div>
            <div className={styles.valueGrid}>
              {t.why.map((item) => (
                <article className={styles.valueCard} key={item.title}>
                  <span className={styles.valueIcon}>
                    <Icon name={item.icon} />
                  </span>
                  <h3>{item.title}</h3>
                  <p>{item.desc}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className={styles.sectionTint}>
          <div className={styles.container}>
            <div className={styles.splitHead}>
              <div>
                <span className={styles.eyebrow}>{t.featuresEyebrow}</span>
                <Heading as="h2" id="features">{t.featuresTitle}</Heading>
                <p>{t.featuresLede}</p>
              </div>
              <Link className={styles.textLink} to={`${DOCS}/architecture`}>
                {isZh ? '架构设计' : 'Architecture'}
                <Icon name="arrow" className={styles.iconXs} />
              </Link>
            </div>
            <div className={styles.bento}>
              {t.features.map((feature, i) => (
                <article
                  className={clsx(styles.bentoCard, i % 3 === 0 && styles.bentoWide)}
                  key={feature.title}>
                  <div className={styles.bentoHead}>
                    <span className={styles.bentoIcon}>
                      <Icon name={feature.icon} className={styles.iconSm} />
                    </span>
                    <span className={styles.bentoKicker}>{feature.kicker}</span>
                  </div>
                  <h3>{feature.title}</h3>
                  <p>{feature.desc}</p>
                  <FeatureVisual kind={feature.visual} t={t} />
                </article>
              ))}
            </div>
            <p className={styles.sectionNote}>
              {isZh ? (
                <>
                  需要完整参数与行为约定？参见 <Link to={`${DOCS}/configuration`}>配置参考</Link> 与{' '}
                  <Link to={`${DOCS}/api-reference`}>API 参考</Link>。
                </>
              ) : (
                <>
                  Need the full parameters and behavior contract? See{' '}
                  <Link to={`${DOCS}/configuration`}>Configuration</Link> and{' '}
                  <Link to={`${DOCS}/api-reference`}>API reference</Link>.
                </>
              )}
            </p>
          </div>
        </section>

        <section id="code" className={styles.section}>
          <div className={styles.container}>
            <div className={styles.codeLayout}>
              <div className={styles.codeSide}>
                <span className={styles.eyebrow}>Quickstart</span>
                <h2>{snippet.title}</h2>
                <p>{snippet.desc}</p>
                <div className={styles.codeTabs} role="tablist">
                  {snippets.map((item, i) => (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={i === activeSnippet}
                      key={item.key}
                      className={clsx(styles.codeTab, i === activeSnippet && styles.codeTabActive)}
                      onClick={() => setActiveSnippet(i)}>
                      {item.label}
                    </button>
                  ))}
                </div>
                <ul className={styles.checkList}>
                  {snippet.points.map((point) => (
                    <li key={point}>
                      <Icon name="check" className={styles.iconXs} />
                      {point}
                    </li>
                  ))}
                </ul>
              </div>
              <div className={styles.codeWindow}>
                <div className={styles.codeWindowTop}>
                  <span className={styles.consoleDots}>
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className={styles.codeFile}>{snippet.file}</span>
                </div>
                <div className={styles.codeBody}>
                  <CodeBlock className={styles.codeBlock} language="python">
                    {snippet.code}
                  </CodeBlock>
                </div>
                <div className={styles.codeWindowFoot}>
                  <Link to={`${DOCS}/quickstart`}>
                    {t.codeLink}
                    <Icon name="arrow" className={styles.iconXs} />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className={styles.sectionDark}>
          <div className={styles.container}>
            <div className={styles.sectionHeadDark}>
              <span className={styles.eyebrowDark}>{t.compareEyebrow}</span>
              <h2>{t.compareTitle}</h2>
              <p>{t.compareLede}</p>
            </div>
            <div className={styles.compareWrap}>
              <table className={styles.compareTable}>
                <thead>
                  <tr>
                    <th />
                    {t.compareCols.map((col, i) => (
                      <th key={col} className={i === 0 ? styles.colNeo : undefined}>
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.compareRows.map((row) => (
                    <tr key={row[0]}>
                      {row.map((cell, i) => (
                        <td key={`${row[0]}-${i}`} className={i === 1 ? styles.colNeo : undefined}>
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className={styles.compareNote}>{t.compareNote}</p>
          </div>
        </section>

        <section className={styles.section}>
          <div className={styles.container}>
            <div className={styles.sectionHead}>
              <span className={styles.eyebrow}>{t.useEyebrow}</span>
              <h2>{t.useTitle}</h2>
              <p>{t.useLede}</p>
            </div>
            <div className={styles.useGrid}>
              {t.useCases.map((useCase, i) => (
                <article className={styles.useCard} key={useCase.title}>
                  <span className={styles.useNum}>{String(i + 1).padStart(2, '0')}</span>
                  <span className={styles.valueIcon}>
                    <Icon name={useCase.icon} />
                  </span>
                  <h3>{useCase.title}</h3>
                  <p>{useCase.desc}</p>
                  <div className={styles.useMeta}>
                    {useCase.tags.map((tag) => (
                      <span key={tag}>{tag}</span>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className={styles.sectionTint}>
          <div className={styles.container}>
            <div className={styles.archLayout}>
              <div>
                <span className={styles.eyebrow}>{t.archEyebrow}</span>
                <h2>{t.archTitle}</h2>
                <p>{t.archLede}</p>
                <div className={styles.archDiagram}>
                  {t.archLayers.map((layer) => (
                    <div className={styles.archLayer} key={layer.index}>
                      <span className={styles.archIndex}>{layer.index}</span>
                      <div className={styles.archLayerCopy}>
                        <strong>{layer.name}</strong>
                        <p>{layer.desc}</p>
                        <div className={styles.archTags}>
                          {layer.tags.map((tag, i) => (
                            <span key={tag} className={i === 0 ? styles.tagAccent : undefined}>
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <aside className={styles.deployPanel}>
                <h3>{t.deployTitle}</h3>
                {t.deploy.map((item) => (
                  <div className={styles.deployItem} key={item.title}>
                    <span className={styles.deployTag}>{item.tag}</span>
                    <strong>{item.title}</strong>
                    <p>{item.desc}</p>
                  </div>
                ))}
                <Link className={styles.btnOutline} to={`${DOCS}/deployment`}>
                  {t.deployLink}
                  <Icon name="arrow" className={styles.iconXs} />
                </Link>
              </aside>
            </div>
          </div>
        </section>

        <section className={styles.section}>
          <div className={styles.container}>
            <div className={styles.splitHead}>
              <div>
                <span className={styles.eyebrow}>{t.benchEyebrow}</span>
                <Heading as="h2" id="performance">{t.benchTitle}</Heading>
                <p>{t.benchLede}</p>
              </div>
              <Link className={styles.textLink} to={`${DOCS}/benchmarks`}>
                {t.benchLink}
                <Icon name="arrow" className={styles.iconXs} />
              </Link>
            </div>
            <div className={styles.benchGrid}>
              {t.bench.map((item) => (
                <article className={styles.benchCard} key={item.label}>
                  <span className={styles.benchLabel}>{item.label}</span>
                  <div className={styles.benchMain}>
                    <strong className={styles.benchNum}>{item.value}</strong>
                    <span>{item.unit}</span>
                  </div>
                  <p className={styles.benchNote}>{item.note}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="docs" className={styles.sectionTint}>
          <div className={styles.container}>
            <div className={styles.splitHead}>
              <div>
                <span className={styles.eyebrow}>{t.docsEyebrow}</span>
                <h2>{t.docsTitle}</h2>
                <p>{t.docsLede}</p>
              </div>
              <Link className={styles.textLink} to={`${DOCS}/`}>
                {t.docsAll}
                <Icon name="arrow" className={styles.iconXs} />
              </Link>
            </div>
            <div className={styles.homeDocGrid}>
              {t.docsLinks.map((doc) => (
                <Link
                  className={styles.homeDoc}
                  to={'to' in doc && doc.to ? doc.to : `${DOCS}/${doc.slug}`}
                  key={doc.slug}>
                  <span className={styles.homeDocCat}>{doc.cat}</span>
                  <strong>{doc.title}</strong>
                  <span>{doc.desc}</span>
                </Link>
              ))}
            </div>
          </div>
        </section>

        <section id="faq" className={styles.section}>
          <div className={styles.container}>
            <div className={styles.faqLayout}>
              <div className={styles.faqHead}>
                <span className={styles.eyebrow}>{t.faqEyebrow}</span>
                <h2>{t.faqTitle}</h2>
                <Link className={styles.btnOutline} to={GITHUB + '/discussions'}>
                  GitHub Discussions
                  <Icon name="arrow" className={styles.iconXs} />
                </Link>
              </div>
              <div className={styles.faqList}>
                {t.faq.map(([question, answer]) => (
                  <details className={styles.faqItem} key={question}>
                    <summary>
                      {question}
                      <Icon name="arrow" className={styles.faqIcon} />
                    </summary>
                    <p className={styles.faqAnswer}>{answer}</p>
                  </details>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className={styles.cta}>
          <div className={styles.container}>
            <div className={styles.ctaInner}>
              <div>
                <h2>{t.ctaTitle}</h2>
                <p>{t.ctaLede}</p>
              </div>
              <div className={styles.ctaButtons}>
                <Link className={styles.btnPrimary} to={`${DOCS}/quickstart`}>
                  {t.ctaPrimary}
                  <Icon name="arrow" className={styles.iconSm} />
                </Link>
                <a className={styles.btnGhost} href={GITHUB} target="_blank" rel="noopener noreferrer">
                  {t.ctaSecondary}
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>
    </Layout>
  );
}
