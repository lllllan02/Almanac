import type { Element, ElementContent, Root as HastRoot } from 'hast';
import { all, createLowlight } from 'lowlight';
import { visit } from 'unist-util-visit';

const lowlight = createLowlight(all);

/** 代码块里的 `console` 按 shell 高亮，但保留原语言类名给复制按钮用 */
const LANG_ALIASES: Record<string, string> = { console: 'bash' };

/** 不需要着色的语言：纯文本和命令输出 */
const PLAIN_LANGS = new Set(['text', 'txt', 'plain', 'plaintext', 'output']);

function languageOf(node: Element): string | undefined {
  const classes = node.properties?.className;
  if (!Array.isArray(classes)) return undefined;
  for (const value of classes) {
    if (typeof value === 'string' && value.startsWith('language-')) {
      return value.slice('language-'.length).toLowerCase();
    }
  }
  return undefined;
}

function textContent(node: Element): string {
  let text = '';
  for (const child of node.children) {
    if (child.type === 'text') text += child.value;
    else if (child.type === 'element') text += textContent(child);
  }
  return text;
}

/** 按代码块的语言给 `<pre><code class="language-…">` 加 highlight.js 的 token span */
export function rehypeHighlight() {
  return (tree: HastRoot) => {
    visit(tree, 'element', (node: Element, _index, parent) => {
      if (node.tagName !== 'code') return;
      if (parent?.type !== 'element' || parent.tagName !== 'pre') return;
      const rawLang = languageOf(node);
      if (!rawLang || PLAIN_LANGS.has(rawLang)) return;
      const lang = LANG_ALIASES[rawLang] ?? rawLang;
      if (!lowlight.registered(lang)) return;
      const result = lowlight.highlight(lang, textContent(node));
      const classes = Array.isArray(node.properties?.className) ? node.properties.className : [];
      node.children = result.children.filter(
        (child): child is ElementContent => child.type !== 'doctype',
      );
      node.properties = { ...node.properties, className: [...classes, 'hljs'] };
    });
  };
}
