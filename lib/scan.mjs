// 扫描日志仓库：每天流水、issues、learning、reports。
// 只依赖 node 内置模块，供 server 和测试共用。
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { splitFrontMatter, docTitle } from '../public/meta.js';

// 日志根目录：默认是本文件所在仓库，也可以用 --dir <路径> 或 LOG_ROOT 指到别处。
function resolveRoot() {
  const args = process.argv.slice(2);
  const eq = args.find((a) => a.startsWith('--dir='));
  const i = args.indexOf('--dir');
  const fromArg = eq ? eq.slice(6) : i > -1 ? args[i + 1] : '';
  const cand = fromArg || process.env.LOG_ROOT || '';
  return cand
    ? path.resolve(cand)
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
}

export const ROOT = resolveRoot();

async function listMd(dir) {
  try {
    return (await fs.readdir(dir)).filter((f) => f.endsWith('.md')).sort();
  } catch {
    return [];
  }
}

async function listDirs(dir) {
  try {
    return (await fs.readdir(dir, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function weekdayOf(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? '' : WEEKDAYS[d.getUTCDay()];
}

// 只允许仓库内 + .md 文件，防目录穿越
export function safePath(p) {
  if (typeof p !== 'string' || !p.trim()) throw Object.assign(new Error('缺少 path'), { status: 400 });
  const abs = path.resolve(ROOT, p);
  const rel = path.relative(ROOT, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw Object.assign(new Error('路径越界'), { status: 403 });
  if (rel.split(path.sep).some((s) => s.startsWith('.') && s)) throw Object.assign(new Error('路径越界'), { status: 403 });
  if (!abs.endsWith('.md')) throw Object.assign(new Error('只允许 .md'), { status: 415 });
  return abs;
}

const TAG_RE = /(?:^|[\s(（])#([\p{L}\p{N}_-]+)/gu;

// 归属标签：决定这条记录属于哪类工作，汇报时只取 work
export const DOMAINS = ['work', 'study', 'meta'];
export const DOMAIN_LABEL = { work: '工作', study: '学习', meta: '本项目', other: '未分类' };

export function domainOf(tags) {
  return tags.find((t) => DOMAINS.includes(t)) || 'other';
}

export function extractTags(text) {
  return [...text.matchAll(TAG_RE)].map((m) => m[1]);
}

export function extractLinks(text) {
  return [...text.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)].map((m) => m[1].trim());
}

/**
 * 解析每天的 markdown：取 "## 流水" 小节里的条目，"## 工作整理" "## 其他整理" 留作 summary。
 * 条目格式：- [ ] HH:MM #tag 内容，缩进行算上一条的子项。
 */
export function parseDay(md, filePath = '') {
  const lines = md.split('\n');
  const title = (lines.find((l) => l.startsWith('# ')) || '').slice(2).trim();
  const date = (filePath.match(/(\d{4}-\d{2}-\d{2})/) || [])[1] || '';
  const weekday = title.split(/\s+/).pop() || weekdayOf(date);

  const entries = [];
  // 整理节（"## 工作整理" "## 其他整理"）：各自连标题一起保留，空节不要
  const summaryBlocks = [];
  let section = '';
  for (const raw of lines) {
    if (/^##\s/.test(raw)) {
      section = /流水/.test(raw) ? 'flow' : /整理/.test(raw) ? 'summary' : '';
      if (section === 'summary') summaryBlocks.push({ head: raw.trim(), body: [] });
      continue;
    }
    if (section === 'summary') {
      if (!raw.trim().startsWith('<!--')) summaryBlocks[summaryBlocks.length - 1].body.push(raw);
      continue;
    }
    if (section !== 'flow') continue;
    if (!raw.trim() || raw.trim().startsWith('<!--')) continue;
    const m = raw.match(/^(\s*)(?:[-*])\s+(?:\[([ xX])\]\s+)?(?:(\d{1,2}:\d{2})\s+)?(.*)$/);
    if (!m) continue;
    const indent = Math.floor(m[1].replace(/\t/g, '  ').length / 2);
    const text = m[4].trim();
    if (!text) continue;
    entries.push({
      time: m[3] || '',
      text,
      tags: extractTags(text),
      links: extractLinks(text),
      checkbox: m[2] ? m[2].toLowerCase() === 'x' : null,
      indent,
    });
  }

  for (const e of entries) e.domain = domainOf(e.tags);

  // 顶层条目带出它下面的子项：找最近的、缩进更小的条目当父级
  const root = [];
  const stack = [];
  for (const e of entries) {
    while (stack.length && stack[stack.length - 1].indent >= e.indent) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent) (parent.children ||= []).push(e);
    else root.push(e);
    stack.push(e);
  }

  const counts = {};
  const walk = (list) => list.forEach((e) => {
    e.tags.forEach((t) => { counts[t] = (counts[t] || 0) + 1; });
    if (e.children) walk(e.children);
  });
  walk(root);

  const flat = [];
  const flatten = (list, depth = 0) => list.forEach((e) => {
    flat.push({ ...e, depth, children: undefined });
    if (e.children) flatten(e.children, depth + 1);
  });
  flatten(root);

  return {
    date,
    weekday,
    title,
    path: filePath,
    // 整理节的 markdown（用户要求时才写），都没写就是空串
    summary: summaryBlocks
      .map((b) => ({ head: b.head, body: b.body.join('\n').trim() }))
      .filter((b) => b.body)
      .map((b) => `${b.head}\n\n${b.body}`)
      .join('\n\n'),
    entries: flat,
    counts,
    todos: flat.filter((e) => e.tags.includes('todo')),
    openTodos: flat.filter((e) => e.tags.includes('todo') && e.checkbox !== true),
  };
}

async function readText(abs) {
  try {
    return await fs.readFile(abs, 'utf8');
  } catch {
    return '';
  }
}

// 笔记文件名约定为 <topic>-<slug>.md，取主题前缀；没有 - 的归为"其他"
export function noteTopic(file) {
  const base = file.replace(/\.md$/, '');
  const i = base.indexOf('-');
  return i > 0 ? base.slice(0, i) : '其他';
}

// 文档里的 TODO 复选框：总条数和已勾选数，用来在侧栏/首页显示学习进度
export function progressOf(md) {
  let done = 0;
  let total = 0;
  for (const line of String(md || '').split('\n')) {
    const m = line.match(/^\s*[-*]\s+\[([ xX])\]/);
    if (!m) continue;
    total++;
    if (m[1].toLowerCase() === 'x') done++;
  }
  return { done, total };
}

export async function scanTree() {
  // 每日流水
  const days = [];
  const dailyDir = path.join(ROOT, 'daily');
  for (const y of await listDirs(dailyDir)) {
    if (!/^\d{4}$/.test(y)) continue;
    for (const f of await listMd(path.join(dailyDir, y))) {
      const rel = `daily/${y}/${f}`;
      const day = parseDay(await readText(path.join(ROOT, rel)), rel);
      if (day.date) days.push(day);
    }
  }
  days.sort((a, b) => b.date.localeCompare(a.date));

  // 问题
  const issues = [];
  for (const f of await listMd(path.join(ROOT, 'issues'))) {
    const rel = `issues/${f}`;
    const { meta, body } = splitFrontMatter(await readText(path.join(ROOT, rel)));
    issues.push({
      path: rel,
      title: docTitle(meta, body, f),
      // 新文档状态写在元数据里；旧文档是正文里的"状态：xx"
      status: String(meta.status || (body.match(/状态[:：]\s*(.+)/) || [])[1] || '进行中').replace(/<!--.*?-->/g, '').trim(),
      date: String(meta.created || (f.match(/(\d{4}-\d{2}-\d{2})/) || [])[1] || '').slice(0, 10),
      updated: String(meta.updated || ''),
    });
  }
  issues.sort((a, b) => b.date.localeCompare(a.date));

  // 学习：两类文档
  //   kind=plan  学习计划：plan.md 主线、weekly/ 周计划（新的在前）、roadmaps/ 路线
  //   kind=note  学习笔记：notes/<topic>-<slug>.md，group 取文件名里的 topic，按文件名排序让同主题挨在一起
  const learning = [];
  const dirs = [
    ['learning', 'plan', () => '主线', false, (f) => f === 'plan.md'],
    ['learning/weekly', 'plan', () => '周计划', true],
    ['learning/roadmaps', 'plan', () => '路线', false],
    ['learning/notes', 'note', (meta, f) => noteTopic(f), false],
  ];
  for (const [dir, kind, groupOf, newestFirst, only = () => true] of dirs) {
    const files = (await listMd(path.join(ROOT, dir))).filter(only);
    for (const f of newestFirst ? files.reverse() : files) {
      const rel = `${dir}/${f}`;
      const { meta, body } = splitFrontMatter(await readText(path.join(ROOT, rel)));
      learning.push({
        path: rel,
        title: docTitle(meta, body, f),
        kind,
        group: String(groupOf(meta, f)),
        status: String(meta.status || ''),
        progress: progressOf(body),
        updated: String(meta.updated || ''),
      });
    }
  }

  // 汇报
  const reports = [];
  for (const f of (await listMd(path.join(ROOT, 'reports'))).reverse()) {
    const rel = `reports/${f}`;
    const { meta, body } = splitFrontMatter(await readText(path.join(ROOT, rel)));
    reports.push({ path: rel, title: docTitle(meta, body, f) });
  }

  const tagCounts = {};
  for (const d of days) for (const [t, n] of Object.entries(d.counts)) tagCounts[t] = (tagCounts[t] || 0) + n;

  const domainCounts = { work: 0, study: 0, meta: 0, other: 0 };
  for (const d of days) for (const e of d.entries) domainCounts[e.domain] = (domainCounts[e.domain] || 0) + 1;

  // 没写归属标签的条目：不进汇报，前端会单独提示
  const untagged = days.flatMap((d) =>
    d.entries.filter((e) => e.domain === 'other').map((e) => ({ ...e, date: d.date, path: d.path })));

  return {
    days, issues, learning, reports, tagCounts, domainCounts, untagged,
    openTodos: days.flatMap((d) => d.openTodos.map((t) => ({ ...t, date: d.date, path: d.path }))),
  };
}

// 用文件 mtime/size 生成版本号，前端据此自动刷新
export async function revOf() {
  const files = [];
  const push = async (abs) => {
    try {
      const st = await fs.stat(abs);
      files.push(`${abs}:${st.mtimeMs}:${st.size}`);
    } catch { /* ignore */ }
  };
  for (const y of await listDirs(path.join(ROOT, 'daily'))) {
    if (!/^\d{4}$/.test(y)) continue;
    for (const f of await listMd(path.join(ROOT, 'daily', y))) await push(path.join(ROOT, 'daily', y, f));
  }
  for (const d of ['issues', 'learning', 'learning/weekly', 'learning/roadmaps', 'learning/notes', 'reports']) {
    for (const f of await listMd(path.join(ROOT, d))) await push(path.join(ROOT, d, f));
  }
  return crypto.createHash('sha1').update(files.sort().join('|')).digest('hex').slice(0, 12);
}

export async function readMarkdown(relPath) {
  const abs = safePath(relPath);
  const md = await fs.readFile(abs, 'utf8');
  const st = await fs.stat(abs);
  return { path: path.relative(ROOT, abs).split(path.sep).join('/'), markdown: md, mtime: st.mtimeMs };
}
