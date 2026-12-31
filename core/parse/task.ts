import { docTitle, list, parseFrontMatter, str } from '../frontmatter.ts';
import { linksOf } from '../links.ts';
import { sectionOf } from '../markdown/sections.ts';
import type { Config, Pending, Subtask, Task, TaskNode } from '../model.ts';

const ITEM_RE = /^(\s*)[-*]\s+(?:\[([ xX-])\]\s+)?(.*)$/;
const NODE_RE = /^\s*[-*]\s+(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?\s+(.+)$/;
const DONE_AT_RE = /^(.*?)\s*@(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?$/s;
const PENDING_RE = /^\s*[-*]\s+([A-Z]{1,3}-?\d+)[\s:：]+(.+)$/;

/** 节点行开头的「类型：」；不认识的字也先当类型，交给 lint 报 */
const NODE_TYPE_RE = /^([^\s:：]{1,8})\s*[:：]\s*(.+)$/;

export function parseNodes(body: string, _config: Config, baseLine: number): TaskNode[] {
  const section = sectionOf(body, '节点', baseLine);
  const nodes: TaskNode[] = [];
  let fence = false;
  for (let i = 0; i < section.lines.length; i++) {
    const raw = section.lines[i];
    if (/^\s*```/.test(raw)) {
      fence = !fence;
      continue;
    }
    if (fence || !raw.trim() || raw.trim().startsWith('<!--')) continue;
    const m = raw.match(NODE_RE);
    if (!m) continue;
    const rest = m[3].trim();
    const t = rest.match(NODE_TYPE_RE);
    nodes.push({
      date: m[1],
      time: m[2] ?? '',
      type: t ? t[1] : '',
      text: (t ? t[2] : rest).trim(),
      line: section.line + 1 + i,
    });
  }
  return nodes.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

/** `## 待决`：一行一条，以编号开头（Q25 之类） */
export function parsePending(body: string, baseLine: number): Pending[] {
  const section = sectionOf(body, '待决', baseLine);
  const out: Pending[] = [];
  for (let i = 0; i < section.lines.length; i++) {
    const raw = section.lines[i];
    if (!raw.trim() || raw.trim().startsWith('<!--')) continue;
    const m = raw.match(PENDING_RE);
    if (m) out.push({ id: m[1], text: m[2].trim(), line: section.line + 1 + i });
    else {
      const plain = raw.match(/^\s*[-*]\s+(.+)$/);
      if (plain) out.push({ id: '', text: plain[1].trim(), line: section.line + 1 + i });
    }
  }
  return out;
}

export function parseSubtasks(body: string, baseLine: number): Subtask[] {
  const section = sectionOf(body, '子任务', baseLine);
  const roots: Subtask[] = [];
  const stack: { width: number; node: Subtask }[] = [];
  let fence = false;

  for (let i = 0; i < section.lines.length; i++) {
    const raw = section.lines[i];
    if (/^\s*```/.test(raw)) {
      fence = !fence;
      continue;
    }
    if (fence || !raw.trim() || raw.trim().startsWith('<!--')) continue;
    const m = raw.match(ITEM_RE);
    if (!m) {
      // 不带列表符号的缩进行也是说明，挂在上一项下面
      if (/^\s+\S/.test(raw) && stack.length) stack[stack.length - 1].node.notes.push(raw.trim());
      continue;
    }
    const width = m[1].replace(/\t/g, '    ').length;
    let text = m[3].trim();
    let doneAt = '';
    let deletedAt = '';
    const deleted = m[2] === '-';
    if (m[2] !== undefined) {
      const dm = text.match(DONE_AT_RE);
      if (dm) {
        text = dm[1].trim();
        const at = dm[2] + (dm[3] ? ` ${dm[3]}` : '');
        if (deleted) deletedAt = at;
        else doneAt = at;
      }
    }
    while (stack.length && stack[stack.length - 1].width >= width) stack.pop();
    const parent = stack[stack.length - 1]?.node;
    if (m[2] === undefined) {
      // 不带复选框的行是说明，挂在上一项下面，不计进度
      if (parent && text) parent.notes.push(text);
      continue;
    }
    const node: Subtask = {
      text,
      checkbox: m[2].toLowerCase() === 'x',
      doneAt,
      deleted,
      deletedAt,
      children: [],
      notes: [],
      line: section.line + 1 + i,
      total: 0,
      done: 0,
      complete: false,
    };
    (parent ? parent.children : roots).push(node);
    stack.push({ width, node });
  }

  const tally = (node: Subtask) => {
    if (!node.children.length) {
      node.total = node.deleted ? 0 : 1;
      node.done = node.deleted ? 0 : node.checkbox ? 1 : 0;
    } else {
      node.total = 0;
      node.done = 0;
      for (const child of node.children) {
        tally(child);
        node.total += child.total;
        node.done += child.done;
      }
      // 软删除的父项连同子树不再计入进度
      if (node.deleted) {
        node.total = 0;
        node.done = 0;
      }
    }
    node.complete = node.total > 0 && node.done === node.total;
  };
  for (const root of roots) tally(root);
  return roots;
}

export function taskStatus(
  meta: Record<string, unknown>,
  progress: { done: number; total: number },
  config: Config,
): string {
  const s = str(meta, 'status');
  if (config.status.task?.includes(s)) return s;
  if (progress.total && progress.done === progress.total) return '已完成';
  return progress.done ? '进行中' : '未开始';
}

export function openLeaves(nodes: Subtask[], parent = ''): { text: string; parent: string }[] {
  const out: { text: string; parent: string }[] = [];
  for (const n of nodes) {
    if (n.deleted) continue;
    if (n.children.length) out.push(...openLeaves(n.children, n.text));
    else if (!n.checkbox) out.push({ text: n.text, parent });
  }
  return out;
}

/** 只取最底层的子任务，父子任务的进度和时间轴都按叶子算 */
export function leafNodes(nodes: Subtask[]): Subtask[] {
  return nodes.flatMap((n) => {
    if (n.deleted) return [];
    return n.children.length ? leafNodes(n.children) : [n];
  });
}

export function parseTask(md: string, filePath: string, config: Config): Task {
  const { meta, body, bodyLine } = parseFrontMatter(md);
  const subtasks = parseSubtasks(body, bodyLine);
  const progress = {
    done: subtasks.reduce((a, n) => a + n.done, 0),
    total: subtasks.reduce((a, n) => a + n.total, 0),
  };
  const background = body
    .split('\n')
    .filter((l) => /^\s*>/.test(l))
    .map((l) => l.replace(/^\s*>\s?/, ''))
    .join('\n')
    .trim();

  return {
    kind: 'task',
    path: filePath,
    id: str(meta, 'id'),
    title: docTitle(meta, body, filePath),
    status: taskStatus(meta, progress, config),
    project: str(meta, 'project'),
    due: str(meta, 'due').slice(0, 10),
    created: str(meta, 'created'),
    updated: str(meta, 'updated'),
    tags: list(meta, 'tags'),
    source: str(meta, 'source'),
    deleted: meta.deleted === true || str(meta, 'deleted') === 'true',
    deletedReason: str(meta, 'deletedReason'),
    deletedAt: str(meta, 'deletedAt'),
    background,
    nodes: parseNodes(body, config, bodyLine),
    pending: parsePending(body, bodyLine),
    subtasks,
    progress,
    next: openLeaves(subtasks),
    links: linksOf(body, config, bodyLine),
    frontmatter: meta,
    body,
  };
}
