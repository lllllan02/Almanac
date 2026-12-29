import { signal } from '@preact/signals';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { canFilter, usePageHead } from '../layout.tsx';
import { Icon } from '../utils.tsx';

interface MailSummary {
  uid: number;
  date: string;
  from: string;
  subject: string;
  excerpt: string;
}

interface MailDetail extends MailSummary {
  to: string;
  body: string;
  message_id: string;
}

const query = signal('');
const mails = signal<MailSummary[]>([]);
const total = signal(0);
const loaded = signal(false);
const error = signal('');
const selectedUid = signal<number | null>(null);
const detail = signal<MailDetail | null>(null);
const detailLoading = signal(false);
const refreshing = signal(false);

async function fetchList(silent = false): Promise<void> {
  if (!silent) refreshing.value = true;
  try {
    const res = await fetch(`/api/mail/list?q=${encodeURIComponent(query.value)}`);
    const data = (await res.json()) as { mails?: MailSummary[]; total?: number; error?: string };
    if (!res.ok) throw new Error(data.error || `加载失败（${res.status}）`);
    mails.value = data.mails ?? [];
    total.value = data.total ?? 0;
    error.value = '';
  } catch (err) {
    if (!silent) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    loaded.value = true;
    refreshing.value = false;
  }
}

async function fetchDetail(uid: number): Promise<void> {
  detailLoading.value = true;
  try {
    const res = await fetch(`/api/mail/item?uid=${uid}`);
    const data = (await res.json()) as { mail?: MailDetail; error?: string };
    if (!res.ok || !data.mail) throw new Error(data.error || `加载失败（${res.status}）`);
    detail.value = data.mail;
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    detailLoading.value = false;
  }
}

function parseDate(raw: string): Date | null {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function dayKey(raw: string): string {
  const d = parseDate(raw);
  if (!d) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function dayLabel(key: string): string {
  const now = new Date();
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const y = new Date(now.getTime() - 86400000);
  const yesterday = `${y.getFullYear()}-${pad(y.getMonth() + 1)}-${pad(y.getDate())}`;
  if (key === today) return '今天';
  if (key === yesterday) return '昨天';
  const [, m, d] = key.split('-');
  return `${Number(m)} 月 ${Number(d)} 日`;
}

function shortTime(raw: string): string {
  const d = parseDate(raw);
  if (!d) return raw;
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fullDate(raw: string): string {
  const d = parseDate(raw);
  if (!d) return raw;
  const week = '日一二三四五六'[d.getDay()];
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 星期${week} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function senderName(from: string): string {
  const m = /^(.*?)\s*<([^>]+)>$/.exec(from);
  const name = (m ? m[1] : from).replace(/^"|"$/g, '').trim();
  return name || (m ? m[2] : from);
}

function senderAddress(from: string): string {
  const m = /<([^>]+)>/.exec(from);
  return (m ? m[1] : from).trim();
}

/** 同一发件人给一个稳定的柔和色，用于头像 */
function avatarTone(from: string): number {
  const s = senderAddress(from).toLowerCase();
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 6;
  return h;
}

function select(uid: number): void {
  selectedUid.value = uid;
  detail.value = null;
  void fetchDetail(uid);
}

function groupMails(list: MailSummary[]): { key: string; mails: MailSummary[] }[] {
  const out: { key: string; mails: MailSummary[] }[] = [];
  for (const m of list) {
    const key = dayKey(m.date) || 'unknown';
    const last = out.at(-1);
    if (last && last.key === key) last.mails.push(m);
    else out.push({ key, mails: [m] });
  }
  return out;
}

export function MailPage() {
  const [draft, setDraft] = useState('');

  usePageHead(
    () => (
      <>
        <h1>
          邮件 <span class="sub">收件箱 · 共 {total.value} 封</span>
        </h1>
      </>
    ),
    [total.value],
  );

  useEffect(() => {
    canFilter.value = false;
    void fetchList();
    const timer = setInterval(() => void fetchList(true), 15000);
    return () => clearInterval(timer);
  }, []);

  const groups = useMemo(() => groupMails(mails.value), [mails.value]);
  const current = detail.value;

  return (
    <div class="page mail-page">
      <div class="mail-shell">
        <aside class="mail-side">
          <div class="mail-side-head">
            <label class="mail-search">
              <Icon name="search" size={14} />
              <input
                type="search"
                placeholder="搜索邮件"
                value={draft}
                onInput={(e) => {
                  const v = (e.target as HTMLInputElement).value;
                  setDraft(v);
                  query.value = v;
                  void fetchList();
                }}
              />
            </label>
            <button
              type="button"
              class="mail-refresh"
              title="刷新"
              aria-label="刷新邮件"
              disabled={refreshing.value}
              onClick={() => void fetchList()}
            >
              <Icon name="refresh" size={15} />
            </button>
          </div>
          {query.value.trim() && (
            <div class="mail-result-hint">
              找到 {mails.value.length} 封匹配「{query.value.trim()}」的邮件
            </div>
          )}
          <div class="mail-list">
            {!loaded.value && <div class="mail-placeholder">正在读取邮件…</div>}
            {loaded.value && !mails.value.length && (
              <div class="mail-placeholder">
                {query.value.trim() ? '没有匹配的邮件' : '收件箱还没有邮件'}
              </div>
            )}
            {groups.map((g) => (
              <div class="mail-group" key={g.key}>
                <div class="mail-group-label">
                  {g.key === 'unknown' ? '未知时间' : dayLabel(g.key)}
                </div>
                {g.mails.map((m) => (
                  <button
                    type="button"
                    key={m.uid}
                    class={`mail-row${selectedUid.value === m.uid ? ' active' : ''}`}
                    onClick={() => select(m.uid)}
                  >
                    <span class={`mail-avatar tone-${avatarTone(m.from)}`} aria-hidden="true">
                      {senderName(m.from).slice(0, 1).toUpperCase()}
                    </span>
                    <span class="mail-row-main">
                      <span class="mail-row-top">
                        <span class="mail-from">{senderName(m.from)}</span>
                        <span class="mail-time">{shortTime(m.date)}</span>
                      </span>
                      <span class="mail-subject">{m.subject || '(无主题)'}</span>
                      <span class="mail-excerpt">{m.excerpt || '　'}</span>
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </aside>

        <section class="mail-reader">
          {error.value && <div class="mail-placeholder error">读取失败：{error.value}</div>}
          {!error.value && detailLoading.value && <div class="mail-placeholder">正在打开邮件…</div>}
          {!error.value && !detailLoading.value && !current && (
            <div class="mail-empty">
              <div class="mail-empty-mark" aria-hidden="true">
                <Icon name="mail" size={26} />
              </div>
              <div class="mail-empty-title">选择一封邮件</div>
              <div class="mail-empty-sub">在左侧列表中点击即可查看内容</div>
            </div>
          )}
          {current && !detailLoading.value && (
            <article class="mail-article">
              <header class="mail-article-head">
                <h2>{current.subject || '(无主题)'}</h2>
                <div class="mail-article-meta">
                  <span class={`mail-avatar tone-${avatarTone(current.from)}`} aria-hidden="true">
                    {senderName(current.from).slice(0, 1).toUpperCase()}
                  </span>
                  <div class="mail-article-who">
                    <div class="mail-who-line">
                      <strong>{senderName(current.from)}</strong>
                      <span class="mail-addr">{senderAddress(current.from)}</span>
                    </div>
                    <div class="mail-who-line muted">
                      发给 {current.to || '我'}
                      <span class="mail-dot">·</span>
                      {fullDate(current.date)}
                    </div>
                  </div>
                </div>
              </header>
              <div class="mail-body-wrap">
                <pre class="mail-body">{current.body || '(这封邮件没有文本内容)'}</pre>
              </div>
            </article>
          )}
        </section>
      </div>
    </div>
  );
}
