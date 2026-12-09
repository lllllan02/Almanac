import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseConfig } from '../core/config.ts';
import { parseDay } from '../core/parse/day.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/repo');
const config = parseConfig(await readFile(path.join(ROOT, 'log.config.yaml'), 'utf8'));
const md = await readFile(path.join(ROOT, 'daily/2026/2026-12-01.md'), 'utf8');
const day = parseDay(md, 'daily/2026/2026-12-01.md', config);

test('流水：标题、时间和树结构', () => {
  assert.equal(day.date, '2026-12-01');
  assert.equal(day.weekday, '周一');
  assert.equal(day.entries.length, 5);
  assert.equal(day.flat.length, 9);
  assert.equal(day.entries[0].time, '09:10');
  assert.equal(day.entries[0].children.length, 2);
  assert.equal(day.entries[0].children[0].line, 18);
});

test('流水：子要点继承归属和类型', () => {
  const decision = day.entries[1];
  assert.equal(decision.domain, 'work');
  assert.deepEqual(decision.types, ['decision']);
  assert.equal(decision.children[0].domain, 'work');
  assert.deepEqual(decision.children[0].types, ['decision']);
});

test('流水：flat 按树顺序带层级，供 Almanac 缩进', () => {
  assert.deepEqual(
    day.flat.map((e) => e.depth),
    [0, 1, 1, 0, 1, 1, 0, 0, 0],
  );
  // 根条目和 flat 里的同一行层级一致
  assert.equal(day.entries[0].depth, 0);
  assert.equal(day.entries[0].children[0].depth, 1);
});

test('流水：行内代码和色值不算标签', () => {
  const all = day.flat.flatMap((e) => e.tags);
  assert.ok(!all.includes('3f51c7'));
  assert.ok(!all.includes('sourceId'));
  assert.ok(all.includes('work'));
  assert.ok(all.includes('done'));
});

test('流水：标签只认行首，正文里的 #id / #4 不算', () => {
  const md2 = [
    '# 2026-01-02 周五',
    '',
    '## 流水',
    '',
    '- 09:00 #work #done 最近一轮压成一行 #id + 状态',
    '    - 停用后仍显示 #4 和 20 个任务',
    '',
  ].join('\n');
  const d = parseDay(md2, 'daily/2026/2026-01-02.md', config);
  assert.deepEqual(d.entries[0].tags, ['work', 'done']);
  assert.deepEqual(d.entries[0].children[0].tags, []);
  assert.equal(d.entries[0].children[0].domain, 'work');
  assert.deepEqual(d.entries[0].children[0].types, ['done']);
});

test('整理节取节名和正文，丢掉没有正文的小节', () => {
  assert.equal(day.summary.length, 2);
  assert.equal(day.summary[0].head, '工作整理');
  assert.match(day.summary[0].body, /整理后的几句话/);
  assert.equal(day.summary[1].head, '其他整理');

  const small = parseDay(
    '# 2026-01-01 周四\n\n## 工作整理\n\n有内容\n\n## 其他整理\n\n## 流水\n',
    'daily/2026/2026-01-01.md',
    config,
  );
  assert.deepEqual(
    small.summary.map((s) => s.head),
    ['工作整理'],
  );
});
