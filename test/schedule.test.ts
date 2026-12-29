import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { listSchedule } from '../server/schedule.ts';

function mail(uid: number, subject: string, body: string, date = 'Mon, 1 Dec 2026 10:00:00 +0800') {
  return JSON.stringify({
    uid,
    date,
    from: 'Meeting@hikvision.com.cn',
    to: 'me@x',
    subject,
    message_id: String(uid),
    body,
  });
}

test('会议邮件合并：改期取最新时间、纪要取原始时间并附带、已取消不进入日程', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'almanac-sched-'));
  const file = path.join(dir, 'messages.jsonl');
  const html = (id: string, theme: string, time: string, extra = '') =>
    `<a href="http://meeting.hikvision.com.cn/meeting/booking/view/${id}?lang=zh">详情</a><div>会议主题 ${theme} 会议时间 ${time} 会议地点 D15-02 主持人 杨澍瑞 与会人员 杨澍瑞, 苏桐渤 ${extra}</div>`;
  const lines = [
    mail(
      1,
      '【通知】请您参加杨澍瑞发起的会议（主题：mysql审计讨论）',
      html('aaaaaaaaaaaaaaaa', 'mysql审计讨论', '2026-11-26（周四） 16:00~17:30'),
    ),
    mail(
      2,
      '【通知】杨澍瑞发起的会议已变更，请关注（主题：mysql审计讨论）',
      html('aaaaaaaaaaaaaaaa', 'mysql审计讨论', '2026-11-27（周五） 16:00~17:30'),
    ),
    mail(
      3,
      '【提醒】杨澍瑞邀请您的会议将于一小时后开始，请按时参加（主题：mysql审计讨论）',
      html('aaaaaaaaaaaaaaaa', 'mysql审计讨论', '2026-11-27（周五） 16:00~17:30'),
    ),
    mail(
      4,
      '【通知】请您查看mysql审计讨论的会议纪要',
      html(
        'aaaaaaaaaaaaaaaa',
        'mysql审计讨论',
        '2026-11-27（周五） 16:02~17:30',
        '纪要内容 1.主从不能同机 温馨提醒 签到',
      ),
    ),
    mail(
      5,
      '【通知】请您参加王子璇13发起的会议（主题：建群）',
      html('bbbbbbbbbbbbbbbb', '建群', '2026-12-15（周二） 17:00~18:00'),
    ),
    mail(
      6,
      '【通知】王子璇13发起的会议已取消，请知晓（主题：建群）',
      html('bbbbbbbbbbbbbbbb', '建群', '2026-12-15（周二） 17:00~18:00'),
    ),
  ];
  await writeFile(file, `${lines.join('\n')}\n`);
  process.env.HIKMAIL_OUT = file;
  const { events, total } = await listSchedule();
  assert.equal(total, 1);
  assert.equal(events[0].date, '2026-11-27');
  assert.equal(events[0].start, '16:00');
  assert.equal(events[0].title, 'mysql审计讨论');
  assert.equal(events[0].organizer, '杨澍瑞');
  assert.equal(events[0].hasMinutes, true);
  assert.match(events[0].minutes ?? '', /主从不能同机/);
  assert.deepEqual(events[0].uids, [1, 2, 3, 4]);
});
