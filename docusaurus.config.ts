import type {Config} from '@docusaurus/types';
import type {SidebarItemsGenerator} from '@docusaurus/plugin-content-docs';

const GITHUB = 'https://github.com/neopen/neotask';
const PYPI = 'https://pypi.org/project/neotask/';
const BLOG = 'https://pengline.cn';
const latestVersion: string = require('./versions.json')[0];
const LATEST_DOCS_PATH = `/docs/v${latestVersion}`;
const DOCS_VERSION_SEGMENT = LATEST_DOCS_PATH;
const EN_DOCS_VERSION_SEGMENT = `/en${LATEST_DOCS_PATH}`;

type ReleaseVersions = {
  v1: {version: string; releasedAt: string};
  v2: {version: string; releasedAt: string; basedOn: string};
  contracts: {version: string};
};
const releaseVersions: ReleaseVersions = require('./src/constants/release-versions.json');
const minorOf = (version: string): string => version.split('.').slice(0, 2).join('.');
const RELEASE_TOKENS: Record<string, string> = {
  'v1.version': releaseVersions.v1.version,
  'v1.releasedAt': releaseVersions.v1.releasedAt,
  'v1.minor': minorOf(releaseVersions.v1.version),
  'v2.version': releaseVersions.v2.version,
  'v2.releasedAt': releaseVersions.v2.releasedAt,
  'v2.minor': minorOf(releaseVersions.v2.version),
  'v2.basedOn': releaseVersions.v2.basedOn,
  'contracts.version': releaseVersions.contracts.version,
};
const RELEASE_TOKEN_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

const replaceReleaseTokens = (fileContent: string, filePath: string): string =>
  fileContent.replace(RELEASE_TOKEN_RE, (match, key: string) => {
    const value = RELEASE_TOKENS[key];
    if (value === undefined) {
      throw new Error(`Unknown release token "${match}" in ${filePath}`);
    }
    return value;
  });

const EN_CATEGORY_LABELS: Record<string, string> = {
  开始使用: 'Get started',
  核心概念: 'Core concepts',
  可靠性: 'Reliability',
  参考: 'Reference',
  执行面接入: 'Execution plane integration',
  路线图: 'Roadmap',
};

const sidebarItemsGenerator: SidebarItemsGenerator = async (args) => {
  const items = await args.defaultSidebarItemsGenerator(args);
  if (process.env.DOCUSAURUS_CURRENT_LOCALE !== 'en') return items;
  const translate = (list: any[]): any[] =>
    list.map((item) =>
      item.type === 'category'
        ? {...item, label: EN_CATEGORY_LABELS[item.label] ?? item.label, items: translate(item.items)}
        : item,
    );
  return translate(items);
};

const config: Config = {
  title: 'NeoTask',
  tagline: '轻量级 Python 异步任务队列',
  favicon: 'img/favicon.svg',
  url: 'https://task.helpenx.com',
  baseUrl: '/',
  organizationName: 'neopen',
  projectName: 'neotask-website',
  onBrokenLinks: 'throw',
  markdown: {
    mermaid: true,
    preprocessor: ({fileContent, filePath}: {fileContent: string; filePath: string}) =>
      replaceReleaseTokens(fileContent, filePath),
    parseFrontMatter: async ({
      fileContent,
      filePath,
      defaultParseFrontMatter,
    }: {
      fileContent: string;
      filePath: string;
      defaultParseFrontMatter: (params: {fileContent: string}) => Promise<{
        content: string;
        frontMatter: Record<string, unknown>;
      }>;
    }) => defaultParseFrontMatter({fileContent: replaceReleaseTokens(fileContent, filePath)}),
    hooks: {
      onBrokenMarkdownLinks: 'warn',
    },
  },
  plugins: [
    [
      '@docusaurus/plugin-client-redirects',
      {
        createRedirects(existingPath: string): string[] | undefined {
          for (const segment of [DOCS_VERSION_SEGMENT, EN_DOCS_VERSION_SEGMENT]) {
            if (existingPath === segment || existingPath.startsWith(`${segment}/`)) {
              return [existingPath.replace(segment, segment.replace(`v${latestVersion}`, 'latest'))];
            }
          }
          return undefined;
        },
      },
    ],
  ],
  themes: [
    '@docusaurus/theme-mermaid',
    [
      require.resolve('@easyops-cn/docusaurus-search-local'),
      {
        hashed: 'filename',
        language: ['en', 'zh'],
        indexDocs: true,
        indexBlog: false,
        indexPages: false,
        docsRouteBasePath: 'docs',
        highlightSearchTermsOnTargetPage: true,
        searchResultLimits: 8,
        searchBarShortcut: true,
        searchBarPosition: 'right',
      },
    ],
  ],
  clientModules: [require.resolve('./src/clientModules/mermaidZoom.ts')],
  i18n: {
    defaultLocale: 'zh-Hans',
    locales: ['zh-Hans', 'en'],
    localeConfigs: {
      'zh-Hans': {label: '简体中文', htmlLang: 'zh-CN'},
      en: {label: 'English', htmlLang: 'en'},
    },
  },
  presets: [
    [
      'classic',
      {
        docs: {
          routeBasePath: 'docs',
          sidebarPath: './sidebars.ts',
          lastVersion: latestVersion,
          onlyIncludeVersions: ['2.0', '1.0'],
          versions: {
            '2.0': {
              label: 'v2.x',
              path: 'v2.0',
              badge: true,
              // 2.0.0rc1 预发布中，状态说明由 v2.x 文档总览与路线图明确标注
              banner: 'none',
            },
            '1.0': {
              label: 'v1.x',
              path: 'v1.0',
              badge: true,
              // 1.x 是当前稳定版，不使用默认的“旧版本文档”横幅
              banner: 'none',
            },
          },
          sidebarItemsGenerator,
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      },
    ],
  ],
  themeConfig: {
    image: 'img/og.png',
    mermaid: {
      theme: {light: 'neutral', dark: 'dark'},
      options: {
        flowchart: {wrappingWidth: 320},
      },
    },
    metadata: [
      {name: 'keywords', content: 'Python 任务队列, 异步任务队列, 任务调度器, 定时任务, Cron, asyncio, NeoTask'},
      {name: 'author', content: 'NeoPen'},
      {property: 'og:type', content: 'website'},
    ],
    navbar: {
      title: 'NeoTask',
      logo: {alt: 'NeoTask', src: 'img/logo.svg'},
      items: [
        {to: '/#features', label: '产品能力', position: 'left'},
        {to: '/#performance', label: '性能', position: 'left'},
        {to: `${LATEST_DOCS_PATH}/quickstart`, label: '快速开始', position: 'left'},
        {to: `${LATEST_DOCS_PATH}/`, label: '文档', position: 'left'},
        {
          type: 'dropdown',
          label: '生态',
          position: 'left',
          items: [
            {label: 'HelpenX Hub', href: 'https://helpenx.com/'},
            {label: 'NeoFlow DAG', href: 'https://flow.helpenx.com/'},
			{
              label: 'Shared Contracts',
              href: 'https://contracts.helpenx.com/',
            },
            {label: '技术博客', href: BLOG},
            {label: '更新日志', href: `${GITHUB}/releases`},
            {label: '社区交流', href: `${GITHUB}/discussions`},
            {label: 'PyPI', href: PYPI},
          ],
        },
        {
          type: 'docsVersionDropdown',
          position: 'right',
          dropdownActiveClassDisabled: true,
        },
        {type: 'localeDropdown', position: 'right'},
        {
          href: GITHUB,
          position: 'right',
          className: 'header-github-link',
          'aria-label': 'GitHub repository',
        },
      ],
    },
    footer: {
      style: 'light',
      links: [
        {
          title: '产品',
          items: [
            {label: '产品能力', to: '/#features'},
            {label: '文档中心', to: `${LATEST_DOCS_PATH}/`},
            {label: '更新日志', href: `${GITHUB}/releases`},
            {label: 'PyPI', href: PYPI},
          ],
        },
        {
          title: '文档',
          items: [
            {label: '快速上手', to: `${LATEST_DOCS_PATH}/quickstart`},
            {label: '架构设计', to: `${LATEST_DOCS_PATH}/architecture`},
            {label: 'API 参考', to: `${LATEST_DOCS_PATH}/api-reference`},
            {label: '性能基准', to: `${LATEST_DOCS_PATH}/benchmarks`},
          ],
        },
        {
          title: '社区',
          items: [
            {label: 'GitHub', href: GITHUB},
            {label: 'Issues', href: `${GITHUB}/issues`},
            {label: 'Discussions', href: `${GITHUB}/discussions`},
            {label: '示例代码', href: `${GITHUB}/tree/main/examples`},
          ],
        },
        {
          title: '资源',
          items: [
            {label: '技术博客', href: BLOG},
            {label: 'Apache-2.0 License', href: `${GITHUB}/blob/main/LICENSE`},
            {label: 'Release Notes', href: `${GITHUB}/releases`},
          ],
        },
      ],
      copyright: `© ${new Date().getFullYear()} NeoTask · 由 <a href="${BLOG}" target="_blank" rel="noopener">NeoPen 作者</a> 维护 · 基于 Apache-2.0 许可证开源`,
    },
    prism: {
      theme: require('prism-react-renderer').themes.github,
      darkTheme: require('prism-react-renderer').themes.dracula,
    },
    colorMode: {
      defaultMode: 'light',
      disableSwitch: false,
      respectPrefersColorScheme: true,
    },
  },
};

export default config;
