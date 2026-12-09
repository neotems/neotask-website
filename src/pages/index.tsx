import React from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import styles from './index.module.css';

const copy = {
  'zh-Hans': {
    eyebrow: '面向开发者的开源工具',
    titleA: '把复杂技术，',
    titleB: '变成简单可靠的产品。',
    intro: '一套模块化工具与清晰的工程实践，帮助开发者更快构建、集成和交付。',
    primary: '快速开始',
    secondary: '查看 GitHub',
    productsTitle: '产品与组件',
    productsIntro: '按需组合，保持每个组件独立、清晰、可扩展。',
    architecture: '简洁的模块化架构',
    architectureText: '通过稳定的接口连接独立组件。每个模块可以单独开发、测试和发布，也可以组合成完整解决方案。',
    step1: '开发者 / 应用',
    step2: '平台与组件',
    step3: '你的产品',
    details: '设计原则',
    principles: [
      ['模块化', '组件职责清晰，可独立采用与演进。'],
      ['契约优先', '通过明确接口降低模块间耦合。'],
      ['开发者优先', '文档、示例与工具围绕真实开发流程设计。'],
    ],
    docsTitle: '从这里开始',
    docsText: '安装、快速上手、架构说明与 API 参考集中在文档中。',
    docsButton: '阅读文档',
    githubButton: '查看源代码',
  },
  en: {
    eyebrow: 'Open tools for developers',
    titleA: 'Make complex technology',
    titleB: 'simple and dependable.',
    intro: 'Modular tools and practical engineering patterns to help you build, integrate, and ship faster.',
    primary: 'Get started',
    secondary: 'View on GitHub',
    productsTitle: 'Products & components',
    productsIntro: 'Combine what you need. Keep every component focused and extensible.',
    architecture: 'A simple modular architecture',
    architectureText: 'Independent components connect through stable interfaces. Each module can be developed, tested, and released on its own—or composed into a complete solution.',
    step1: 'Developers / Apps',
    step2: 'Platform & components',
    step3: 'Your product',
    details: 'Design principles',
    principles: [
      ['Modular', 'Clear responsibilities; adopt and evolve components independently.'],
      ['Contract-first', 'Explicit interfaces reduce coupling between modules.'],
      ['Developer-first', 'Docs, examples, and tools follow real developer workflows.'],
    ],
    docsTitle: 'Start building',
    docsText: 'Installation, quickstarts, architecture guides, and API references live in the documentation.',
    docsButton: 'Read documentation',
    githubButton: 'Explore source',
  },
};

const products = [
  {name: 'Module One', desc: 'Task execution engine', icon: '◈', tone: 'blue', href: '/docs/intro'},
  {name: 'Module Two', desc: 'Workflow orchestration', icon: '⌘', tone: 'green', href: '/docs/intro'},
  {name: 'Module Three', desc: 'Content planning', icon: '◇', tone: 'violet', href: '/docs/intro'},
  {name: 'Module Four', desc: 'Generation toolkit', icon: '▶', tone: 'orange', href: '/docs/intro'},
];

export default function Home(): JSX.Element {
  const {i18n} = useDocusaurusContext();
  const t = copy[i18n.currentLocale === 'zh-Hans' ? 'zh-Hans' : 'en'];
  return (
    <Layout title="Home" description="A modern, minimal developer product website template.">
      <main>
        <section className={styles.hero}>
          <div className={styles.heroCopy}>
            <span className={styles.eyebrow}>{t.eyebrow}</span>
            <h1>{t.titleA}<br/><span>{t.titleB}</span></h1>
            <p>{t.intro}</p>
            <div className={styles.actions}>
              <Link className="button button--primary button--lg" to="/docs/intro">{t.primary} <span aria-hidden>→</span></Link>
              <a className="button button--secondary button--lg" href="https://github.com">◉ {t.secondary}</a>
            </div>
          </div>
          <div className={styles.heroVisual} aria-label="Abstract modular platform illustration">
            <div className={styles.glow}/>
            <div className={styles.platform}>
              <div className={styles.platformTop}>✳</div>
              <div className={styles.platformLayer}/>
              <div className={styles.platformLayer}/>
              <div className={styles.platformLayer}/>
            </div>
            <span className={`${styles.floatTag} ${styles.tagOne}`}>Workflow</span>
            <span className={`${styles.floatTag} ${styles.tagTwo}`}>Execution</span>
            <span className={`${styles.floatTag} ${styles.tagThree}`}>Integration</span>
          </div>
        </section>

        <section id="products" className={styles.section}>
          <div className={styles.sectionHeading}>
            <h2>{t.productsTitle}</h2>
            <p>{t.productsIntro}</p>
          </div>
          <div className={styles.productGrid}>
            {products.map((p) => (
              <Link key={p.name} to={p.href} className={styles.productCard}>
                <span className={`${styles.productIcon} ${styles[p.tone]}`}>{p.icon}</span>
                <strong>{p.name}</strong>
                <span className={styles.productDesc}>{p.desc}</span>
                <span className={styles.cardArrow}>↗</span>
              </Link>
            ))}
          </div>
        </section>

        <section className={styles.architecture}>
          <div className={styles.architectureText}>
            <span className={styles.eyebrow}>{t.details}</span>
            <h2>{t.architecture}</h2>
            <p>{t.architectureText}</p>
            <ul className={styles.principles}>
              {t.principles.map(([title, desc]) => <li key={title}><span className={styles.check}>✓</span><span><strong>{title}</strong><small>{desc}</small></span></li>)}
            </ul>
          </div>
          <div className={styles.architectureDiagram}>
            <div className={styles.diagramNode}>{t.step1}</div>
            <span className={styles.diagramArrow}>→</span>
            <div className={`${styles.diagramNode} ${styles.diagramCore}`}><b>✳</b><strong>Your Platform</strong></div>
            <span className={styles.diagramArrow}>→</span>
            <div className={styles.diagramNode}>{t.step3}</div>
          </div>
        </section>

        <section className={styles.docsCta}>
          <div><span className={styles.eyebrow}>Documentation</span><h2>{t.docsTitle}</h2><p>{t.docsText}</p></div>
          <div className={styles.actions}>
            <Link className="button button--primary" to="/docs/intro">{t.docsButton} →</Link>
            <a className="button button--secondary" href="https://github.com">{t.githubButton}</a>
          </div>
        </section>
      </main>
    </Layout>
  );
}
