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
}

export interface MailSummary {
  uid: number;
  date: string;
  from: string;
  subject: string;
  excerpt: string;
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

function excerptOf(body: string): string {
  const flat = body
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.slice(0, 160);
}

export async function listMail(q = ''): Promise<{ mails: MailSummary[]; total: number }> {
  const all = await load();
  const needle = q.trim().toLowerCase();
  const filtered = needle
    ? all.filter((m) =>
        [m.from, m.to, m.subject, m.body].some((v) => (v ?? '').toLowerCase().includes(needle)),
      )
    : all;
  return {
    total: all.length,
    mails: filtered.map((m) => ({
      uid: m.uid,
      date: m.date,
      from: m.from,
      subject: m.subject,
      excerpt: excerptOf(m.body ?? ''),
    })),
  };
}

export async function getMail(uid: number): Promise<MailRecord | null> {
  const all = await load();
  return all.find((m) => m.uid === uid) ?? null;
}
