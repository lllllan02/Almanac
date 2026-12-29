import { readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { allMailRecords, unreadMailCount, type MailRecord } from './mail.ts';

export interface TodoItem {
  id: string;
  title: string;
  kind: 'todo' | 'remind' | 'deadline' | 'meeting';
  due: string;
  uid: number;
  date: string;
  mailDate: string;
  done: boolean;
  doneAt?: string;
}

function stateFile(): string {
  return (
    process.env.HIKMAIL_TODO_STATE || path.join(os.homedir(), '.local/state/hikmail/todo-done.json')
  );
}

async function loadDone(): Promise<Record<string, string>> {
  try {
    const parsed = JSON.parse(await readFile(stateFile(), 'utf8')) as Record<string, string>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function saveDone(map: Record<string, string>): Promise<void> {
  const file = stateFile();
  await writeFile(file, `${JSON.stringify(map, null, 2)}\n`, 'utf8');
}

/** 勾选 / 取消勾选一条待办的完成状态，存本地 JSON */
export async function setTodoDone(
  id: string,
  done: boolean,
): Promise<{ ok: boolean; done: boolean }> {
  const { todos } = await listTodos();
  if (!todos.some((t) => t.id === id)) return { ok: false, done: false };
  const map = await loadDone();
  if (done) map[id] = new Date().toISOString();
  else delete map[id];
  await saveDone(map);
  return { ok: true, done };
}

function flatten(body: string): string {
  return body
    .replace(/<(style|script|head|title)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

const CLOSED = /已结束|已审批完成|审批通过|已办结|已完成/;

function ticketOf(subject: string): string {
  return /单号[:：]\s*([A-Z0-9_]+)/.exec(subject)?.[1] ?? '';
}

function cleanTitle(subject: string): string {
  return subject
    .replace(/^【(待办|提醒|通知)】\s*/, '')
    .replace(/（单号[:：][^）]*）/, '')
    .replace(/^(答复|回复)[:：]\s*/, '')
    .replace(/^请您(及时)?/, '请')
    .trim();
}

/** 相对日期：下周一 / 本周五 等，按邮件发送日锚定 */
function relativeDue(text: string, mailDate: string): string {
  const base = new Date(mailDate);
  if (Number.isNaN(base.getTime())) return '';
  const m = /(本周|下周|这周)([一二三四五六日天])/.exec(text);
  if (!m) return '';
  const target = '一二三四五六日'.indexOf(m[2] === '天' ? '日' : m[2]);
  const cur = base.getDay() === 0 ? 6 : base.getDay() - 1;
  let delta = target - cur + (m[1] === '下周' ? 7 : 0);
  if (delta < 0) delta += 7;
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 从正文里找截止日期：优先「截止/之前/自动提交/开放至」语境，区间取结束日 */
function dueOf(text: string, mailDate: string): string {
  const rel = relativeDue(text, mailDate);
  if (rel) return rel;
  const dates: { key: string; index: number }[] = [];
  const re = /(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})/g;
  let m: RegExpExecArray | null = re.exec(text);
  while (m) {
    dates.push({
      key: `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`,
      index: m.index,
    });
    m = re.exec(text);
  }
  if (!dates.length) return '';
  const RANGE = /~|～/;
  let best = '';
  let bestScore = -1;
  for (let i = 0; i < dates.length; i++) {
    const before = text.slice(Math.max(0, dates[i].index - 30), dates[i].index);
    const after = text.slice(dates[i].index, dates[i].index + 90);
    let score = 0;
    if (/截止|之前|自动提交|最晚|24:00/.test(after)) score += 4;
    if (/截止|截至|之前|自动提交|最晚/.test(before)) score += 2;
    if (/约|预计于|开放时间|将于/.test(before)) score += 1;
    if (i > 0 && RANGE.test(text.slice(dates[i - 1].index + 10, dates[i].index))) score += 3;
    if (i + 1 < dates.length && RANGE.test(text.slice(dates[i].index + 10, dates[i + 1].index)))
      score -= 2;
    if (score > bestScore) {
      bestScore = score;
      best = dates[i].key;
    }
  }
  return bestScore > 0 ? best : '';
}

function isTodoMail(m: MailRecord): boolean {
  const s = m.subject ?? '';
  if (/会议|已发布|已变更|已取消|会议纪要/.test(s)) return false;
  if (
    /内购|义诊|献血|托管|音乐节|舞蹈|司庆|竞聘|问卷|调研|报名|评选|抽奖|活动|家属收件|开班通知/.test(
      s,
    )
  )
    return false;
  return (
    /^【待办】/.test(s) ||
    /已结束|已审批完成/.test(s) ||
    /^【提醒】请您及时(完成|参加考试|查看新员工)/.test(s) ||
    /^【提醒】请及时提交/.test(s) ||
    /请及时填写您的办公位置/.test(s) ||
    /完善工资卡号/.test(s) ||
    /截止|倒计时/.test(s) ||
    /开班通知/.test(s) ||
    /培训延期/.test(s)
  );
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * 从邮件里汇总「需要我处理的待办 / 截止提醒」：
 * 同一单号或标题合并，后到的「已结束 / 已审批完成」关闭对应待办。
 */
export async function listTodos(
  today = localToday(),
): Promise<{
  todos: TodoItem[];
  total: number;
  undone: number;
  mailTotal: number;
  mailUnread: number;
}> {
  const allMails = await allMailRecords();
  const doneMap = await loadDone();
  const mails = allMails.slice().sort((a, b) => a.date.localeCompare(b.date));
  const byKey = new Map<string, { item: TodoItem; closed: boolean }>();
  const emptyItem = (key: string, subject: string, mail: MailRecord): TodoItem => ({
    id: key,
    title: cleanTitle(subject),
    kind: 'todo',
    due: '',
    uid: mail.uid,
    date: mail.date,
    mailDate: mail.date,
    done: false,
  });
  for (const mail of mails) {
    const subject = mail.subject ?? '';
    if (!isTodoMail(mail)) continue;
    const text = flatten(mail.body ?? '');
    const key = ticketOf(subject) || cleanTitle(subject).replace(/\s+/g, '').slice(0, 30);
    const existing = byKey.get(key);
    if (CLOSED.test(subject)) {
      if (existing) existing.closed = true;
      byKey.set(key, { item: existing?.item ?? emptyItem(key, subject, mail), closed: true });
      continue;
    }
    const title = cleanTitle(subject);
    const due = dueOf(`${text} ${subject}`, mail.date) || existing?.item.due || '';
    const item: TodoItem = {
      id: key,
      title,
      kind: /^【待办】/.test(subject)
        ? 'todo'
        : /截止|倒计时/.test(subject) || due
          ? 'deadline'
          : 'remind',
      due,
      uid: mail.uid,
      date: mail.date,
      mailDate: mail.date,
      done: false,
    };
    if (existing) {
      existing.item = { ...item, date: existing.item.date };
    } else {
      byKey.set(key, { item, closed: CLOSED.test(subject) });
    }
  }
  const todos = [...byKey.values()]
    .filter((v) => !v.closed && !(v.item.due && v.item.due < today))
    .map((v) => ({
      ...v.item,
      done: Boolean(doneMap[v.item.id]),
      doneAt: doneMap[v.item.id],
    }))
    .sort((a, b) => {
      if (a.due && b.due) return a.due.localeCompare(b.due);
      if (a.due) return -1;
      if (b.due) return 1;
      return b.date.localeCompare(a.date);
    });
  const undone = todos.filter((t) => !t.done).length;
  return {
    todos,
    total: todos.length,
    undone,
    mailTotal: allMails.length,
    mailUnread: await unreadMailCount(),
  };
}
