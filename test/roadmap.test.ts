import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseConfig } from '../core/config.ts';
import { parseRoadmap } from '../core/parse/roadmap.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/repo');
const config = parseConfig(await readFile(path.join(ROOT, 'log.config.yaml'), 'utf8'));
const md = await readFile(path.join(ROOT, 'learning/roadmaps/cmdb.md'), 'utf8');
const roadmap = parseRoadmap(md, 'learning/roadmaps/cmdb.md', config);

test('路线：步骤和状态', () => {
  assert.equal(roadmap.steps.length, 2);
  assert.equal(roadmap.steps[0].state, 'current');
  assert.equal(roadmap.steps[1].state, 'locked');
});

test('路线：知识点只数顶格复选框，资料单独记', () => {
  const step = roadmap.steps[0];
  assert.equal(step.total, 2);
  assert.equal(step.done, 1);
  assert.equal(step.nodes[0].resources.length, 1);
  assert.equal(step.nodes[0].resources[0].done, true);
  assert.equal(step.nodes[1].done, false);
});

test('路线：进度不含资料和附录', () => {
  assert.equal(roadmap.progress.total, 2);
  assert.equal(roadmap.progress.done, 1);
  assert.equal(roadmap.extras.length, 1);
});

test('路线：步骤说明去掉引用块标记', () => {
  assert.equal(roadmap.steps[1].notes, '范围：CI 模型。');
});
