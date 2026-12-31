import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseConfig } from '../core/config.ts';
import { parseTask } from '../core/parse/task.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/repo');
const config = parseConfig(await readFile(path.join(ROOT, 'log.config.yaml'), 'utf8'));
const md = await readFile(path.join(ROOT, 'tasks/audit.md'), 'utf8');
const task = parseTask(md, 'tasks/audit.md', config);

test('任务：元数据和状态', () => {
  assert.equal(task.id, 'T-001');
  assert.equal(task.status, '进行中');
  assert.equal(task.project, '配置审计平台');
  assert.equal(task.due, '2026-12-31');
});

test('任务：节点识别新类型', () => {
  assert.deepEqual(
    task.nodes.map((n) => n.type),
    ['创建', '会议', '修正'],
  );
});

test('任务：待决一行一条', () => {
  assert.equal(task.pending.length, 1);
  assert.equal(task.pending[0].id, 'Q25');
});

test('任务：进度只数叶子', () => {
  assert.deepEqual(task.progress, { done: 3, total: 4 });
  assert.equal(task.next.length, 1);
  assert.equal(task.next[0].text, '导出接口');
  assert.equal(task.subtasks[2].children[1].notes[0], '说明：按配置项分页');
});

test('任务：勾选的叶子带完成日期', () => {
  assert.equal(task.subtasks[0].doneAt, '2026-11-25');
});

test('任务：来源链接', () => {
  const t = parseTask(
    "---\ntitle: 邮件来的任务\ntype: task\nsource: '#/mail?uid=297'\n---\n",
    'tasks/mail.md',
    config,
  );
  assert.equal(t.source, '#/mail?uid=297');
});
