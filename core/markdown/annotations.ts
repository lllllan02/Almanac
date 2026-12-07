import type { Element, ElementContent, Root as HastRoot } from 'hast';
import type { Parents, PhrasingContent, Root, Text } from 'mdast';
import { visit } from 'unist-util-visit';

/**
 * `==文字==` → `<mark class="annot-mark">文字</mark>`。
 *
 * 在 mdast 阶段只找文本节点里的 `==`，成对时插入原始 HTML 标签。因为标签是作为
 * 兄弟节点插入的，所以高亮可以跨行内元素：`` ==`node:22` 那几层== `` 也能包住代码。
 * 落单的 `==` 原样保留。
 */
export function remarkHighlights() {
  return (tree: Root) => {
    visit(tree, (node) => {
      if (node.type !== 'paragraph' && node.type !== 'heading' && node.type !== 'tableCell') return;
      pairHighlights(node);
    });
  };
}

interface Found {
  node: Text;
  parent: Parents;
  index: number;
}

function pairHighlights(block: Parents) {
  const found: Found[] = [];
  collectText(block, found);
  const total = found.reduce((sum, f) => sum + countDelimiters(f.node.value), 0);
  if (!total) return;

  let remaining = total % 2 === 0 ? total : total - 1;
  let open = false;
  const replacements = new Map<Parents, Map<number, PhrasingContent[]>>();

  for (const { node, parent, index } of found) {
    if (remaining <= 0) break;
    const value = node.value;
    if (!value.includes('==')) continue;
    const parts: PhrasingContent[] = [];
    let last = 0;
    for (let i = 0; i + 1 < value.length; i += 1) {
      if (value[i] !== '=' || value[i + 1] !== '=') continue;
      if (remaining <= 0) break;
      const before = value.slice(last, i);
      if (before) parts.push({ type: 'text', value: before });
      parts.push({ type: 'html', value: open ? '</mark>' : '<mark class="annot-mark">' });
      open = !open;
      remaining -= 1;
      last = i + 2;
      i += 1;
    }
    const rest = value.slice(last);
    if (rest) parts.push({ type: 'text', value: rest });
    if (!replacements.has(parent)) replacements.set(parent, new Map());
    replacements.get(parent)?.set(index, parts);
  }

  for (const [parent, map] of replacements) {
    const merged: PhrasingContent[] = [];
    parent.children.forEach((child, i) => {
      const parts = map.get(i);
      if (parts) merged.push(...parts);
      else merged.push(child as PhrasingContent);
    });
    parent.children = merged as Parents['children'];
  }
}

const countDelimiters = (value: string) => {
  let count = 0;
  for (let i = 0; i + 1 < value.length; i += 1) {
    if (value[i] === '=' && value[i + 1] === '=') {
      count += 1;
      i += 1;
    }
  }
  return count;
};

function collectText(parent: Parents, out: Found[]) {
  parent.children.forEach((child, index) => {
    if (child.type === 'text') out.push({ node: child, parent, index });
    else if (
      child.type === 'emphasis' ||
      child.type === 'strong' ||
      child.type === 'link' ||
      child.type === 'delete'
    )
      collectText(child as Parents, out);
  });
}

const NOTE_PREFIX = /^(?:#)?(?:user-content-)*(?:fn-)?/;

function normalizeId(raw: string): string {
  return raw.trim().replace(NOTE_PREFIX, '');
}

function refId(node: Element): string {
  const a = node.children.find(
    (child): child is Element =>
      child.type === 'element' &&
      child.tagName === 'a' &&
      child.properties?.dataFootnoteRef !== undefined,
  );
  const href = typeof a?.properties?.href === 'string' ? a.properties.href : '';
  return normalizeId(href);
}

function refNumber(node: Element): string {
  const text = (n: ElementContent): string => {
    if (n.type === 'text') return n.value;
    if (n.type === 'element') return n.children.map(text).join('');
    return '';
  };
  return node.children.map(text).join('').trim();
}

/** 去掉脚注条目里的「↩」回跳链接 */
function cleanNote(node: ElementContent): ElementContent[] {
  if (node.type === 'text') return [node];
  if (node.type === 'comment') return [];
  if (node.type !== 'element') return [node];
  if (node.properties?.dataFootnoteBackref !== undefined) return [];
  const children = node.children.flatMap((child) => cleanNote(child));
  return [{ ...node, children }];
}

/**
 * 脚注 → 旁注：
 *
 * - 收集 `[^1]: …` 的正文，放进文末隐藏的 `.annot-store`，供前端点开后显示；
 * - 正文里的 `[^1]` 换成 `<button class="annot-ref" data-note="1">1</button>`，
 *   紧跟在高亮后面时塞进 `<mark>` 里，形成「高亮 + 右上角数字」；
 * - 原来的 Footnotes 小节删掉，不让注释文本占用阅读流。
 */
export function rehypeAnnotations() {
  return (tree: HastRoot) => {
    const notes = new Map<string, ElementContent[]>();
    const kept: HastRoot['children'] = [];

    for (const child of tree.children) {
      const isFootnotes =
        child.type === 'element' &&
        child.tagName === 'section' &&
        (child.properties?.dataFootnotes !== undefined ||
          (child.properties?.className as string[] | undefined)?.includes('footnotes'));
      if (!isFootnotes) {
        kept.push(child);
        continue;
      }
      const list = child.children.find(
        (item): item is Element => item.type === 'element' && item.tagName === 'ol',
      );
      for (const item of list?.children ?? []) {
        if (item.type !== 'element' || item.tagName !== 'li') continue;
        const id = String(item.properties?.id ?? '').replace(NOTE_PREFIX, '');
        if (!id) continue;
        const content = item.children
          .flatMap((node) => cleanNote(node))
          .filter((node) => node.type !== 'text' || node.value.trim());
        const first = content[0];
        // 单段时去掉 <p> 外壳，弹层里不用额外处理段距
        const body =
          content.length === 1 && first?.type === 'element' && first.tagName === 'p'
            ? first.children
            : content;
        for (;;) {
          const last = body[body.length - 1];
          if (last?.type !== 'text' || last.value.trim()) break;
          body.pop();
        }
        notes.set(id, body);
      }
    }
    tree.children = kept;

    if (!notes.size) return;

    const rewrite = (parent: { children: ElementContent[] }) => {
      const out: ElementContent[] = [];
      for (const child of parent.children) {
        if (child.type === 'element' && child.tagName === 'sup') {
          const id = refId(child);
          if (id) {
            const button: Element = {
              type: 'element',
              tagName: 'button',
              properties: {
                type: 'button',
                className: ['annot-ref'],
                dataNote: id,
                ariaLabel: `查看批注 ${refNumber(child)}`,
              },
              children: [{ type: 'text', value: refNumber(child) }],
            };
            const prev = out[out.length - 1];
            const isMark =
              prev?.type === 'element' &&
              prev.tagName === 'mark' &&
              (prev.properties?.className as string[] | undefined)?.includes('annot-mark');
            if (isMark) {
              prev.properties.dataNote = id;
              (prev.children as ElementContent[]).push(button);
            } else {
              out.push(button);
            }
            continue;
          }
        }
        if (child.type === 'element') rewrite(child);
        out.push(child);
      }
      parent.children = out;
    };
    rewrite(tree as unknown as { children: ElementContent[] });

    const store: Element = {
      type: 'element',
      tagName: 'div',
      properties: { className: ['annot-store'], hidden: true },
      children: [...notes].map(([id, children]) => ({
        type: 'element' as const,
        tagName: 'div',
        properties: { className: ['annot-note'], dataNote: id },
        children,
      })),
    };
    tree.children.push(store);
  };
}
