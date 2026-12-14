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

function el(tagName: string, className: string[], children: ElementContent[] = []): Element {
  return { type: 'element', tagName, properties: { className }, children };
}

function txt(value: string): Text {
  return { type: 'text', value };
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

/** `[-] 资料`：去掉手写的 `[-]`，返回「跳过」小标，由调用方放进标题行 */
function takeSkipped(li: Element): Element | null {
  const text = firstText(li);
  const m = text?.value.match(/^\s*\[-\]\s*/);
  if (!text || !m) return null;
  text.value = text.value.slice(m[0].length);
  addClass(li, 'week-skip');
  return el('span', ['wk-chip'], [txt('跳过')]);
}

/** 去掉首尾空白，正文里的换行和缩进不带到行内元素里 */
function trimNodes(nodes: ElementContent[]): ElementContent[] {
  const out = [...nodes];
  while (out.length) {
    const first = out[0];
    if (first.type !== 'text') break;
    first.value = first.value.replace(/^\s+/, '');
    if (first.value) break;
    out.shift();
  }
  while (out.length) {
    const last = out[out.length - 1];
    if (last.type !== 'text') break;
    last.value = last.value.replace(/\s+$/, '');
    if (last.value) break;
    out.pop();
  }
  return out;
}

/** 结尾的「（约 20min）」挪出来当时间标签 */
function takeDuration(nodes: ElementContent[]): string {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    if (node.type !== 'text') continue;
    const m = node.value.match(/[（(]约\s*([^）)]+)[）)]\s*$/);
    if (!m) continue;
    node.value = node.value.slice(0, m.index).replace(/\s+$/, '');
    return m[1].trim();
  }
  return '';
}

/**
 * 资料行的通用写法是「标题：看哪几节」，在链接后的第一个全角冒号处分成标题和提示。
 * 标题里本身带冒号（如「xx：每个 job 干什么」）时，链接后面的那个才算分隔。
 */
function splitMaterial(nodes: ElementContent[]): [ElementContent[], ElementContent[]] {
  let seenLink = false;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (isEl(node, 'a')) {
      seenLink = true;
      continue;
    }
    if (!seenLink || node.type !== 'text') continue;
    const at = node.value.indexOf('：');
    if (at < 0) continue;
    const head = nodes.slice(0, i);
    const before = node.value.slice(0, at);
    if (before.trim()) head.push(txt(before));
    const after = node.value.slice(at + 1);
    const tail: ElementContent[] = [];
    if (after.trim()) tail.push(txt(after));
    tail.push(...nodes.slice(i + 1));
    return [head, tail];
  }
  return [nodes, []];
}

/** 标题行：复选框 + 标题，时间标签靠右 */
function decorateHead(li: Element): Element | null {
  const ulAt = li.children.findIndex((child) => isEl(child, 'ul'));
  const headEnd = ulAt < 0 ? li.children.length : ulAt;
  const head = trimNodes(li.children.slice(0, headEnd));
  if (!head.length) return null;

  const first = head[0];
  if (head.length === 1 && isEl(first, 'p')) {
    addClass(first, 'week-head');
    const duration = takeDuration(first.children);
    if (duration) first.children.push(el('span', ['wk-dur'], [txt(duration)]));
    return first;
  }
  const headEl = el('p', ['week-head'], head);
  const duration = takeDuration(headEl.children);
  if (duration) headEl.children.push(el('span', ['wk-dur'], [txt(duration)]));
  return headEl;
}

/** 资料行：标题和「看哪几节」分成两行，时间标签靠右，跳过的加小标 */
function decorateMaterial(li: Element, skipChip: Element | null): void {
  addClass(li, 'week-material');

  const inline: ElementContent[] = [];
  let box: Element | null = null;
  for (const child of li.children) {
    if (child.type !== 'element') {
      inline.push(child);
      continue;
    }
    if (child.tagName === 'input') {
      box = child;
      continue;
    }
    if (child.tagName === 'p') {
      inline.push(...child.children);
      continue;
    }
    inline.push(child);
  }

  const duration = takeDuration(inline);
  const [title, hint] = splitMaterial(inline);
  const titleEl = el('span', ['wk-mat-title'], trimNodes(title));
  if (skipChip) titleEl.children.unshift(skipChip, txt(' '));
  if (duration) titleEl.children.push(el('span', ['wk-dur'], [txt(duration)]));

  const body = el('span', ['wk-mat-body'], [titleEl]);
  const hintNodes = trimNodes(hint);
  if (hintNodes.length) body.children.push(el('span', ['wk-mat-hint'], hintNodes));

  li.children = box ? [box, body] : [body];
}

/** 计划项：标题行、说明、资料（可折叠）三层 */
function decorateItem(li: Element): void {
  addClass(li, 'week-item');
  const head = decorateHead(li);

  const notes: ElementContent[] = [];
  const materials: ElementContent[] = [];
  let done = 0;
  let total = 0;

  for (const child of li.children) {
    if (!isEl(child, 'ul')) continue;
    for (const item of child.children) {
      if (!isEl(item, 'li')) continue;
      const skipChip = takeSkipped(item);
      const isMaterial = classesOf(item).includes('task-list-item');
      if (!isMaterial && !skipChip) {
        addClass(item, 'week-note');
        notes.push(item);
        continue;
      }
      decorateMaterial(item, skipChip);
      total += 1;
      if (skipChip || classesOf(item).includes('done')) done += 1;
      materials.push(item);
    }
  }

  // 原嵌套列表已按说明 / 资料拆到两个新块里
  li.children = head ? [head] : [];
  if (notes.length) {
    li.children.push(
      el('div', ['wk-label', 'wk-label-block'], [txt('说明')]),
      el('ul', ['week-notes'], notes),
    );
  }
  if (materials.length) {
    const summary = el(
      'summary',
      [],
      [
        el('span', ['wk-label'], [txt('资料')]),
        el('span', ['wk-count'], [txt(`${done}/${total}`)]),
      ],
    );
    const details: Element = {
      type: 'element',
      tagName: 'details',
      properties: { className: ['week-res'], open: true },
      children: [summary, el('ul', ['week-materials'], materials)],
    };
    li.children.push(details);
  }
}

/**
 * 周计划页：`## 计划` 下每一项排成一张卡，标题、说明、资料分开，
 * 资料行再拆成标题和「看哪几节」，`[-]` 标成「跳过」。其余小节保持普通 Markdown。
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
