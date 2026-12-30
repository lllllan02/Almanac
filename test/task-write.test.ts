import assert from 'node:assert/strict';
import test from 'node:test';
import { parseConfig } from '../core/config.ts';
import { parseTask } from '../core/parse/task.ts';
import { TaskWriteError, toggleSubtaskDone } from '../core/task-write.ts';

const MD = `---
title: 示例
id: T-001
type: task
status: 未开始
updated: 2026-12-01 09:00:00
---

## 子任务
- [ ] 父项
    - [ ] 子项一
    - [ ] 子项二 @2026-12-02
`;

const config = parseConfig('domains:\n  work:\n    label: 工作\ntypes:\n  done: 完成\n');
const lineOf = (text: string) =>
  parseTask(MD, 'tasks/demo.md', config)
    .subtasks.flatMap((n) => [n, ...n.children])
    .find((n) => n.text.includes(text))!.line;

test('task-write：勾选叶子写入完成日期，全部完成同步父项和状态', () => {
  const now = '2026-12-30 10:00:00';
  const first = toggleSubtaskDone(MD, lineOf('子项一'), true, '2026-12-30', now);
  assert.match(first.text, /^status: 进行中$/m);
  assert.match(first.text, /^updated: 2026-12-30 10:00:00$/m);
  assert.match(first.text, /- \[ \] 父项/);
  assert.match(first.text, /- \[x\] 子项一 @2026-12-30/);

  const all = toggleSubtaskDone(first.text, lineOf('子项二'), true, '2026-12-30', now);
  assert.equal(all.status, '已完成');
  assert.match(all.text, /- \[x\] 父项/);
  assert.doesNotMatch(all.text, /子项二 @2026-12-02/);
  assert.match(all.text, /子项二 @2026-12-30/);

  // 取消完成：去掉日期，父项退回未勾选
  const reopened = toggleSubtaskDone(all.text, lineOf('子项一'), false, '2026-12-30', now);
  assert.equal(reopened.status, '进行中');
  assert.doesNotMatch(reopened.text, /子项一 @/);
  assert.match(reopened.text, /- \[ \] 子项一/);
  assert.match(reopened.text, /- \[ \] 父项/);
  const task = parseTask(reopened.text, 'tasks/demo.md', config);
  assert.equal(task.progress.done, 1);
  assert.equal(task.progress.total, 2);
});

test('task-write：最后一项勾完任务变已完成，取消后回到进行中', () => {
  const now = '2026-12-30 10:00:00';
  const md = MD.replace('- [ ] 子项一', '- [x] 子项一 @2026-12-28');
  const all = toggleSubtaskDone(md, lineOf('子项二'), true, '2026-12-30', now);
  assert.equal(all.status, '已完成');
  assert.match(all.text, /^status: 已完成$/m);
  assert.match(all.text, /- \[x\] 父项\n/);
  assert.match(all.text, /- \[x\] 子项二 @2026-12-30/);
  const task = parseTask(all.text, 'tasks/demo.md', config);
  assert.equal(task.subtasks[0].complete, true);

  const undone = toggleSubtaskDone(all.text, lineOf('子项二'), false, '2026-12-30', now);
  assert.equal(undone.status, '进行中');
  assert.match(undone.text, /- \[ \] 父项\n/);
});

test('task-write：拒绝父项或不存在的行', () => {
  assert.throws(
    () => toggleSubtaskDone(MD, lineOf('父项'), true, '2026-12-30', 'x'),
    TaskWriteError,
  );
  assert.throws(() => toggleSubtaskDone(MD, 999, true, '2026-12-30', 'x'), TaskWriteError);
});
