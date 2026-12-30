import { parseFrontMatter } from './frontmatter.ts';
import type { Subtask } from './model.ts';
import { leafNodes, parseSubtasks } from './parse/task.ts';

const ITEM_RE = /^(\s*[-*]\s+)\[([ xX])\]\s+(.*)$/;
const DONE_AT_RE = /^(.*?)\s*@(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?$/s;
const FRONT_MATTER = /^---(\r?\n)([\s\S]*?)(\r?\n)---([ \t]*(?:\r?\n|$))/;

export class TaskWriteError extends Error {}

function setField(md: string, key: string, value: string): string {
  const m = md.match(FRONT_MATTER);
  if (!m) return md;
  const nl = m[1];
  const lines = m[2].split(/\r?\n/);
  const re = new RegExp(`^${key}[ \\t]*:`);
  const idx = lines.findIndex((line) => re.test(line));
  if (idx >= 0) lines[idx] = `${key}: ${value}`;
  else lines.push(`${key}: ${value}`);
  const next = `---${nl}${lines.join(nl)}${nl}---${m[4]}`;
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
  const fm = parseFrontMatter(md);
  const before = parseSubtasks(fm.body, fm.bodyLine);
  const target = leafNodes(before).find((node) => node.line === line);
  if (!target) throw new TaskWriteError('子任务不存在或不是最底层项');

  // 解析器报的行号与文件实际行号可能差 1（frontmatter 末尾空行），换算成真实行索引
  const actualBase = md.slice(0, md.length - fm.body.length).split('\n').length;
  const delta = actualBase - fm.bodyLine;
  const index = line + delta - 1;
  const lines = md.split('\n');
  if (index < 0 || index >= lines.length) throw new TaskWriteError('子任务行号越界');
  lines[index] = toggleLine(lines[index].replace(/\r$/, ''), done, today);

  // 重新解析一次，按勾选结果同步父项 [x] / [ ]
  const afterTarget = md.split('\n');
  afterTarget[index] = lines[index];
  const reparsed = parseSubtasks(parseFrontMatter(afterTarget.join('\n')).body, actualBase);
  const syncParent = (node: Subtask): boolean => {
    if (!node.children.length) return node.checkbox;
    const all: boolean = node.children.map(syncParent).every(Boolean);
    if (node.checkbox !== all) {
      const i = node.line - 1;
      lines[i] = setCheckbox(lines[i].replace(/\r$/, ''), all);
    }
    return all;
  };
  for (const root of reparsed) syncParent(root);

  const nextBody = lines.join('\n');
  const finalSubtasks = parseSubtasks(parseFrontMatter(nextBody).body, actualBase);
  const finalLeaves = leafNodes(finalSubtasks);
  const progress = {
    done: finalLeaves.filter((n) => n.checkbox).length,
    total: finalLeaves.length,
  };
  const prevStatus = String(fm.meta.status ?? '').trim();
  let status = prevStatus;
  if (progress.total && progress.done === progress.total) status = '已完成';
  else if (prevStatus === '已完成') status = progress.done ? '进行中' : '未开始';
  else if (progress.done && prevStatus === '未开始') status = '进行中';

  let text = nextBody;
  if (status !== prevStatus) text = setField(text, 'status', status);
  text = setField(text, 'updated', now);
  return { text, status, ...progress };
}
