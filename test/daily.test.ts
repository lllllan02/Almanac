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
  assert.equal(day.entries[0].children[0].line, 14);
});

test('流水：子要点继承归属和类型', () => {
  const decision = day.entries[1];
  assert.equal(decision.domain, 'work');
  assert.deepEqual(decision.types, ['decision']);
  assert.equal(decision.children[0].domain, 'work');
  assert.deepEqual(decision.children[0].types, ['decision']);
});

test('流水：行内代码和色值不算标签', () => {
  const all = day.flat.flatMap((e) => e.tags);
  assert.ok(!all.includes('3f51c7'));
  assert.ok(!all.includes('sourceId'));
  assert.ok(all.includes('work'));
  assert.ok(all.includes('done'));
});

test('整理节只保留有内容的', () => {
  assert.equal(day.summary.length, 1);
  assert.match(day.summary[0].head, /工作整理/);
  assert.match(day.summary[0].body, /整理后的几句话/);
});
