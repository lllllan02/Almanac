import { allMailRecords, type MailRecord } from './mail.ts';

export interface ScheduleEvent {
  id: string;
  date: string;
  start: string;
  end: string;
  title: string;
  location: string;
  organizer: string;
  attendees: string[];
  status: 'scheduled' | 'cancelled';
  hasMinutes: boolean;
  minutes?: string;
  updatedAt: string;
  uids: number[];
}

function flatten(body: string): string {
  return body
    .replace(/<(style|script|head|title)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#160;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function field(text: string, label: string, stops: string[]): string {
  const re = new RegExp(`${label}\\s*(.+?)(?=\\s*(?:${stops.join('|')})|$)`);
  const m = re.exec(text);
  return m ? m[1].trim() : '';
}

function meetingId(body: string): string | null {
  const m = /meeting\.hikvision\.com\.cn\/meeting\/booking\/view\/([a-f0-9]{16,})/i.exec(body);
  return m ? m[1] : null;
}

const STOPS = [
  '会议主题',
  '会议时间',
  '会议地点',
  '会议内容',
  '主持人',
  '与会人员',
  '会议人员',
  '记录人',
  '纪要内容',
  '变更内容',
  '变更理由',
  '温馨提醒',
  '点此',
  '点此查看',
  '温馨提醒',
];

function parseTime(text: string): { date: string; start: string; end: string } | null {
  const m = /(\d{4})-(\d{2})-(\d{2})[^0-9]{0,10}(\d{1,2}:\d{2})\s*[~～-]\s*(\d{1,2}:\d{2})/.exec(
    text,
  );
  if (!m) return null;
  return {
    date: `${m[1]}-${m[2]}-${m[3]}`,
    start: m[4].padStart(5, '0'),
    end: m[5].padStart(5, '0'),
  };
}

function emptyId(event: ScheduleEvent): boolean {
  return !event.title || !event.date;
}

/**
 * 从邮件流里抽会议日程：按会议详情链接合并邀请 / 变更 / 提醒 / 纪要 / 取消，只输出有效（未取消）的会议。
 * 当前只处理会议类邮件（Meeting@ 或主题含会议通知模板）。
 */
export async function listSchedule(): Promise<{ events: ScheduleEvent[]; total: number }> {
  const mails = (await allMailRecords()).slice().sort((a, b) => a.uid - b.uid);
  const byId = new Map<string, ScheduleEvent>();
  for (const mail of mails) {
    const subject = mail.subject ?? '';
    if (!/会议|例会|评审|培训/.test(subject)) continue;
    const text = flatten(mail.body ?? '');
    if (!/会议主题/.test(text) && !/会议已取消/.test(subject)) continue;
    const id = meetingId(mail.body ?? '') ?? `uid-${mail.uid}`;
    const time = parseTime(text);
    const title = field(text, '会议主题', STOPS) || /主题：(.+?)）/.exec(subject)?.[1] || '';
    const location = field(text, '会议地点', STOPS);
    const organizer = field(text, '主持人', STOPS).split(/\s+/)[0] ?? '';
    const attendeesRaw = field(text, '与会人员', STOPS) || field(text, '会议人员', STOPS);
    const attendees = attendeesRaw
      ? attendeesRaw
          .split(/[,，;；]/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const cancelled = /已取消/.test(subject);
    const minutesMail = /会议纪要/.test(subject);
    const minutes = minutesMail ? field(text, '纪要内容', ['温馨提醒', '本邮件']) : '';
    const prev = byId.get(id);
    const next: ScheduleEvent = prev
      ? { ...prev }
      : {
          id,
          date: '',
          start: '',
          end: '',
          title,
          location: '',
          organizer: '',
          attendees: [],
          status: 'scheduled',
          hasMinutes: false,
          updatedAt: mail.date,
          uids: [],
        };
    next.uids.push(mail.uid);
    if (title) next.title = title;
    if (time && !minutesMail) {
      next.date = time.date;
      next.start = time.start;
      next.end = time.end;
    }
    if (location) next.location = location;
    if (organizer) next.organizer = organizer;
    if (attendees.length) next.attendees = attendees;
    if (minutesMail) {
      next.hasMinutes = true;
      if (minutes) next.minutes = minutes.slice(0, 600);
    }
    if (cancelled) next.status = 'cancelled';
    next.updatedAt = mail.date;
    byId.set(id, next);
  }
  const seen = new Set<ScheduleEvent>();
  const events = [...byId.values()].filter((e) => {
    if (seen.has(e) || emptyId(e)) return false;
    seen.add(e);
    return true;
  });
  // 取消的会议不进入日程；按时间排序
  const active = events
    .filter((e) => e.status !== 'cancelled')
    .sort((a, b) => `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`));
  return { events: active, total: active.length };
}
