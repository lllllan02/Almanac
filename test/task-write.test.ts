import assert from 'node:assert/strict';
import test from 'node:test';
import { parseConfig } from '../core/config.ts';
import { parseTask } from '../core/parse/task.ts';
import {
  addSubtask,
  createTaskMarkdown,
  deleteSubtask,
  editSubtask,
  restoreSubtask,
  restoreTask,
  softDeleteSubtask,
  softDeleteTask,
  TaskWriteError,
  toggleSubtaskDone,
  updateTask,
} from '../core/task-write.ts';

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
const lineOfMd = (md: string, text: string) =>
  parseTask(md, 'tasks/demo.md', config)
    .subtasks.flatMap((n) => [n, ...n.children])
    .find((n) => n.text.includes(text))!.line;
const lineOf = (text: string) => lineOfMd(MD, text);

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

test('task-write：新增根子任务和子项，改文字保留完成日期，删除子树同步父项与状态', () => {
  const now = '2026-12-31 10:00:00';
  const rootAdded = addSubtask(MD, null, '新根项', now);
  assert.match(rootAdded, /- \[ \] 新根项\n/);
  assert.match(rootAdded, /^updated: 2026-12-31 10:00:00$/m);

  const childAdded = addSubtask(rootAdded, lineOf('父项'), '子项三', now);
  assert.match(
    childAdded,
    / {4}- \[ \] 子项一\n {4}- \[ \] 子项二 @2026-12-02\n {4}- \[ \] 子项三\n/,
  );

  const edited = editSubtask(MD, lineOf('子项二'), '子项二改名', now);
  assert.match(edited, /- \[ \] 子项二改名 @2026-12-02/);

  // 勾完一个子项后删除未完成的另一个：剩下的都完成，父项同步勾上、任务变已完成
  const oneDone = toggleSubtaskDone(edited, lineOfMd(edited, '子项一'), true, '2026-12-31', now);
  assert.equal(oneDone.status, '进行中');
  const removed = deleteSubtask(oneDone.text, lineOfMd(oneDone.text, '子项二改名'), now);
  assert.doesNotMatch(removed, /子项二改名/);
  assert.match(removed, /- \[x\] 父项/);
  assert.match(removed, /^status: 已完成$/m);
  const emptied = deleteSubtask(removed, lineOfMd(removed, '父项'), now);
  assert.match(emptied, /^status: 未开始$/m);
  assert.throws(() => deleteSubtask(MD, 999, now), TaskWriteError);
});

test('task-write：改字段与背景引用块，特殊字符加引号', () => {
  const now = '2026-12-31 10:00:00';
  const out = updateTask(
    MD,
    {
      title: '新标题',
      status: '搁置',
      project: '培训',
      due: '2027-01-20',
      source: '#/mail?uid=297',
      background: '第一行\n第二行',
    },
    now,
  );
  assert.match(out, /^title: 新标题$/m);
  assert.match(out, /^status: 搁置$/m);
  assert.match(out, /^due: 2027-01-20$/m);
  assert.match(out, /^source: '#\/mail\?uid=297'$/m);
  assert.match(out, /> 第一行\n> 第二行/);
  const task = parseTask(out, 'tasks/demo.md', config);
  assert.equal(task.title, '新标题');
  assert.equal(task.source, '#/mail?uid=297');
  assert.equal(task.background, '第一行\n第二行');
});

test('task-write：新任务模板、软删除与恢复', () => {
  const now = '2026-12-31 10:00:00';
  const md = createTaskMarkdown({
    title: '新任务',
    id: 'T-009',
    date: '2026-12-31',
    now,
    project: '培训',
    due: '2027-01-20',
    background: '背景一句',
  });
  let task = parseTask(md, 'tasks/new.md', config);
  assert.equal(task.id, 'T-009');
  assert.equal(task.title, '新任务');
  assert.equal(task.background, '背景/目标：背景一句');

  const deleted = softDeleteTask(md, '重复创建', now);
  task = parseTask(deleted, 'tasks/new.md', config);
  assert.equal(task.deleted, true);
  assert.equal(task.deletedReason, '重复创建');
  assert.equal(task.deletedAt, now);
  assert.throws(() => softDeleteTask(md, '   ', now), TaskWriteError);

  const restored = restoreTask(deleted, '2026-12-31 11:00:00');
  task = parseTask(restored, 'tasks/new.md', config);
  assert.equal(task.deleted, false);
  assert.doesNotMatch(restored, /^deleted/m);
});

test('task-write：子任务软删除保留划线、不计进度且可恢复', () => {
  const now = '2026-12-31 10:00:00';
  const cancelled = softDeleteSubtask(MD, lineOf('子项一'), now);
  assert.match(cancelled, /- \[-\] 子项一 @2026-12-31/);
  assert.match(cancelled, /- \[ \] 子项二 @2026-12-02/);
  let task = parseTask(cancelled, 'tasks/demo.md', config);
  assert.equal(task.progress.total, 1);
  assert.equal(task.progress.done, 0);
  assert.equal(task.subtasks[0].children[0].deleted, true);
  assert.equal(task.subtasks[0].children[0].deletedAt, '2026-12-31');
  assert.equal(task.subtasks[0].children[0].doneAt, '');

  // 剩余有效子项完成后父项和任务照常完成，软删除项不影响进度
  const completed = toggleSubtaskDone(
    cancelled,
    lineOfMd(cancelled, '子项二'),
    true,
    '2026-12-31',
    now,
  );
  assert.equal(completed.status, '已完成');
  assert.match(completed.text, /- \[x\] 父项/);
  assert.match(completed.text, /- \[-\] 子项一/);

  const restored = restoreSubtask(cancelled, lineOfMd(cancelled, '子项一'), now);
  assert.match(restored, /- \[ \] 子项一\n/);
  task = parseTask(restored, 'tasks/demo.md', config);
  assert.equal(task.progress.total, 2);
  assert.equal(task.subtasks[0].children[0].deleted, false);

  // 软删除父项：整个子树不计进度，恢复父项保留子项原状态
  const parentCancelled = softDeleteSubtask(MD, lineOf('父项'), now);
  task = parseTask(parentCancelled, 'tasks/demo.md', config);
  assert.equal(task.progress.total, 0);
  assert.equal(task.subtasks[0].deleted, true);
  const parentRestored = restoreSubtask(parentCancelled, lineOfMd(parentCancelled, '父项'), now);
  task = parseTask(parentRestored, 'tasks/demo.md', config);
  assert.equal(task.progress.total, 2);
  assert.equal(task.subtasks[0].deleted, false);
});
