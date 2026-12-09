import type {Config} from '@docusaurus/types';

const config: Config = {
  title: 'Your Product',
  tagline: 'A concise description of what your product helps developers build.',
  favicon: 'img/favicon.svg',
  url: 'https://example.com',
  baseUrl: '/',
  organizationName: 'YOUR_GITHUB_ORG',
  projectName: 'YOUR_REPOSITORY',
  onBrokenLinks: 'throw',
  onBrokenMarkdownLinks: 'warn',
  i18n: {
    defaultLocale: 'en',
    locales: ['en', 'zh-Hans'],
    localeConfigs: {
      en: {label: 'English', htmlLang: 'en'},
      'zh-Hans': {label: '简体中文', htmlLang: 'zh-CN'},
    },
  },
  presets: [
    [
      'classic',
      {
        docs: {
          routeBasePath: 'docs',
          sidebarPath: './sidebars.ts',
          editUrl: 'https://github.com/YOUR_GITHUB_ORG/YOUR_REPOSITORY/tree/main/',
        },
        blog: {
          showReadingTime: true,
          blogTitle: 'Updates',
          blogDescription: 'Product news, releases, and engineering notes.',
        },
        theme: {
          customCss: './src/css/custom.css',
        },
      },
    ],
  ],
  themeConfig: {
    image: 'img/social-card.svg',
    navbar: {
      title: 'Your Product',
      logo: {alt: 'Product mark', src: 'img/logo.svg'},
      items: [
        {to: '/', label: 'Home', position: 'left'},
        {to: '/#products', label: 'Products', position: 'left'},
        {to: '/docs/intro', label: 'Documentation', position: 'left'},
        {to: '/blog', label: 'Blog', position: 'left'},
        {type: 'localeDropdown', position: 'right'},
        {href: 'https://github.com/YOUR_GITHUB_ORG/YOUR_REPOSITORY', position: 'right', className: 'header-github-link', 'aria-label': 'GitHub repository'},
      ],
    },
    footer: {
      style: 'light',
      links: [
        {title: 'Explore', items: [{label: 'Products', to: '/#products'}, {label: 'Documentation', to: '/docs/intro'}]},
        {title: 'Community', items: [{label: 'GitHub', href: 'https://github.com'}, {label: 'Discussions', href: 'https://github.com'}]},
      ],
      copyright: 'Copyright © ' + new Date().getFullYear() + ' Your Product. Built for developers.',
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
