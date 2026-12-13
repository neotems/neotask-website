import fs from 'node:fs';
import path from 'node:path';

const OLD = 'E:/Projects/neopen/html/task-schedule-manager/docs';
const SITE = path.resolve(process.cwd());

const folders = {
  quickstart: 'start',
  configuration: 'start',
  'best-practices': 'start',
  deployment: 'start',
  integration: 'start',
  architecture: 'concepts',
  'task-lifecycle': 'concepts',
  'task-context': 'concepts',
  'priority-queue': 'concepts',
  'delayed-tasks': 'concepts',
  persistence: 'concepts',
  distributed: 'concepts',
  'failure-recovery': 'reliability',
  checkpoint: 'reliability',
  'cost-tracking': 'reliability',
  'distributed-lock': 'reliability',
  prefetch: 'reliability',
  monitoring: 'reliability',
  troubleshooting: 'reliability',
  'api-reference': 'reference',
  benchmarks: 'reference',
  'developer-guide': 'reference',
  glossary: 'reference',
  roadmap: '',
};

const categories = [
  {id: 'start', label: '开始使用', en: 'Get started', position: 1, description: '安装、配置与生产使用建议。'},
  {id: 'concepts', label: '核心概念', en: 'Core concepts', position: 2, description: '架构、任务状态、任务关联、优先级、延时与存储。'},
  {id: 'reliability', label: '可靠性', en: 'Reliability', position: 3, description: '故障恢复、断点续跑、成本采集、分布式锁、预取与监控。'},
  {id: 'reference', label: '参考', en: 'Reference', position: 4, description: 'API 签名、返回语义、性能基准、开发与术语。'},
];

const placeholders = {
  REPO: 'https://github.com/neopen/neotask',
  ISSUES: 'https://github.com/neopen/neotask/issues',
  DISCUSSIONS: 'https://github.com/neopen/neotask/discussions',
  EXAMPLES: 'https://github.com/neopen/neotask/tree/main/examples',
  PYPI: 'https://pypi.org/project/neotask/',
  BLOG: 'https://pengline.cn',
  EMAIL: 'neopen.dev@gmail.com',
};

const entityMap = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};
function decodeEntities(text) {
  return text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-zA-Z]+);/g, (m, name) => entityMap[name] ?? m);
}

function parseAttrs(raw) {
  const attrs = {};
  const re = /([a-zA-Z-]+)(?:="([^"]*)")?/g;
  let m;
  while ((m = re.exec(raw))) attrs[m[1].toLowerCase()] = m[2] ?? '';
  return attrs;
}

function parse(html) {
  const root = {tag: 'root', attrs: {}, children: []};
  const stack = [root];
  const re = /<(\/?)([a-zA-Z0-9]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  let last = 0;
  let m;
  while ((m = re.exec(html))) {
    const text = html.slice(last, m.index);
    if (text) stack.at(-1).children.push({tag: '#text', text: decodeEntities(text)});
    const tag = m[2].toLowerCase();
    if (m[1] === '/') {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
    } else {
      const node = {tag, attrs: parseAttrs(m[3]), children: []};
      stack.at(-1).children.push(node);
      if (!m[4]) stack.push(node);
    }
    last = re.lastIndex;
  }
  const tail = html.slice(last);
  if (tail) root.children.push({tag: '#text', text: decodeEntities(tail)});
  return root;
}

function rawText(node) {
  if (node.tag === '#text') return node.text;
  return node.children.map(rawText).join('');
}

function escapeProse(text) {
  return text.replace(/\{\{[A-Z0-9_]+\}\}|[<>{}]/g, (m) => {
    if (m.startsWith('{{')) return m;
    if (m === '<') return '&lt;';
    if (m === '>') return '&gt;';
    if (m === '{') return '&#123;';
    return '&#125;';
  });
}

function inline(nodes, ctx) {
  let out = '';
  for (const node of nodes) {
    if (node.tag === '#text') {
      out += escapeProse(node.text.replace(/\s+/g, ' '));
      continue;
    }
    switch (node.tag) {
      case 'strong':
      case 'b':
        out += `**${inline(node.children, ctx).trim()}**`;
        break;
      case 'em':
      case 'i':
        out += `*${inline(node.children, ctx).trim()}*`;
        break;
      case 'code': {
        const codeText = rawText(node).replace(/\s+/g, ' ').trim();
        const fence = codeText.includes('`') ? '``' : '`';
        out += `${fence}${codeText}${fence}`;
        break;
      }
      case 'a': {
        const href = node.attrs.href ?? '';
        out += `[${inline(node.children, ctx).trim()}](${rewriteHref(href, ctx)})`;
        break;
      }
      case 'br':
        out += ' ';
        break;
      default:
        out += inline(node.children, ctx);
    }
  }
  return out.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n');
}

function slugFolder(slug) {
  return folders[slug];
}

function rewriteHref(href, ctx) {
  if (!href) return '';
  if (href.startsWith('#')) return href;
  const docLink = href.match(/^(?:\/en)?\/docs\/([a-z0-9-]+)\.html(#.*)?$/);
  if (docLink) {
    const [, slug, hash = ''] = docLink;
    const targetFolder = slugFolder(slug);
    if (targetFolder === undefined) return href;
    let rel;
    if (targetFolder === ctx.folder) rel = `./${slug}.md`;
    else if (!ctx.folder) rel = `./${targetFolder}/${slug}.md`;
    else if (!targetFolder) rel = `../${slug}.md`;
    else rel = `../${targetFolder}/${slug}.md`;
    return rel + hash;
  }
  return href;
}

function renderCell(nodes, ctx) {
  return inline(nodes, ctx).trim().replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function renderTable(node, ctx) {
  const rows = [];
  const collectRows = (n) => {
    for (const child of n.children) {
      if (child.tag === 'tr') rows.push(child);
      else if (child.tag === 'thead' || child.tag === 'tbody') collectRows(child);
    }
  };
  collectRows(node);
  if (!rows.length) return '';
  const grid = rows.map((tr) =>
    tr.children.filter((c) => c.tag === 'td' || c.tag === 'th').map((c) => renderCell(c.children, ctx)),
  );
  const head = grid[0];
  const body = grid.slice(1);
  const lines = [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...body.map((r) => `| ${r.join(' | ')} |`),
  ];
  return lines.join('\n');
}

function renderList(node, ctx, ordered) {
  const lines = [];
  let index = 1;
  for (const li of node.children.filter((c) => c.tag === 'li')) {
    const text = inline(li.children, ctx).trim().replace(/\n+/g, ' ');
    lines.push(`${ordered ? `${index}.` : '-'} ${text}`);
    index += 1;
  }
  return lines.join('\n');
}

function renderAdmonition(node, ctx) {
  const cls = node.attrs.class ?? '';
  const kind = cls.includes('warning')
    ? 'warning'
    : cls.includes('tips')
      ? 'tip'
      : 'note';
  const body = inline(node.children, ctx).trim();
  return `:::${kind}\n\n${body}\n\n:::`;
}

const inlineTags = new Set(['strong', 'b', 'em', 'i', 'code', 'a', 'br', '#text']);

function renderBlock(node, ctx) {
  if (node.tag === '#text') {
    const text = node.text.trim();
    return text ? escapeProse(text) : '';
  }
  switch (node.tag) {
    case 'h2':
    case 'h3':
    case 'h4': {
      const level = Number(node.tag[1]);
      const text = inline(node.children, ctx).trim();
      const id = node.attrs.id ? ` {#${node.attrs.id}}` : '';
      return `${'#'.repeat(level)} ${text}${id}`;
    }
    case 'p':
      return inline(node.children, ctx).trim();
    case 'pre': {
      const codeNode = node.children.find((c) => c.tag === 'code');
      const cls = codeNode?.attrs.class ?? node.attrs.class ?? '';
      const lang = (cls.match(/language-([a-z0-9]+)/i) || [])[1] || '';
      const code = codeNode ? rawText(codeNode).replace(/^\n+|\n+$/g, '') : rawText(node).trim();
      const fence = code.includes('```') ? '````' : '```';
      return `${fence}${lang}\n${code}\n${fence}`;
    }
    case 'table':
      return renderTable(node, ctx);
    case 'ul':
      return renderList(node, ctx, false);
    case 'ol':
      return renderList(node, ctx, true);
    case 'div':
      return renderAdmonition(node, ctx);
    default:
      if (inlineTags.has(node.tag)) return inline([node], ctx).trim();
      return node.children.map((c) => renderBlock(c, ctx)).filter(Boolean).join('\n\n');
  }
}

function htmlToMarkdown(html, ctx) {
  const tree = parse(html);
  const blocks = [];
  for (const node of tree.children) {
    if (node.tag === '#text' && !node.text.trim()) continue;
    const rendered = renderBlock(node, ctx);
    if (rendered) blocks.push(rendered);
  }
  return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n');
}

function benchTable(headers, rows) {
  const cell = (v) => String(v).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  return [
    `| ${headers.map(cell).join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`),
  ].join('\n');
}

function benchBars(title, caption, bars, note, zh) {
  const head = zh ? ['配置', '结果'] : ['Configuration', 'Result'];
  const max = Math.max(...bars.map((b) => b.value));
  const rows = bars.map((b) => {
    const filled = Math.max(1, Math.round((b.value / max) * 12));
    return [b.label, `${'█'.repeat(filled)} ${b.display}`];
  });
  return `**${title}**\n\n*${caption}*\n\n${benchTable(head, rows)}\n\n*${note}*`;
}

function benchMarkdown(zip, zh) {
  const b = JSON.parse(fs.readFileSync(path.join(OLD, 'site/data/benchmarks', zip), 'utf8'));
  const v = {
    BENCH_RELEASE: b.version,
    BENCH_METRICS: benchTable(
      zh ? ['指标', '结果', '说明'] : ['Metric', 'Result', 'Detail'],
      b.metrics.map((m) => [m.label, `${m.value} ${m.unit}`, m.detail]),
    ),
    BENCH_ENV_TABLE: benchTable(
      zh ? ['项目', '配置'] : ['Item', 'Configuration'],
      b.environment.map((r) => [r.label, r.value]),
    ),
    BENCH_SCHEDULING_TABLE: benchTable(b.scheduling.headers, b.scheduling.rows),
    BENCH_IO_CHART: benchBars(
      b.io.caption.split('·')[0].trim(),
      b.io.caption,
      b.io.bars,
      b.io.note,
      zh,
    ),
    BENCH_IO_TABLE: benchTable(b.io.headers, b.io.rows),
    BENCH_PREFETCH_CHART: benchBars(
      (zh ? '稀疏任务延迟' : 'Sparse task latency'),
      b.prefetch.caption,
      b.prefetch.bars,
      b.prefetch.note,
      zh,
    ),
    BENCH_STRESS_TABLE: benchTable(b.stress.headers, b.stress.rows),
    BENCH_STRESS_NOTE: b.stress.note,
    BENCH_EVENT_TABLE: benchTable(b.eventbus.headers, b.eventbus.rows),
    BENCH_SQLITE_BOUNDARIES: benchTable(
      zh ? ['模式', 'Worker', '结果', '附加信息'] : ['Mode', 'Workers', 'Outcome', 'Details'],
      b.sqlite.rows.map((r) => [
        r.mode,
        String(r.workers),
        r.outcome,
        r.meta.map((m) => `${m.label}: ${m.value}`).join(' · '),
      ]),
    ),
  };
  return v;
}

function padBlocks(vars) {
  for (const key of Object.keys(vars)) {
    if (key === 'BENCH_RELEASE' || key === 'BENCH_STRESS_NOTE') continue;
    vars[key] = `\n\n${vars[key]}\n\n`;
  }
  return vars;
}

function applyVars(md, vars) {
  let out = md;
  for (const [key, value] of Object.entries({...placeholders, ...vars})) {
    out = out.split(`{{${key}}}`).join(value);
  }
  return out;
}

function frontMatter({title, description, slug, position}) {
  const yaml = [
    '---',
    `title: ${JSON.stringify(title)}`,
    `description: ${JSON.stringify(description)}`,
    `slug: /${slug}`,
    `sidebar_label: ${JSON.stringify(title)}`,
    `sidebar_position: ${position}`,
    '---',
  ];
  return `${yaml.join('\n')}\n\n`;
}

function build(locale) {
  const manifestPath = path.join(OLD, `site/data/docs${locale === 'en' ? '.en' : ''}.json`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const versionData = JSON.parse(fs.readFileSync(path.join(OLD, 'site/data', manifest.versions[0].data), 'utf8'));
  manifest.pages = versionData.pages;
  const contentRoot = path.join(OLD, 'site/content', locale === 'en' ? 'en/docs' : 'docs', 'v1.0');
  const benchVars = padBlocks(benchMarkdown(`v1.2.1${locale === 'en' ? '.en' : ''}.json`, locale !== 'en'));

  const dir =
    locale === 'en'
      ? path.join(SITE, 'i18n/en/docusaurus-plugin-content-docs/version-1.0')
      : path.join(SITE, 'docs');

  fs.rmSync(dir, {recursive: true, force: true});
  fs.mkdirSync(dir, {recursive: true});

  if (locale !== 'en') {
    for (const c of categories) {
      const catDir = path.join(dir, c.id);
      fs.mkdirSync(catDir, {recursive: true});
      fs.writeFileSync(
        path.join(catDir, '_category_.json'),
        `${JSON.stringify({label: c.label, position: c.position, description: c.description}, null, 2)}\n`,
      );
    }
  }

  const counts = new Map();
  for (const page of manifest.pages) {
    const folder = slugFolder(page.slug);
    const count = counts.get(folder) ?? 0;
    counts.set(folder, count + 1);
    const outDir = folder ? path.join(dir, folder) : dir;
    fs.mkdirSync(outDir, {recursive: true});
    const html = fs.readFileSync(path.join(contentRoot, `${page.slug}.html`), 'utf8');
    const body = htmlToMarkdown(html, {folder});
    const position = folder ? count + 1 : 5;
    const md = frontMatter({
      title: page.title,
      description: page.description,
      slug: page.slug,
      position,
    }) + applyVars(body, benchVars) + '\n';
    fs.writeFileSync(path.join(outDir, `${page.slug}.md`), md);
  }
  console.log(`${locale}: ${manifest.pages.length} docs → ${path.relative(SITE, dir)}`);
}

build('zh');
build('en');
