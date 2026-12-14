import type { Element, ElementContent, Root, RootContent, Text } from 'hast';

/** 元素里的纯文字 */
function textOf(node: ElementContent | RootContent): string {
  if (node.type === 'text') return node.value;
  if (node.type !== 'element') return '';
  return node.children.map(textOf).join('');
}

const isEl = (node: ElementContent | RootContent | undefined, tag?: string): node is Element =>
  node?.type === 'element' && (tag ? node.tagName === tag : true);

function classesOf(node: Element): string[] {
  const value = node.properties?.className;
  return Array.isArray(value) ? value.map(String) : [];
}

function addClass(node: Element, ...names: string[]): void {
  const classes = classesOf(node);
  for (const name of names) if (!classes.includes(name)) classes.push(name);
  node.properties = { ...node.properties, className: classes };
}

/** 第一个文字节点：`[-] xxx` 这种标记落在列表项最前面 */
function firstText(node: ElementContent): Text | null {
  if (node.type === 'text') return node;
  if (node.type !== 'element') return null;
  for (const child of node.children) {
    const found = firstText(child);
    if (found) return found;
  }
  return null;
}

/** `[-] 资料`：标成跳过，去掉手写的 `[-]`，换成「跳过」小标 */
function markSkipped(li: Element): boolean {
  const text = firstText(li);
  const m = text?.value.match(/^\s*\[-\]\s*/);
  if (!text || !m) return false;
  text.value = text.value.slice(m[0].length);
  addClass(li, 'week-skip');
  li.children.unshift(
    {
      type: 'element',
      tagName: 'span',
      properties: { className: ['wk-chip'] },
      children: [{ type: 'text', value: '跳过' }],
    },
    { type: 'text', value: ' ' },
  );
  return true;
}

/** 计划项：顶部一行标题，中间说明，最后按资料分组的清单 */
function decorateItem(li: Element): void {
  addClass(li, 'week-item');

  // 标题行统一包成一段：紧凑列表里它是裸文字，松散列表里已经是 <p>
  const ulAt = li.children.findIndex((child) => isEl(child, 'ul'));
  const headEnd = ulAt < 0 ? li.children.length : ulAt;
  const head = li.children.slice(0, headEnd);
  const blocks = head.filter((child) => !(child.type === 'text' && !child.value.trim()));
  if (blocks.length === 1 && isEl(blocks[0], 'p')) {
    addClass(blocks[0], 'week-head');
  } else if (blocks.length) {
    li.children.splice(0, headEnd, {
      type: 'element',
      tagName: 'p',
      properties: { className: ['week-head'] },
      children: blocks,
    });
  }

  const notes: ElementContent[] = [];
  const materials: ElementContent[] = [];
  let done = 0;
  let total = 0;

  for (const child of li.children) {
    if (!isEl(child, 'ul')) continue;
    for (const item of child.children) {
      if (!isEl(item, 'li')) continue;
      const skipped = markSkipped(item);
      const isMaterial = classesOf(item).includes('task-list-item');
      if (!isMaterial && !skipped) {
        addClass(item, 'week-note');
        notes.push(item);
        continue;
      }
      addClass(item, 'week-material');
      total += 1;
      if (skipped || classesOf(item).includes('done')) done += 1;
      materials.push(item);
    }
  }

  // 原嵌套列表已按说明 / 资料拆到两个新列表里
  li.children = li.children.filter((child) => !isEl(child, 'ul'));
  if (notes.length) {
    li.children.push({
      type: 'element',
      tagName: 'ul',
      properties: { className: ['week-notes'] },
      children: notes,
    });
  }
  if (materials.length) {
    const label: Element = {
      type: 'element',
      tagName: 'div',
      properties: { className: ['wk-label'] },
      children: [{ type: 'text', value: '资料' }],
    };
    li.children.push(label, {
      type: 'element',
      tagName: 'ul',
      properties: { className: ['week-materials'] },
      children: materials,
    });
  }

  if (total > 0) {
    // 位置由 CSS 绝对定位到卡片右上角，放哪都不影响
    li.children.push({
      type: 'element',
      tagName: 'span',
      properties: { className: ['wk-meter'] },
      children: [{ type: 'text', value: `资料 ${done}/${total}` }],
    });
  }
}

/**
 * 周计划页：`## 计划` 下每一项排成一张卡，说明和资料分开，
 * `[-]` 的资料标成「跳过」。其余小节保持普通 Markdown。
 */
export function rehypeWeeklyPlan(options: { enabled?: boolean } = {}) {
  return (tree: Root) => {
    if (!options.enabled) return;
    let inPlan = false;
    for (const node of tree.children) {
      if (node.type !== 'element') continue;
      if (node.tagName === 'h2') {
        inPlan = textOf(node).trim() === '计划';
        continue;
      }
      if (!inPlan || node.tagName !== 'ul') continue;
      node.properties = { ...node.properties, className: ['week-plan'] };
      for (const li of node.children) {
        if (li.type === 'element' && li.tagName === 'li') decorateItem(li);
      }
    }
  };
}
