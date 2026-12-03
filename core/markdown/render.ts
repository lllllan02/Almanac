import type { Properties } from 'hast';
import type { Html, Image, Link, Root, Text } from 'mdast';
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

/** 链接按 4.7 改写：本仓库 → #/doc/…；跨仓库 → #/doc/仓库:路径；附件图片 → /attachments/… */
export function remarkLinks(config: Config) {
  return (tree: Root) => {
    visit(tree, 'link', (node: Link) => {
      const href = node.url.trim();
      if (!href || href.startsWith('#') || /^(?:https?:|mailto:)/i.test(href)) return;
      const repo = href.match(/^([a-z0-9][a-z0-9-]*):(.+)$/i);
      const att = href.match(/^(?:\.{1,2}\/)*attachments\/(.+)$/i);
      if (att) {
        node.url = `/attachments/${encodeURI(att[1])}`;
        node.data = {
          ...node.data,
          hProperties: {
            className: ['md-link'],
            target: '_blank',
            rel: ['noopener'],
          } as Properties,
        };
        return;
      }
      if (repo && Object.hasOwn(config.repos, repo[1])) {
        node.url = `#/doc/${encodeURIComponent(`${repo[1]}:${repo[2]}`)}`;
        node.data = {
          ...node.data,
          hProperties: { className: ['md-link', 'repo-link'] } as Properties,
        };
        return;
      }
      node.url = `#/doc/${encodeURIComponent(href.replace(/^\.?\//, ''))}`;
      node.data = {
        ...node.data,
        hProperties: { className: ['md-link', 'wikilink'] } as Properties,
      };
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

const schema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      'className',
      'dataTag',
      'dataCopy',
      'role',
      'tabIndex',
      'title',
    ],
    img: [...(defaultSchema.attributes?.img ?? []), 'className', 'dataZoom', 'loading'],
    a: [...(defaultSchema.attributes?.a ?? []), 'className', 'target', 'rel'],
  },
};

export interface RenderOptions {
  config: Config;
  /** 和正文一级标题比对，相同就去掉 */
  stripTitle?: string;
}

/** Markdown → 安全的 HTML。标签、编号、链接在 mdast 阶段处理，最后过 rehype-sanitize。 */
export function renderMarkdown(md: string, options: RenderOptions): string {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkTags)
    .use(remarkTaskRefs)
    .use(remarkLinks, options.config)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSlug)
    .use(rehypeSanitize, schema)
    .use(rehypeStringify, { allowDangerousHtml: true });

  const tree = processor.parse(md) as Root;
  if (options.stripTitle) stripTitleFrom(tree, options.stripTitle);
  return String(processor.stringify(processor.runSync(tree)));
}
