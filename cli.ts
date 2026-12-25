#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { access, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './core/config.ts';
import { fixDay } from './core/fix.ts';
import { parseFrontMatter, str } from './core/frontmatter.ts';
import { filterBaseline, loadBaseline } from './core/lint/baseline.ts';
import { lintDocs } from './core/lint/index.ts';
import { diff, MIGRATIONS } from './core/migrate/index.ts';
import type { Config } from './core/model.ts';
import { listContentFiles, loadRepo } from './core/scan.ts';
import { tidyDay } from './core/tidy.ts';

const WEB_DIR = path.dirname(fileURLToPath(import.meta.url));

function rootFromArgs(): string {
  const args = process.argv.slice(2);
  const eq = args.find((a) => a.startsWith('--dir='));
  const i = args.indexOf('--dir');
  const fromArg = eq ? eq.slice(6) : i > -1 ? args[i + 1] : '';
  const cand = fromArg || process.env.LOG_ROOT || '';
  if (cand) return path.resolve(cand);
  // 内容目录里跑用当前目录；工具仓库里跑用同级的 content/
  const cwd = process.cwd();
  if (existsSync(path.join(cwd, 'log.config.yaml'))) return cwd;
  const sibling = path.resolve(WEB_DIR, '..', 'content');
  if (existsSync(path.join(sibling, 'log.config.yaml'))) return sibling;
  throw new Error(
    '找不到日志仓库：用 --dir <目录> 或 LOG_ROOT 指定，或在含 log.config.yaml 的目录里运行',
  );
}

const ROOT = rootFromArgs();

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

/** 取 `--name value` 或 `--name=value` 的值 */
function flagValue(name: string): string {
  const args = process.argv.slice(2);
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = args.indexOf(name);
  return i > -1 ? (args[i + 1] ?? '') : '';
}

function out(line = ''): void {
  process.stdout.write(`${line}\n`);
}

async function cmdLint(): Promise<number> {
  const config = await loadConfig(ROOT);
  const docs = await loadRepo(ROOT, config);
  const changed = hasFlag('--changed') ? changedFiles() : null;
  let problems = await lintDocs({ root: ROOT, config, docs });
  if (changed) problems = problems.filter((p) => changed.has(p.file));
  const baselinePath = flagValue('--baseline');
  if (baselinePath) {
    const baseline = await loadBaseline(path.resolve(ROOT, baselinePath));
    problems = filterBaseline(problems, baseline);
  }
  const shown = hasFlag('--quiet') ? problems.filter((p) => p.level === 'error') : problems;
  if (hasFlag('--json')) {
    out(
      JSON.stringify(
        { problems: shown, errors: shown.filter((p) => p.level === 'error').length },
        null,
        2,
      ),
    );
  } else {
    for (const p of shown) out(`${p.file}:${p.line} ${p.level} ${p.rule} ${p.message}`);
    const errors = problems.filter((p) => p.level === 'error').length;
    const warns = problems.length - errors;
    out(`\n${errors} error, ${warns} warn`);
  }
  return shown.some((p) => p.level === 'error') ? 1 : 0;
}

function changedFiles(): Set<string> | null {
  const set = new Set<string>();
  try {
    const diffOut = execFileSync('git', ['diff', '--name-only', 'HEAD', '--'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    for (const f of diffOut.split('\n')) if (f.endsWith('.md')) set.add(f);
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    for (const f of untracked.split('\n')) if (f.endsWith('.md')) set.add(f);
  } catch {
    /* 不是 git 仓库时全部检查 */
    return null;
  }
  return set;
}

async function cmdTidy(date: string): Promise<number> {
  const target = date || yesterday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(target)) {
    out('用法：log tidy [YYYY-MM-DD] [--write]（不写日期默认前一天）');
    return 2;
  }
  const rel = `daily/${target.slice(0, 4)}/${target}.md`;
  let before: string;
  try {
    before = await readFile(path.join(ROOT, rel), 'utf8');
  } catch {
    out(`${rel} 不存在`);
    return 1;
  }
  const result = tidyDay(before);
  if (!result.changed) {
    out(`${rel}：${result.skipped ?? '顺序已对'}`);
    return 0;
  }
  if (hasFlag('--write')) {
    await writeFile(path.join(ROOT, rel), result.text, 'utf8');
    out(`改：${rel}（挪了 ${result.moved} 条）`);
  } else {
    out(diff(rel, before, result.text));
    out(`\n${result.moved} 条顺序不对，加 --write 才写入`);
  }
  return 0;
}

async function cmdFix(date: string): Promise<number> {
  const target = date || yesterday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(target)) {
    out('用法：log fix [YYYY-MM-DD] [--write]（不写日期默认前一天）');
    return 2;
  }
  const rel = `daily/${target.slice(0, 4)}/${target}.md`;
  let before: string;
  try {
    before = await readFile(path.join(ROOT, rel), 'utf8');
  } catch {
    out(`${rel} 不存在`);
    return 1;
  }
  const result = fixDay(before);
  if (result.stuck.length)
    out(`${rel}：第 ${result.stuck.join('、')} 行找不到可切的标点，留着没动`);
  if (!result.split) {
    if (!result.stuck.length) out(`${rel}：没有超过 120 字的根条目`);
    return 0;
  }
  if (hasFlag('--write')) {
    await writeFile(path.join(ROOT, rel), result.text, 'utf8');
    out(`改：${rel}（拆了 ${result.split} 条）`);
  } else {
    out(diff(rel, before, result.text));
    out(`\n${result.split} 条超长，加 --write 才写入`);
  }
  return 0;
}

async function cmdMigrate(name: string): Promise<number> {
  const migration = MIGRATIONS[name];
  if (!migration) {
    out(`用法：log migrate <${Object.keys(MIGRATIONS).join('|')}> [--write]`);
    return 2;
  }
  const write = hasFlag('--write');
  const files = await listContentFiles(ROOT);
  let changed = 0;
  for (const file of files) {
    const abs = path.join(ROOT, file);
    const before = await readFile(abs, 'utf8');
    const dest = migration.rename?.(file) ?? file;
    const renamed = dest !== file;
    const after = migration.apply(file, before);
    const edited = after !== null && after !== before;
    if (!renamed && !edited) continue;
    changed++;
    if (!write) {
      if (renamed) out(`移：${file} → ${dest}`);
      if (edited) out(diff(renamed ? dest : file, before, after));
      continue;
    }
    const destAbs = path.join(ROOT, dest);
    if (renamed && (await exists(destAbs))) {
      out(`目标已存在：${dest}`);
      return 1;
    }
    if (renamed) await mkdir(path.dirname(destAbs), { recursive: true });
    await writeFile(destAbs, after ?? before, 'utf8');
    if (renamed) {
      await rm(abs);
      out(`移：${file} → ${dest}`);
    } else {
      out(`改：${file}`);
    }
  }
  out(`\n${changed} 个文件${write ? '已写入' : '有改动（加 --write 才写入）'}`);
  return 0;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function isoWeek(date: Date): { year: number; week: number } {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year: d.getUTCFullYear(), week };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function dateTime(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function today(): string {
  return dateTime().slice(0, 10);
}

function yesterday(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function fillTemplate(name: string, values: Record<string, string>): Promise<string> {
  let text: string;
  try {
    text = await readFile(path.join(ROOT, 'templates', name), 'utf8');
  } catch {
    throw new Error(`找不到模板 templates/${name}`);
  }
  return text.replace(/\{\{([A-Z]+)\}\}/g, (m, key: string) => values[key] ?? m);
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function writeNew(rel: string, content: string): Promise<void> {
  const abs = path.join(ROOT, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  if (await exists(abs)) {
    out(`${rel} 已存在，没有覆盖`);
    return;
  }
  await writeFile(abs, content, 'utf8');
  out(rel);
}

function checkSlug(slug: string): void {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
    throw new Error(`slug 只能用小写字母、数字和 -：${slug}`);
  }
}

async function nextTaskId(): Promise<string> {
  let max = 0;
  try {
    for (const f of await readdir(path.join(ROOT, 'tasks'))) {
      if (!f.endsWith('.md')) continue;
      const { meta } = parseFrontMatter(await readFile(path.join(ROOT, 'tasks', f), 'utf8'));
      const m = str(meta, 'id').match(/^T-0*(\d+)$/);
      if (m) max = Math.max(max, Number(m[1]));
    }
  } catch {
    /* 还没有任务 */
  }
  return `T-${String(max + 1).padStart(3, '0')}`;
}

async function cmdNew(kind: string, args: string[]): Promise<number> {
  const now = dateTime();
  const date = today();
  if (kind === 'day' || !kind) {
    const y = date.slice(0, 4);
    const weekday = WEEKDAYS[new Date(`${date}T00:00:00`).getDay()];
    await writeNew(
      `daily/${y}/${date}.md`,
      await fillTemplate('daily.md', { DATE: date, WEEKDAY: weekday }),
    );
    return 0;
  }
  if (kind === 'task') {
    const [slug, ...rest] = args;
    checkSlug(slug ?? '');
    const title = rest.join(' ');
    const id = await nextTaskId();
    await writeNew(
      `tasks/${slug}.md`,
      await fillTemplate('task.md', { TITLE: title, ID: id, DATETIME: now, DATE: date }),
    );
    out(`编号：${id}`);
    return 0;
  }
  if (kind === 'issue') {
    const [slug, ...rest] = args;
    checkSlug(slug ?? '');
    await writeNew(
      `issues/${date}-${slug}.md`,
      await fillTemplate('issue.md', { TITLE: rest.join(' '), DATETIME: now }),
    );
    return 0;
  }
  if (kind === 'note') {
    const [slug, ...rest] = args;
    checkSlug(slug ?? '');
    const topic = slug.split('-')[0] ?? '';
    await writeNew(
      `learning/notes/${slug}.md`,
      await fillTemplate('note.md', {
        TITLE: rest.join(' '),
        DATETIME: now,
        TOPIC: topic,
        SOURCE: '',
      }),
    );
    return 0;
  }
  if (kind === 'daily') {
    const rest = [...args];
    let day = date;
    if (/^\d{4}-\d{2}-\d{2}$/.test(rest[0] ?? '')) day = rest.shift() ?? date;
    if (Number.isNaN(new Date(`${day}T00:00:00`).getTime())) {
      out(`日期无效：${day}`);
      return 2;
    }
    await writeNew(
      `learning/daily/${day}.md`,
      await fillTemplate('daily-note.md', {
        TITLE: rest.join(' ') || `${day} 开发实践`,
        DATETIME: now,
      }),
    );
    return 0;
  }
  if (kind === 'roadmap') {
    const [topic, ...rest] = args;
    checkSlug(topic ?? '');
    await writeNew(
      `learning/roadmaps/${topic}.md`,
      await fillTemplate('roadmap.md', { TITLE: rest.join(' '), DATETIME: now }),
    );
    return 0;
  }
  if (kind === 'weekly') {
    const d = new Date(`${date}T00:00:00`);
    const { year, week } = isoWeek(d);
    const label = `${year}-W${pad(week)}`;
    const monday = new Date(d);
    monday.setDate(monday.getDate() - ((d.getDay() + 6) % 7));
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    const range = `${pad(monday.getMonth() + 1)}-${pad(monday.getDate())} – ${pad(sunday.getMonth() + 1)}-${pad(sunday.getDate())}`;
    await writeNew(
      `learning/weekly/${label}.md`,
      await fillTemplate('weekly.md', { WEEK: label, RANGE: range, DATETIME: now }),
    );
    return 0;
  }
  if (kind === 'report') {
    const period = args[0] ?? '';
    if (!period) {
      out('用法：log new report <2026-W48 | 2026-11>');
      return 2;
    }
    await writeNew(
      `reports/${period}.md`,
      await fillTemplate('report.md', { TITLE: period, PERIOD: period, DATETIME: now }),
    );
    return 0;
  }
  out('用法：log new [day|daily|task|issue|note|roadmap|weekly|report] ...');
  return 2;
}

async function cmdTasks(): Promise<number> {
  const config: Config = await loadConfig(ROOT);
  const docs = await loadRepo(ROOT, config);
  const tasks = docs.filter((d) => d.kind === 'task');
  for (const t of tasks) out(`${t.id || '-'}\t${t.status}\t${t.title}\t${t.path}`);
  if (!tasks.length) out('还没有任务');
  return 0;
}

async function main(): Promise<number> {
  // 跳过 --dir 及其取值；其余 flag 的值留在数组里也不影响命令分发
  const raw = process.argv.slice(2);
  const args: string[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === '--dir') {
      i += 1;
      continue;
    }
    if (!raw[i].startsWith('--')) args.push(raw[i]);
  }
  const [cmd, ...rest] = args;
  if (cmd === 'lint') return cmdLint();
  if (cmd === 'tidy') return cmdTidy(rest[0] ?? '');
  if (cmd === 'fix') return cmdFix(rest[0] ?? '');
  if (cmd === 'migrate') return cmdMigrate(rest[0] ?? '');
  if (cmd === 'new') return cmdNew(rest[0] ?? 'day', rest.slice(1));
  if (cmd === 'tasks') return cmdTasks();
  out('用法：log <lint|tidy|fix|migrate|new|tasks>');
  out('  lint [--changed] [--quiet] [--json] [--baseline <file>]');
  out('  tidy [YYYY-MM-DD] [--write]  流水按时间排回（默认前一天）');
  out('  fix [YYYY-MM-DD] [--write]   超 120 字的标题拆成子要点（默认前一天）');
  out(`  migrate <${Object.keys(MIGRATIONS).join('|')}> [--write]`);
  out('  new [day|task|issue|note|roadmap|weekly|report] ...');
  out('  tasks');
  return cmd ? 2 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
