/**
 * 一次性对照脚本（不进常规测试）：
 * 对同一个仓库分别跑旧 web/lib/scan.mjs 和新 web/core，比较天数和条目数、任务进度、路线进度。
 * 用法：LOG_ROOT=/path/to/repo node web/test/compare-old.ts
 */
import path from 'node:path';
import { loadConfig } from '../core/config.ts';
import { loadRepo } from '../core/scan.ts';
import { scanTree } from '../lib/scan.mjs';

const root = process.env.LOG_ROOT || path.resolve(import.meta.dirname, '../..');
const config = await loadConfig(root);
const docs = await loadRepo(root, config);
const old = await scanTree();

const days = docs.filter((d) => d.kind === 'day');
const tasks = docs.filter((d) => d.kind === 'task');
const roadmaps = docs.filter((d) => d.kind === 'roadmap');
const issues = docs.filter((d) => d.kind === 'issue');

const oldEntries = old.days.reduce(
  (a: number, d: { entries: unknown[] }) => a + d.entries.length,
  0,
);
const newEntries = days.reduce((a, d) => a + d.flat.length, 0);

const rows: [string, unknown, unknown][] = [
  ['天数', old.days.length, days.length],
  ['流水条数', oldEntries, newEntries],
  ['任务数', old.tasks.length, tasks.length],
  [
    '路线数',
    old.learning.filter((l: { kind: string }) => l.kind === 'plan' && l.group === '路线').length,
    roadmaps.length,
  ],
  ['问题数', old.issues.length, issues.length],
  [
    '未分类条目',
    old.untagged.length,
    days.reduce((a, d) => a + d.flat.filter((e) => e.domain === 'other').length, 0),
  ],
];

for (const [name, a, b] of rows) {
  console.log(`${a === b ? '  ' : '≠ '}${name}: 旧 ${a} / 新 ${b}`);
}

for (const task of tasks) {
  const prev = old.tasks.find((t: { id: string }) => t.id === task.id);
  if (!prev) {
    console.log(`≠ 任务 ${task.id} 只在新解析里出现`);
    continue;
  }
  const same =
    prev.progress.done === task.progress.done && prev.progress.total === task.progress.total;
  if (!same)
    console.log(
      `≠ 任务 ${task.id} 进度: 旧 ${prev.progress.done}/${prev.progress.total} / 新 ${task.progress.done}/${task.progress.total}`,
    );
}

for (const roadmap of roadmaps) {
  const prev = old.learning.find((l: { path: string }) => l.path === roadmap.path);
  if (!prev) continue;
  const same =
    prev.progress.done === roadmap.progress.done && prev.progress.total === roadmap.progress.total;
  if (!same)
    console.log(
      `≠ 路线 ${roadmap.path}: 旧 ${prev.progress.done}/${prev.progress.total} / 新 ${roadmap.progress.done}/${roadmap.progress.total}`,
    );
}

for (const issue of issues) {
  const prev = old.issues.find((i: { path: string }) => i.path === issue.path);
  if (prev && prev.status !== issue.status)
    console.log(`≠ 问题 ${issue.path}: 旧「${prev.status}」/ 新「${issue.status}」`);
}
