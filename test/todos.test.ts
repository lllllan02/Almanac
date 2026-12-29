import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { listTodos, setTodoDone } from '../server/todos.ts';

function mail(
  uid: number,
  subject: string,
  body: string,
  date = 'Mon, 21 Dec 2026 10:00:00 +0800',
) {
  return JSON.stringify({
    uid,
    date,
    from: 'hr@hikvision.com',
    to: 'me@x',
    subject,
    message_id: String(uid),
    body,
  });
}

test('待办：从邮件抽取截止日、过滤过期与噪声、合并关闭单号', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'almanac-todos-'));
  const file = path.join(dir, 'messages.jsonl');
  const lines = [
    mail(
      1,
      '【提醒】请您及时参加考试《合规通识考试》',
      '<div>考试开放时间 2026-12-21 09:30:00~2027-01-31 22:00:00~(UTC+08:00)</div>',
      'Mon, 21 Dec 2026 12:00:00 +0800',
    ),
    mail(
      2,
      '【提醒】请及时提交本季度的知识',
      '<div>请在 2026年11月30日24:00点之前提交。截至 2026年12月31日 转正满一年需提交。</div>',
      'Sun, 29 Nov 2026 07:30:00 +0800',
    ),
    mail(
      3,
      '2027年补充商业保险投保登记将于下周一截止！',
      '<div>请尽快登记。</div>',
      'Fri, 25 Dec 2026 11:40:00 +0800',
    ),
    mail(4, '【待办】请完善工资卡号', '<div>请及时办理</div>', 'Thu, 19 Nov 2026 13:00:00 +0800'),
    mail(
      5,
      '【待办】石波提交的资产转移申请（单号：ZCZY20261119_61）',
      '<div>请您处理</div>',
      'Thu, 19 Nov 2026 10:26:00 +0800',
    ),
    mail(
      6,
      '您的资产转移申请（单号：ZCZY20261119_61）已审批完成',
      '<div>已审批完成</div>',
      'Fri, 20 Nov 2026 10:00:00 +0800',
    ),
    mail(7, '内购福利活动', '<div>欢迎参加</div>', 'Tue, 1 Dec 2026 10:00:00 +0800'),
  ];
  await writeFile(file, `${lines.join('\n')}\n`);
  process.env.HIKMAIL_OUT = file;
  process.env.HIKMAIL_TODO_STATE = path.join(dir, 'todo-done.json');
  const flagsFile = path.join(dir, 'flags.json');
  process.env.HIKMAIL_FLAGS = flagsFile;
  await writeFile(flagsFile, JSON.stringify({ 1: true, 2: true, 3: true, 4: true, 5: true, 6: true, 7: false }));
  const { todos, total, mailTotal, mailUnread } = await listTodos('2026-12-29');
  assert.equal(mailTotal, 7);
  assert.equal(mailUnread, 1);
  assert.equal(total, 2);
  const exam = todos.find((t) => t.uid === 1);
  assert.equal(exam?.due, '2027-01-31');
  assert.equal(exam?.kind, 'deadline');
  const card = todos.find((t) => t.uid === 4);
  assert.equal(card?.due, '');
  assert.equal(
    todos.some((t) => t.uid === 5),
    false,
  );
  // 手动标记完成后不再计入未完成数，可取消恢复
  const before = await listTodos('2026-12-29');
  assert.equal(before.undone, 2);
  const marked = await setTodoDone(exam!.id, true);
  assert.equal(marked.ok, true);
  const after = await listTodos('2026-12-29');
  assert.equal(after.undone, 1);
  assert.equal(after.todos.find((t) => t.id === exam!.id)?.done, true);
  await setTodoDone(exam!.id, false);
  const restored = await listTodos('2026-12-29');
  assert.equal(restored.undone, 2);
  assert.equal(restored.todos.find((t) => t.id === exam!.id)?.done, false);
  assert.equal((await setTodoDone('not-exist', true)).ok, false);
  // 过期的知识提交、商保登记与内购福利都不进入待办
  assert.equal(
    todos.some((t) => t.uid === 2 || t.uid === 3 || t.uid === 7),
    false,
  );
});
