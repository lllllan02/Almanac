import { readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface MailRecord {
  uid: number;
  date: string;
  from: string;
  to: string;
  subject: string;
  message_id: string;
  body: string;
  bodyHtml?: string;
  toList?: string[];
}

export interface MailSummary {
  uid: number;
  date: string;
  from: string;
  subject: string;
  excerpt: string;
  read: boolean;
  todo?: { id: string; done: boolean; kind: string; due: string };
}

function mailFile(): string {
  return process.env.HIKMAIL_OUT || path.join(os.homedir(), '.local/state/hikmail/messages.jsonl');
}

let cache: { mtimeMs: number; size: number; records: MailRecord[] } | null = null;

async function load(): Promise<MailRecord[]> {
  const file = mailFile();
  try {
    const info = await stat(file);
    if (cache && cache.mtimeMs === info.mtimeMs && cache.size === info.size) return cache.records;
    const text = await readFile(file, 'utf8');
    const records: MailRecord[] = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const item = JSON.parse(line) as MailRecord;
        if (typeof item.uid === 'number') records.push(item);
      } catch {
        /* 半行或损坏的行跳过 */
      }
    }
    const seen = new Set<number>();
    const unique = records.filter((r) => {
      if (seen.has(r.uid)) return false;
      seen.add(r.uid);
      return true;
    });
    unique.sort((a, b) => b.uid - a.uid);
    cache = { mtimeMs: info.mtimeMs, size: info.size, records: unique };
    return unique;
  } catch {
    return [];
  }
}

export async function allMailRecords(): Promise<MailRecord[]> {
  return load();
}

export async function unreadMailCount(): Promise<number> {
  const [all, flags] = await Promise.all([load(), loadFlags()]);
  return all.filter((m) => flags[String(m.uid)] !== true).length;
}

function flagsFile(): string {
  return process.env.HIKMAIL_FLAGS || path.join(os.homedir(), '.local/state/hikmail/flags.json');
}

let flagsCache: {
  file: string;
  mtimeMs: number;
  size: number;
  flags: Record<string, boolean>;
} | null = null;

/** 读取 hikmail 同步下来的 IMAP \Seen 标记；没有记录按未读处理 */
async function loadFlags(): Promise<Record<string, boolean>> {
  const file = flagsFile();
  try {
    const info = await stat(file);
    if (
      flagsCache &&
      flagsCache.file === file &&
      flagsCache.mtimeMs === info.mtimeMs &&
      flagsCache.size === info.size
    ) {
      return flagsCache.flags;
    }
    const parsed = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    const flags: Record<string, boolean> = {};
    for (const [uid, seen] of Object.entries(parsed ?? {})) {
      if (seen === true) flags[uid] = true;
    }
    flagsCache = { file, mtimeMs: info.mtimeMs, size: info.size, flags };
    return flags;
  } catch {
    return {};
  }
}

function excerptOf(body: string): string {
  const flat = body
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.slice(0, 160);
}

export async function listMail(
  q = '',
  onlyUids?: Set<number>,
  todoByUid?: Map<number, { id: string; done: boolean; kind: string; due: string }>,
): Promise<{ mails: MailSummary[]; total: number; unreadTotal: number }> {
  const all = await load();
  const flags = await loadFlags();
  const unreadTotal = all.filter((m) => flags[String(m.uid)] !== true).length;
  const needle = q.trim().toLowerCase();
  const filtered = all.filter(
    (m) =>
      (!onlyUids || onlyUids.has(m.uid)) &&
      (!needle ||
        [m.from, m.to, m.subject, m.body].some((v) => (v ?? '').toLowerCase().includes(needle))),
  );
  return {
    total: all.length,
    unreadTotal,
    mails: filtered.map((m) => ({
      uid: m.uid,
      date: m.date,
      from: m.from,
      subject: m.subject,
      excerpt: excerptOf(m.body ?? ''),
      read: flags[String(m.uid)] === true,
      ...(todoByUid?.has(m.uid) ? { todo: todoByUid.get(m.uid) } : {}),
    })),
  };
}

/** 宽松清洗邮件 HTML：去脚本、样式和事件属性，只留下常见排版标签与安全链接 */
function sanitizeHtml(html: string): string {
  let out = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|title|noscript)[\s\S]*?<\/\1>/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  out = out.replace(/href\s*=\s*("|')\s*javascript:[^"']*\1/gi, 'href="#"');
  out = out.replace(/<\/?([a-z][a-z0-9]*)(\s[^>]*)?>/gi, (whole, tag: string) => {
    const name = tag.toLowerCase();
    const allowed = new Set([
      'a',
      'p',
      'div',
      'br',
      'span',
      'strong',
      'b',
      'em',
      'i',
      'u',
      's',
      'small',
      'sup',
      'sub',
      'ul',
      'ol',
      'li',
      'table',
      'thead',
      'tbody',
      'tfoot',
      'tr',
      'td',
      'th',
      'blockquote',
      'pre',
      'code',
      'h1',
      'h2',
      'h3',
      'h4',
      'hr',
      'img',
    ]);
    if (!allowed.has(name)) return '';
    const closing = whole.startsWith('</');
    if (closing) return `</${name}>`;
    const attrs: string[] = [];
    const raw = whole.slice(1 + tag.length, -1);
    const href = /\bhref\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i.exec(raw);
    if (name === 'a' && href) {
      const v = href[1].replace(/^['"]|['"]$/g, '');
      if (/^(https?:|mailto:|#)/i.test(v))
        attrs.push(
          `href="${v.replace(/"/g, '&quot;')}"`,
          'target="_blank"',
          'rel="noopener noreferrer"',
        );
    }
    const src = /\bsrc\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i.exec(raw);
    if (name === 'img' && src) {
      const v = src[1].replace(/^['"]|['"]$/g, '');
      if (/^https?:/i.test(v)) attrs.push(`src="${v.replace(/"/g, '&quot;')}"`, 'alt=""');
    }
    if (name === 'td' || name === 'th') {
      for (const key of ['colspan', 'rowspan']) {
        const m = new RegExp(`\\b${key}\\s*=\\s*("[0-9]{1,2}"|'[0-9]{1,2}')`, 'i').exec(raw);
        if (m) attrs.push(`${key}=${m[1].replace(/'/g, '"')}`);
      }
    }
    return `<${name}${attrs.length ? ` ${attrs.join(' ')}` : ''}>`;
  });
  return out;
}

export async function getMail(uid: number): Promise<MailRecord | null> {
  const all = await load();
  const item = all.find((m) => m.uid === uid);
  if (!item) return null;
  const flags = await loadFlags();
  const read = flags[String(item.uid)] === true;
  const looksHtml = /<(div|p|br|table|a|html|body)[\s>]/i.test(item.body ?? '');
  // 「发给」可能是一大串抄送：拆成收件人列表，前端默认收起
  const toList = (item.to ?? '')
    .split(/[,，;；]/)
    .map((v) => v.trim())
    .filter(Boolean);
  const extra = { toList, read };
  return looksHtml
    ? { ...item, ...extra, bodyHtml: sanitizeHtml(item.body) }
    : { ...item, ...extra };
}
