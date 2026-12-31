import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseConfig } from '../core/config.ts';
import { lintDocs } from '../core/lint/index.ts';
import { parseDoc } from '../core/parse/doc.ts';
import { loadRepo } from '../core/scan.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/repo');
const config = parseConfig(await readFile(path.join(ROOT, 'log.config.yaml'), 'utf8'));
const docs = await loadRepo(ROOT, config);
const problems = await lintDocs({
  root: ROOT,
  config,
  docs,
  now: new Date('2026-12-03T12:00:00'),
});
const rules = problems.map((p) => p.rule);

test('lint：缺归属、缺类型、时间倒序（warn，次日 tidy 排回）', () => {
  const missing = problems.filter((p) => p.rule === 'entry-domain');
  assert.equal(missing.length, 1);
  assert.equal(problems.filter((p) => p.rule === 'entry-type').length, 2);
  const order = problems.filter((p) => p.rule === 'entry-order');
  assert.equal(order.length, 1);
  assert.equal(order[0].level, 'warn');
});

test('lint：未知标签和废弃节点类型', () => {
  assert.ok(rules.includes('entry-unknown-tag'));
  assert.ok(rules.includes('task-node-type'));
});

test('lint：勾选叶子缺完成日期', () => {
  const hit = problems.find((p) => p.rule === 'task-done-date');
  assert.ok(hit);
  assert.match(hit.message, /只勾了没写日期|导出接口/);
});

test('lint：总结缺 period、文档有一级标题', () => {
  assert.ok(
    problems.some((p) => p.rule === 'meta-required' && p.file.includes('reports/2026-W48')),
  );
  assert.ok(problems.some((p) => p.rule === 'doc-h1' && p.file.includes('old-style')));
});

test('lint：代码块里的 # 注释不算一级标题', async () => {
  const text = [
    '---',
    'title: 代码块',
    'type: note',
    'created: 2026-12-01 00:00:00',
    'updated: 2026-12-01 00:00:00',
    '---',
    '',
    '正文。',
    '',
    '```bash',
    '# 这是注释，不是标题',
    '```',
    '',
  ].join('\n');
  const doc = parseDoc(text, 'learning/notes/code-fence.md', config);
  const got = await lintDocs({
    root: ROOT,
    config,
    docs: [doc],
    now: new Date('2026-12-03T12:00:00'),
  });
  assert.ok(!got.some((p) => p.rule === 'doc-h1'));
});

test('lint：只有根条目标题受 120 字限制，子要点不限', async () => {
  const long = '很'.repeat(130);
  const text = [
    '---',
    'title: 2026-12-01 周二',
    'type: daily',
    'created: 2026-12-01 00:00:00',
    'updated: 2026-12-01 00:00:00',
    '---',
    '',
    '## 流水',
    `- 10:00 #work #done ${long}`,
    `    - ${long}`,
    '',
  ].join('\n');
  const doc = parseDoc(text, 'daily/2026/2026-12-01.md', config);
  const got = await lintDocs({
    root: ROOT,
    config,
    docs: [doc],
    now: new Date('2026-12-03T12:00:00'),
  });
  const hits = got.filter((p) => p.rule === 'entry-long');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 9);
  assert.equal(hits[0].level, 'error');
});

test('lint：附件索引里的文件名链接按附件算', () => {
  assert.ok(!problems.some((p) => p.rule === 'link-missing' && p.file === 'attachments/README.md'));
});

test('lint：绝对路径和未登记附件', () => {
  assert.ok(problems.some((p) => p.rule === 'link-absolute'));
  assert.ok(
    problems.some((p) => p.rule === 'attachment-unindexed' && p.message.includes('missing.png')),
  );
});

test('lint：project 不在词表', () => {
  assert.ok(!problems.some((p) => p.rule === 'task-project'));
});

test('lint：软删除子任务缺日期', async () => {
  const text = [
    '---',
    'title: 软删除子任务',
    'id: T-099',
    'type: task',
    'status: 未开始',
    'created: 2026-12-01 00:00:00',
    'updated: 2026-12-01 00:00:00',
    '---',
    '',
    '## 子任务',
    '',
    '- [-] 不需要做但没写日期',
    '',
  ].join('\n');
  const doc = parseDoc(text, 'tasks/cancel-date.md', config);
  const got = await lintDocs({
    root: ROOT,
    config,
    docs: [doc],
    now: new Date('2026-12-03T12:00:00'),
  });
  assert.ok(got.some((p) => p.rule === 'task-cancel-date' && p.level === 'error'));
});

test('lint：加粗紧邻全角标点导致未渲染时告警 md-strong', async () => {
  const text = [
    '---',
    'title: 加粗',
    'type: note',
    'created: 2026-12-01 00:00:00',
    'updated: 2026-12-01 00:00:00',
    '---',
    '',
    '**正向隧道（`-L`）**是本机发起连接，**反向隧道**（`-R`）正常。',
    '',
    '行内代码 `**不检查**` 不算。',
    '',
  ].join('\n');
  const doc = parseDoc(text, 'learning/notes/strong.md', config);
  const got = await lintDocs({
    root: ROOT,
    config,
    docs: [doc],
    now: new Date('2026-12-03T12:00:00'),
  });
  const hits = got.filter((p) => p.rule === 'md-strong');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].level, 'warn');
});
