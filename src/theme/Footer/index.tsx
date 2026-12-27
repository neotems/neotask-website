import React from 'react';
import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import versions from '../../../versions.json';
import releaseVersions from '../../constants/release-versions.json';

const GITHUB = 'https://github.com/neopen/neotask';
const PYPI = 'https://pypi.org/project/neotask/';
const BLOG = 'https://pengline.cn';
const DOCS_PATH = `/docs/v${versions[0]}`;

const copy = {
  'zh-Hans': {
    tagline: (
      <>
        轻量级 Python 异步任务队列。
        <br />
        嵌入你的应用，不需要额外部署中间件。
      </>
    ),
    status: `v${releaseVersions.v1.version} 稳定版 · v${releaseVersions.v2.version} 预发布`,
    columns: [
      {
        title: '产品',
        links: [
          {label: '产品能力', to: '/#features'},
          {label: '文档中心', to: `${DOCS_PATH}/`},
          {label: '更新日志', href: `${GITHUB}/releases`},
          {label: 'PyPI', href: PYPI},
        ],
      },
      {
        title: '文档',
        links: [
          {label: '快速上手', to: `${DOCS_PATH}/quickstart`},
          {label: '架构设计', to: `${DOCS_PATH}/architecture`},
          {label: 'API 参考', to: `${DOCS_PATH}/api-reference`},
          {label: '性能基准', to: `${DOCS_PATH}/benchmarks`},
        ],
      },
      {
        title: '社区',
        links: [
          {label: 'GitHub', href: GITHUB},
          {label: 'Issues', href: `${GITHUB}/issues`},
          {label: 'Discussions', href: `${GITHUB}/discussions`},
          {label: '示例代码', href: `${GITHUB}/tree/main/examples`},
          {label: '联系邮箱', href: 'mailto:neopen.dev@gmail.com'},
        ],
      },
      {
        title: '资源',
        links: [
          {label: '技术博客', href: BLOG},
          {label: 'Apache-2.0 License', href: `${GITHUB}/blob/main/LICENSE`},
          {label: 'Release Notes', href: `${GITHUB}/releases`},
        ],
      },
    ],
    copyright: (
      <>
        © {new Date().getFullYear()} NeoTask · 由{' '}
        <a href={BLOG} target="_blank" rel="noopener noreferrer">
          NeoPen 作者
        </a>{' '}
        维护 · 基于 Apache-2.0 许可证开源
      </>
    ),
  },
  en: {
    tagline: (
      <>
        A lightweight async task queue for Python.
        <br />
        Embed it in your app — no extra middleware to deploy.
      </>
    ),
    status: `v${releaseVersions.v1.version} stable · v${releaseVersions.v2.version} pre-release`,
    columns: [
      {
        title: 'Product',
        links: [
          {label: 'Capabilities', to: '/#features'},
          {label: 'Documentation', to: `${DOCS_PATH}/`},
          {label: 'Changelog', href: `${GITHUB}/releases`},
          {label: 'PyPI', href: PYPI},
        ],
      },
      {
        title: 'Docs',
        links: [
          {label: 'Quickstart', to: `${DOCS_PATH}/quickstart`},
          {label: 'Architecture', to: `${DOCS_PATH}/architecture`},
          {label: 'API reference', to: `${DOCS_PATH}/api-reference`},
          {label: 'Benchmarks', to: `${DOCS_PATH}/benchmarks`},
        ],
      },
      {
        title: 'Community',
        links: [
          {label: 'GitHub', href: GITHUB},
          {label: 'Issues', href: `${GITHUB}/issues`},
          {label: 'Discussions', href: `${GITHUB}/discussions`},
          {label: 'Examples', href: `${GITHUB}/tree/main/examples`},
          {label: 'Contact email', href: 'mailto:neopen.dev@gmail.com'},
        ],
      },
      {
        title: 'Resources',
        links: [
          {label: 'Blog', href: BLOG},
          {label: 'Apache-2.0 License', href: `${GITHUB}/blob/main/LICENSE`},
          {label: 'Release notes', href: `${GITHUB}/releases`},
        ],
      },
    ],
    copyright: (
      <>
        © {new Date().getFullYear()} NeoTask · maintained by{' '}
        <a href={BLOG} target="_blank" rel="noopener noreferrer">
          NeoPen
        </a>{' '}
        · Apache-2.0 licensed
      </>
    ),
  },
};

function BrandMark() {
  return (
    <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#0b1713" />
      <path
        d="M9.5 22.5v-13l13 13v-13"
        fill="none"
        stroke="#2dd4bf"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="24.2" cy="8.6" r="1.8" fill="#b7f171" />
    </svg>
  );
}

export default function Footer(): JSX.Element {
  const {i18n} = useDocusaurusContext();
  const t = i18n.currentLocale === 'en' ? copy.en : copy['zh-Hans'];

  return (
    <footer className="neo-footer">
      <div className="neo-footer__inner">
        <div className="neo-footer__top">
          <div className="neo-footer__brand">
            <Link to="/" className="neo-footer__brandmark">
              <BrandMark />
              <span>NeoTask</span>
            </Link>
            <p className="neo-footer__tagline">{t.tagline}</p>
            <span className="neo-footer__status">
              <span className="neo-footer__dot" />
              {t.status}
            </span>
          </div>
          {t.columns.map((col) => (
            <div className="neo-footer__col" key={col.title}>
              <h3>{col.title}</h3>
              {col.links.map((link) =>
                'to' in link ? (
                  <Link key={link.label} to={link.to}>
                    {link.label}
                  </Link>
                ) : (
                  <a
                    key={link.label}
                    href={link.href}
                    target={link.href.startsWith('http') ? '_blank' : undefined}
                    rel={link.href.startsWith('http') ? 'noopener noreferrer' : undefined}>
                    {link.label}
                  </a>
                ),
              )}
            </div>
          ))}
        </div>
        <div className="neo-footer__bottom">
          <p>{t.copyright}</p>
          <p className="neo-footer__motto">Embedded by design. Observable by default.</p>
        </div>
      </div>
    </footer>
  );
}
