import type { Element, Root as HastRoot, Properties } from 'hast';
import type { Schema } from 'hast-util-sanitize';
import type { Code, Html, Image, Link, Root, Text } from 'mdast';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeSlug from 'rehype-slug';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import { SKIP, visit } from 'unist-util-visit';
import type { Config } from '../model.ts';
import { encodeDocPath } from '../paths.ts';
import { rehypeAnnotations, remarkHighlights } from './annotations.ts';
import { rehypeHighlight } from './highlight.ts';
import { rehypeWeeklyPlan } from './weekly.ts';

const TAG_RE = /(?:^|[\s(（])#([\p{L}\p{N}_-]+)/gu;
const HEX_RE = /^[0-9a-f]{3,8}$/i;
const TASK_RE = /(?<![\w/.-])(T-\d{3,})(?![\w-])/g;

const html = (value: string): Html => ({ type: 'html', value });

/** `#work` → 可点击筛选的标签；行内代码不会被当成文本节点，天然跳过。 */
export function remarkTags() {
  return (tree: Root) => {
    visit(tree, 'text', (node: Text, index, parent) => {
      if (!parent || index === null || index === undefined) return;
      const value = node.value;
      const parts: (Text | Html)[] = [];
      let last = 0;
      for (const m of value.matchAll(TAG_RE)) {
        const raw = m[1];
        if (HEX_RE.test(raw)) continue;
        const start = (m.index ?? 0) + m[0].indexOf('#');
        parts.push({ type: 'text', value: value.slice(last, start) });
        parts.push(html(`<span class="tag" data-tag="#${raw}">#${raw}</span>`));
        last = start + raw.length + 1;
      }
      if (!parts.length) return;
      parts.push({ type: 'text', value: value.slice(last) });
      parent.children.splice(index, 1, ...parts.filter((p) => p.type !== 'text' || p.value));
      return [SKIP, index + 1];
    });
  };
}

/** T-001 → 可复制的编号标签 */
export function remarkTaskRefs() {
  return (tree: Root) => {
    visit(tree, 'text', (node: Text, index, parent) => {
      if (!parent || index === null || index === undefined) return;
      const value = node.value;
      const parts: (Text | Html)[] = [];
      let last = 0;
      for (const m of value.matchAll(TASK_RE)) {
        const id = m[1];
        const start = m.index ?? 0;
        parts.push({ type: 'text', value: value.slice(last, start) });
        parts.push(
          html(
            `<span class="copy-chip task-id" data-copy="${id}" role="button" tabindex="0" title="点击复制 ${id}">${id}</span>`,
          ),
        );
        last = start + id.length;
      }
      if (!parts.length) return;
      parts.push({ type: 'text', value: value.slice(last) });
      parent.children.splice(index, 1, ...parts.filter((p) => p.type !== 'text' || p.value));
      return [SKIP, index + 1];
    });
  };
}

/** 会带 `$` 提示符的命令块语言；它们的输出折叠在命令下面 */
const COMMAND_LANGS = new Set(['console', 'shell', 'sh', 'bash', 'zsh']);

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** ```console 紧跟 ```output：命令单独成块可复制，结果折成「执行结果」 */
export function remarkTerminalOutput() {
  return (tree: Root) => {
    visit(tree, 'code', (node: Code, index, parent) => {
      if (!parent || index === null || index === undefined) return;
      if (!node.lang || !COMMAND_LANGS.has(node.lang)) return;
      const next = parent.children[index + 1];
      if (next?.type !== 'code' || next.lang !== 'output') return;
      parent.children[index + 1] = html(
        `<details class="term-out"><summary>执行结果</summary><pre><code class="language-output">${escapeHtml(next.value)}</code></pre></details>`,
      );
    });
  };
}

/** GFM 任务项：[x] 的 li 补 done，完成态样式统一由 app.css 负责 */
export function rehypeTaskDone() {
  return (tree: HastRoot) => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName !== 'li') return;
      const classes = node.properties?.className;
      if (!Array.isArray(classes) || !classes.includes('task-list-item')) return;
      const first = node.children.find((child): child is Element => child.type === 'element');
      if (!first) return;
      const box =
        first.tagName === 'input'
          ? first
          : first.tagName === 'p'
            ? first.children.find(
                (child): child is Element => child.type === 'element' && child.tagName === 'input',
              )
            : undefined;
      if (box?.properties?.type !== 'checkbox' || box.properties.checked !== true) return;
      node.properties.className = [...classes, 'done'];
    });
  };
}

/** 站外链接：带协议的、协议相对的和 mailto */
const EXTERNAL_RE = /^(?:https?:|mailto:|\/\/)/i;

/** 链接按 4.7 改写：本仓库 → #/doc/…；跨仓库 → #/doc/仓库:路径；附件图片 → /attachments/… */
export function remarkLinks(config: Config) {
  return (tree: Root) => {
    const mark = (node: Link, className: string[], extra?: Properties) => {
      node.data = {
        ...node.data,
        hProperties: {
          className: ['md-link', 'text-link', ...className],
          ...extra,
        } as Properties,
      };
    };
    visit(tree, 'link', (node: Link) => {
      const href = node.url.trim();
      if (!href) return;
      if (EXTERNAL_RE.test(href)) {
        mark(node, ['ext'], { target: '_blank', rel: ['noopener'] });
        return;
      }
      if (href.startsWith('#')) {
        mark(node, []);
        return;
      }
      const repo = href.match(/^([a-z0-9][a-z0-9-]*):(.+)$/i);
      const att = href.match(/^(?:\.{1,2}\/)*attachments\/(.+)$/i);
      if (att) {
        node.url = `/attachments/${encodeURI(att[1])}`;
        mark(node, [], { target: '_blank', rel: ['noopener'] });
        return;
      }
      if (repo && Object.hasOwn(config.repos, repo[1])) {
        node.url = `#/doc/${encodeDocPath(`${repo[1]}:${repo[2]}`)}`;
        mark(node, ['repo-link']);
        return;
      }
      node.url = `#/doc/${encodeDocPath(href)}`;
      mark(node, ['wikilink']);
    });
    visit(tree, 'image', (node: Image) => {
      const att = node.url.match(/^(?:\.{1,2}\/)*attachments\/(.+)$/i);
      if (!att) return;
      const src = `/attachments/${encodeURI(att[1])}`;
      node.url = src;
      node.data = {
        ...node.data,
        hProperties: { className: ['zoom-img'], dataZoom: src, loading: 'lazy' } as Properties,
      };
    });
  };
}

/** 正文开头和 title 相同的一级标题删掉，避免页面上标题出现两次 */
export function stripTitleFrom(tree: Root, title: string) {
  const first = tree.children[0];
  if (first?.type !== 'heading' || first.depth !== 1) return;
  const text = first.children
    .map((c) => (c.type === 'text' ? c.value : ''))
    .join('')
    .trim();
  if (text === title) tree.children.shift();
}

const schema: Schema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'mark', 'button'],
  attributes: {
    ...defaultSchema.attributes,
    mark: ['className', 'dataNote'],
    button: ['type', 'className', 'dataNote', 'ariaLabel', 'disabled'],
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      'className',
      'dataTag',
      'dataCopy',
      'role',
      'tabIndex',
      'title',
    ],
    div: [...(defaultSchema.attributes?.div ?? []), 'className', 'dataNote', 'hidden'],
    img: [...(defaultSchema.attributes?.img ?? []), 'className', 'dataZoom', 'loading'],
    p: [...(defaultSchema.attributes?.p ?? []), 'className'],
    li: [
      [
        'className',
        'task-list-item',
        'done',
        'week-item',
        'week-note',
        'week-material',
        'week-skip',
      ],
    ],
    ul: [['className', 'week-plan', 'week-notes', 'week-materials']],
    code: [['className', /^language-./, 'hljs', 'math-inline', 'math-display']],
    details: [...(defaultSchema.attributes?.details ?? []), 'className', 'open'],
    a: [
      // 默认 schema 把 a 的 className 限死成脚注类，先去掉再放开
      ...(defaultSchema.attributes?.a ?? []).filter(
        (attr) => !Array.isArray(attr) || attr[0] !== 'className',
      ),
      'className',
      'target',
      'rel',
    ],
  },
};

export interface RenderOptions {
  config: Config;
  /** 和正文一级标题比对，相同就去掉 */
  stripTitle?: string;
  /** 文档类型：周计划换一种排版（计划项 → 卡片） */
  kind?: string;
}

/** Markdown → 安全的 HTML。标签、编号、链接在 mdast 阶段处理，最后过 rehype-sanitize。 */
export function renderMarkdown(md: string, options: RenderOptions): string {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkHighlights)
    .use(remarkTags)
    .use(remarkTaskRefs)
    .use(remarkTerminalOutput)
    .use(remarkLinks, options.config)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeHighlight)
    .use(rehypeAnnotations)
    .use(rehypeTaskDone)
    .use(rehypeWeeklyPlan, { enabled: options.kind === 'weekly' })
    .use(rehypeSlug)
    .use(rehypeSanitize, schema)
    .use(rehypeStringify, { allowDangerousHtml: true });

  const tree = processor.parse(md) as Root;
  if (options.stripTitle) stripTitleFrom(tree, options.stripTitle);
  return String(processor.stringify(processor.runSync(tree)));
}
