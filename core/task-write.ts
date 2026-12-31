import { parseFrontMatter } from './frontmatter.ts';
import type { Subtask } from './model.ts';
import { leafNodes, parseSubtasks } from './parse/task.ts';

const ITEM_RE = /^(\s*[-*]\s+)\[([ xX])\]\s+(.*)$/;
const ANY_ITEM_RE = /^(\s*)([-*]\s+)(?:\[([ xX-])\]\s+)?(.*)$/;
const DONE_AT_RE = /^(.*?)\s*@(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?$/s;
const FRONT_MATTER = /^---(\r?\n)([\s\S]*?)(\r?\n)---([ \t]*(?:\r?\n|$))/;

export class TaskWriteError extends Error {}

interface FreshTask {
  fm: ReturnType<typeof parseFrontMatter>;
  actualBase: number;
  lines: string[];
  subtasks: Subtask[];
}

function fresh(md: string): FreshTask {
  const fm = parseFrontMatter(md);
  const actualBase = md.slice(0, md.length - fm.body.length).split('\n').length;
  const lines = md.split('\n');
  const subtasks = parseSubtasks(fm.body, fm.bodyLine);
  return { fm, actualBase, lines, subtasks };
}

function lineIndexOf(f: FreshTask, parsedLine: number): number {
  return parsedLine + (f.actualBase - f.fm.bodyLine) - 1;
}

function lineText(f: FreshTask, index: number): string {
  return f.lines[index].replace(/\r$/, '');
}

function leadingWidth(line: string): number {
  const m = line.match(/^\s*/);
  return (m ? m[0] : '').replace(/\t/g, '    ').length;
}

/** YAML 标量：普通值保持原样，带特殊字符时用单引号包起来 */
function yamlScalar(value: string): string {
  if (value === '') return '';
  const plain =
    !/^[\s#&*!|>'"%@`{}[\],?:-]/.test(value) && !/: |\s#/.test(value) && !/[\n\r]/.test(value);
  if (plain) return value;
  return `'${value.replace(/'/g, "''")}'`;
}

function setField(md: string, key: string, value: string): string {
  const m = md.match(FRONT_MATTER);
  if (!m) return md;
  const nl = m[1];
  const lines = m[2].split(/\r?\n/);
  const re = new RegExp(`^${key}[ \\t]*:`);
  const idx = lines.findIndex((line) => re.test(line));
  const nextLine = value === '' ? `${key}:` : `${key}: ${value}`;
  if (idx >= 0) lines[idx] = nextLine;
  else lines.push(nextLine);
  const next = `---${nl}${lines.join(nl)}${nl}---${m[4]}`;
  return next + md.slice(m[0].length);
}

function removeField(md: string, key: string): string {
  const m = md.match(FRONT_MATTER);
  if (!m) return md;
  const nl = m[1];
  const lines = m[2].split(/\r?\n/);
  const re = new RegExp(`^${key}[ \\t]*:`);
  const kept = lines.filter((line) => !re.test(line));
  if (kept.length === lines.length) return md;
  const next = `---${nl}${kept.join(nl)}${nl}---${m[4]}`;
  return next + md.slice(m[0].length);
}

function toggleLine(line: string, done: boolean, today: string): string {
  const m = line.match(ITEM_RE);
  if (!m) throw new TaskWriteError('这一行不是子任务复选框');
  let text = m[3].trimEnd();
  const dm = text.match(DONE_AT_RE);
  if (dm) text = dm[1].trimEnd();
  if (done) text = `${text} @${today}`;
  return `${m[1]}[${done ? 'x' : ' '}] ${text}`;
}

function setCheckbox(line: string, done: boolean): string {
  const m = line.match(ITEM_RE);
  if (!m) return line;
  return `${m[1]}[${done ? 'x' : ' '}] ${m[3]}`;
}

function cleanSingleLine(value: string, label: string): string {
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) throw new TaskWriteError(`${label}不能为空`);
  return text;
}

/** 同步父项复选框、进度、status 和 updated；所有子任务增删改、勾选后都走这里 */
function finalizeTask(md: string, prevStatusInput: string | undefined, now: string): ToggleResult {
  const f = fresh(md);
  const prevStatus = prevStatusInput ?? String(f.fm.meta.status ?? '').trim();
  const syncParent = (node: Subtask): boolean => {
    if (node.deleted) return false;
    if (!node.children.length) return node.checkbox;
    const active = node.children.filter((child) => !child.deleted);
    const all = active.length ? active.map(syncParent).every(Boolean) : false;
    if (node.checkbox !== all) {
      const i = lineIndexOf(f, node.line);
      f.lines[i] = setCheckbox(lineText(f, i), all);
    }
    return all;
  };
  for (const root of f.subtasks) syncParent(root);

  const nextBody = f.lines.join('\n');
  const finalSubtasks = parseSubtasks(parseFrontMatter(nextBody).body, f.actualBase);
  const finalLeaves = leafNodes(finalSubtasks);
  const progress = {
    done: finalLeaves.filter((n) => n.checkbox).length,
    total: finalLeaves.length,
  };
  let status = prevStatus;
  if (progress.total && progress.done === progress.total) status = '已完成';
  else if (prevStatus === '已完成') status = progress.done ? '进行中' : '未开始';
  else if (progress.done && prevStatus === '未开始') status = '进行中';

  let text = nextBody;
  if (status !== prevStatus) text = setField(text, 'status', status);
  text = setField(text, 'updated', yamlScalar(now));
  return { text, status, ...progress };
}

export interface ToggleResult {
  text: string;
  status: string;
  done: number;
  total: number;
}

/**
 * 勾选 / 取消勾选一个叶子子任务：写回复选框和完成日期，
 * 同步父项复选框、任务 status 与 updated。只做字符串层面的修改。
 */
export function toggleSubtaskDone(
  md: string,
  line: number,
  done: boolean,
  today: string,
  now: string,
): ToggleResult {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new TaskWriteError('完成日期格式不对');
  const f = fresh(md);
  const target = leafNodes(f.subtasks).find((node) => node.line === line);
  if (!target) throw new TaskWriteError('子任务不存在或不是最底层项');

  const index = lineIndexOf(f, line);
  if (index < 0 || index >= f.lines.length) throw new TaskWriteError('子任务行号越界');
  f.lines[index] = toggleLine(lineText(f, index), done, today);
  return finalizeTask(f.lines.join('\n'), String(f.fm.meta.status ?? '').trim(), now);
}

export interface TaskPatch {
  title?: string;
  status?: string;
  project?: string;
  due?: string;
  source?: string;
  background?: string;
  tags?: string[];
}

/** 改任务元数据与背景引用块；没传的字段不动 */
export function updateTask(md: string, patch: TaskPatch, now: string): string {
  let text = md;
  if (patch.title !== undefined) {
    const title = patch.title.trim();
    if (!title) throw new TaskWriteError('标题不能为空');
    text = setField(text, 'title', yamlScalar(title));
  }
  if (patch.status !== undefined) {
    const status = patch.status.trim();
    if (!status) throw new TaskWriteError('状态不能为空');
    text = setField(text, 'status', yamlScalar(status));
  }
  if (patch.project !== undefined) {
    text = setField(text, 'project', yamlScalar(patch.project.trim()));
  }
  if (patch.due !== undefined) {
    const due = patch.due.trim();
    if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due))
      throw new TaskWriteError('截止日期格式应为 YYYY-MM-DD');
    text = setField(text, 'due', due);
  }
  if (patch.source !== undefined) {
    text = setField(text, 'source', yamlScalar(patch.source.trim()));
  }
  if (patch.tags !== undefined) {
    const tags = patch.tags.map((t) => t.trim().replace(/[,[\]\n]/g, '')).filter(Boolean);
    text = setField(text, 'tags', `[${tags.join(', ')}]`);
  }
  if (patch.background !== undefined) text = setBackground(text, patch.background.trim());
  return setField(text, 'updated', yamlScalar(now));
}

function setBackground(md: string, background: string): string {
  const fm = parseFrontMatter(md);
  const prefix = md.slice(0, md.length - fm.body.length);
  const bodyLines = fm.body.split('\n');
  const quoteBlock = background ? background.split(/\r?\n/).map((l) => (l ? `> ${l}` : '>')) : [];
  // 找到正文里第一个连续引用块
  const start = bodyLines.findIndex((l) => /^\s*>/.test(l));
  if (start >= 0) {
    let end = start;
    while (end < bodyLines.length && /^\s*>/.test(bodyLines[end])) end += 1;
    const replacement = quoteBlock.length ? quoteBlock : ['> '];
    // 背景清空时保留一行空引用，避免模板结构被删掉
    bodyLines.splice(start, end - start, ...(background ? replacement : ['> ']));
  } else if (background) {
    const insertAt = bodyLines[0] === '' ? 1 : 0;
    bodyLines.splice(insertAt, 0, ...quoteBlock, '');
  }
  return prefix + bodyLines.join('\n');
}

/** 软删除：在 frontmatter 标记 deleted / deletedReason / deletedAt，文件留在原处 */
export function softDeleteTask(md: string, reason: string, now: string): string {
  const text = reason.trim();
  if (!text) throw new TaskWriteError('删除原因不能为空');
  let out = setField(md, 'deleted', 'true');
  out = setField(out, 'deletedReason', yamlScalar(text));
  out = setField(out, 'deletedAt', yamlScalar(now));
  return setField(out, 'updated', yamlScalar(now));
}

export function restoreTask(md: string, now: string): string {
  let out = removeField(md, 'deleted');
  out = removeField(out, 'deletedReason');
  out = removeField(out, 'deletedAt');
  return setField(out, 'updated', yamlScalar(now));
}

/** 子任务小节的行范围（0 开始，[start, end)）；没有这一节时补在「资料」前或文末 */
function subtaskSection(lines: string[], create: boolean): { start: number; end: number } | null {
  let start = lines.findIndex((l) => /^##\s+子任务\s*$/.test(l.replace(/\r$/, '')));
  if (start < 0) {
    if (!create) return null;
    let at = lines.findIndex((l) => /^##\s+/.test(l.replace(/\r$/, '')));
    if (at < 0) at = lines.length;
    if (at > 0 && lines[at - 1].trim() !== '') lines.splice(at, 0, '');
    lines.splice(at, 0, '## 子任务', '');
    start = at + (lines[at] === '' ? 1 : 0);
    // 重新定位，上面插入后标题的位置可能变了
    start = lines.findIndex((l) => /^##\s+子任务\s*$/.test(l.replace(/\r$/, '')));
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,2}\s+/.test(lines[i].replace(/\r$/, ''))) {
      end = i;
      break;
    }
  }
  return { start, end };
}

/** 节点的子树在行数组里的结束位置（不含）；包含缩进更深的内容和说明行 */
function subtreeEnd(lines: string[], index: number, sectionEnd: number): number {
  const baseWidth = leadingWidth(lines[index]);
  let end = index + 1;
  while (end < sectionEnd) {
    const raw = lines[end].replace(/\r$/, '');
    if (raw.trim() === '') {
      let j = end + 1;
      while (j < sectionEnd && lines[j].trim() === '') j += 1;
      if (j < sectionEnd && leadingWidth(lines[j].replace(/\r$/, '')) > baseWidth) {
        end = j;
        continue;
      }
      break;
    }
    if (/^#{1,2}\s+/.test(raw) || leadingWidth(raw) <= baseWidth) break;
    end += 1;
  }
  return end;
}

export function addSubtask(
  md: string,
  parentLine: number | null,
  textInput: string,
  now: string,
): string {
  const text = cleanSingleLine(textInput, '子任务内容');
  const f = fresh(md);
  const section = subtaskSection(f.lines, true)!;
  if (parentLine) {
    const parent = findNode(f.subtasks, parentLine);
    if (!parent) throw new TaskWriteError('父任务不存在');
    const index = lineIndexOf(f, parentLine);
    const end = subtreeEnd(f.lines, index, section.end);
    const indent = ' '.repeat(leadingWidth(lineText(f, index)) + 4);
    f.lines.splice(end, 0, `${indent}- [ ] ${text}`);
  } else {
    let insertAt = section.end;
    while (insertAt > section.start + 1 && f.lines[insertAt - 1].trim() === '') insertAt -= 1;
    // 小节是空的：标题后补一个空行再写
    if (insertAt === section.start + 1) f.lines.splice(insertAt, 0, '', `- [ ] ${text}`);
    else f.lines.splice(insertAt, 0, `- [ ] ${text}`);
  }
  return finalizeTask(f.lines.join('\n'), String(f.fm.meta.status ?? '').trim(), now).text;
}

function findNode(nodes: Subtask[], line: number): Subtask | undefined {
  for (const n of nodes) {
    if (n.line === line) return n;
    const child = findNode(n.children, line);
    if (child) return child;
  }
  return undefined;
}

export function editSubtask(md: string, line: number, textInput: string, now: string): string {
  const text = cleanSingleLine(textInput, '子任务内容');
  const f = fresh(md);
  const node = findNode(f.subtasks, line);
  if (!node) throw new TaskWriteError('子任务不存在');
  const index = lineIndexOf(f, line);
  const raw = lineText(f, index);
  const m = raw.match(ANY_ITEM_RE);
  if (!m) throw new TaskWriteError('这一行不是子任务');
  const mark = node.deleted ? '-' : m[3] === 'x' || m[3] === 'X' ? 'x' : ' ';
  const checkbox = m[3] !== undefined ? `[${mark}] ` : '';
  const suffix = node.deleted
    ? node.deletedAt
      ? ` @${node.deletedAt}`
      : ''
    : m[3] !== undefined && node.doneAt
      ? ` @${node.doneAt}`
      : '';
  f.lines[index] = `${m[1]}${m[2]}${checkbox}${text}${suffix}`;
  return finalizeTask(f.lines.join('\n'), String(f.fm.meta.status ?? '').trim(), now).text;
}

export function deleteSubtask(md: string, line: number, now: string): string {
  const f = fresh(md);
  const node = findNode(f.subtasks, line);
  if (!node) throw new TaskWriteError('子任务不存在');
  const section = subtaskSection(f.lines, false);
  if (!section) throw new TaskWriteError('没有子任务小节');
  const index = lineIndexOf(f, line);
  const end = subtreeEnd(f.lines, index, section.end);
  f.lines.splice(index, end - index);
  return finalizeTask(f.lines.join('\n'), String(f.fm.meta.status ?? '').trim(), now).text;
}

/** 软删除子任务：把复选框改成 [-]，保留文字并写 @日期，不再计入进度 */
export function softDeleteSubtask(md: string, line: number, now: string): string {
  const f = fresh(md);
  const node = findNode(f.subtasks, line);
  if (!node) throw new TaskWriteError('子任务不存在');
  if (node.deleted) throw new TaskWriteError('子任务已经是软删除状态');
  const index = lineIndexOf(f, line);
  const m = lineText(f, index).match(ANY_ITEM_RE);
  if (!m || m[3] === undefined) throw new TaskWriteError('这一行不是子任务复选框');
  const date = now.slice(0, 10);
  f.lines[index] = `${m[1]}${m[2]}[-] ${node.text} @${date}`;
  return finalizeTask(f.lines.join('\n'), String(f.fm.meta.status ?? '').trim(), now).text;
}

/** 恢复软删除的子任务：[-] 改回 [ ]，去掉删除日期 */
export function restoreSubtask(md: string, line: number, now: string): string {
  const f = fresh(md);
  const node = findNode(f.subtasks, line);
  if (!node) throw new TaskWriteError('子任务不存在');
  if (!node.deleted) throw new TaskWriteError('子任务没有被软删除');
  const index = lineIndexOf(f, line);
  const m = lineText(f, index).match(ANY_ITEM_RE);
  if (!m || m[3] === undefined) throw new TaskWriteError('这一行不是子任务复选框');
  f.lines[index] = `${m[1]}${m[2]}[ ] ${node.text}`;
  return finalizeTask(f.lines.join('\n'), String(f.fm.meta.status ?? '').trim(), now).text;
}

export interface NewTaskInput {
  title: string;
  id: string;
  date: string;
  now: string;
  project?: string;
  due?: string;
  background?: string;
  status?: string;
}

/** 按 templates/task.md 的结构生成新任务文件 */
export function createTaskMarkdown(input: NewTaskInput): string {
  const title = input.title.trim();
  if (!title) throw new TaskWriteError('标题不能为空');
  const due = (input.due ?? '').trim();
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due))
    throw new TaskWriteError('截止日期格式应为 YYYY-MM-DD');
  const background = (input.background ?? '').trim();
  const backgroundLines = background
    ? background.split(/\r?\n/).map((l) => (l ? `> 背景/目标：${l}` : '>'))
    : ['> 背景/目标：'];
  // 多行时只在第一行加前缀，后续行保持原文
  const quote = background
    ? background.split(/\r?\n/).map((l, i) => (i === 0 ? `> 背景/目标：${l}` : l ? `> ${l}` : '>'))
    : backgroundLines;
  return [
    '---',
    `title: ${yamlScalar(title)}`,
    `id: ${input.id}`,
    'type: task',
    `status: ${yamlScalar(input.status ?? '未开始')}`,
    `project: ${yamlScalar((input.project ?? '').trim())}`,
    `due: ${due}`,
    `created: ${input.now}`,
    `updated: ${input.now}`,
    'tags: []',
    'source: ',
    '---',
    '',
    ...quote,
    '',
    '## 节点',
    `- ${input.date} 创建：${title}`,
    '',
    '## 待决',
    '',
    '## 子任务',
    '',
    '## 资料',
    '',
  ].join('\n');
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug);
}
