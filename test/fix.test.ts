import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseConfig } from '../core/config.ts';
import { fixDay, TITLE_LIMIT } from '../core/fix.ts';
import { parseDay } from '../core/parse/day.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/repo');
const config = parseConfig(await readFile(path.join(ROOT, 'log.config.yaml'), 'utf8'));

function day(...flows: string[]): string {
  return ['# 2026-01-02 周五', '', '## 流水', '', ...flows, ''].join('\n');
}

test('fix：超长标题按标点拆成子要点，字不丢', () => {
  const content = `${'甲'.repeat(50)}，${'乙'.repeat(60)}`;
  const md = day(`- 09:00 #work #done ${content}`);
  const got = fixDay(md);
  assert.equal(got.split, 1);
  assert.deepEqual(got.stuck, []);

  const parsed = parseDay(got.text, 'daily/2026/2026-01-02.md', config);
  const root = parsed.entries[0];
  assert.equal(root.children.length, 1);
  assert.ok(root.title.length <= TITLE_LIMIT);
  // 原文拼回去一字不少
  assert.equal(`${root.title}${root.children[0].title}`, `#work #done ${content}`);
  assert.ok(root.title.endsWith('，'));
  assert.ok(root.children[0].title.startsWith('乙'));
});

test('fix：行内代码里的标点不当切分点', () => {
  const content = `看 \`${'甲'.repeat(50)}，${'乙'.repeat(50)}\` 这些值`;
  const md = day(`- 09:00 #work #done ${content}`);
  const got = fixDay(md);
  assert.equal(got.split, 0);
  assert.equal(got.stuck.length, 1);
  assert.equal(got.text, md);
});

test('fix：子要点不参与拆分，拆不动的只报告', () => {
  const md = day(
    '- 09:00 #work #done 短的',
    `    - ${'子'.repeat(130)}`,
    `- 10:00 #work #done ${'丙'.repeat(130)}`,
  );
  const got = fixDay(md);
  assert.equal(got.split, 0);
  assert.deepEqual(got.stuck, [7]);
  assert.equal(got.text, md);
});

test('fix：没有流水节时原样返回', () => {
  const md = '# 2026-01-02 周五\n\n## 工作整理\n\n有内容\n';
  assert.deepEqual(fixDay(md), { text: md, split: 0, stuck: [] });
});
