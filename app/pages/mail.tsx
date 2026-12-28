import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { canFilter, usePageHead } from '../layout.tsx';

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

async function fetchList(): Promise<void> {
  try {
    const res = await fetch(`/api/mail/list?q=${encodeURIComponent(query.value)}`);
    const data = (await res.json()) as { mails?: MailSummary[]; total?: number; error?: string };
    if (!res.ok) throw new Error(data.error || `加载失败（${res.status}）`);
    mails.value = data.mails ?? [];
    total.value = data.total ?? 0;
    error.value = '';
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    loaded.value = true;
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

function shortDate(raw: string): string {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function senderName(from: string): string {
  const m = /^(.*?)\s*<[^>]+>$/.exec(from);
  const name = (m ? m[1] : from).replace(/^"|"$/g, '').trim();
  return name || from;
}

function select(uid: number): void {
  selectedUid.value = uid;
  detail.value = null;
  void fetchDetail(uid);
}

export function MailPage() {
  const [draft, setDraft] = useState('');

  usePageHead(
    () => (
      <>
        <h1>
          邮件 <span class="sub">共 {total.value} 封</span>
        </h1>
      </>
    ),
    [total.value],
  );

  useEffect(() => {
    canFilter.value = false;
    void fetchList();
    const timer = setInterval(() => void fetchList(), 15000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div class="page mail-page">
      <div class="mail-toolbar">
        <input
          type="search"
          class="mail-search"
          placeholder="搜索发件人、主题或正文"
          value={draft}
          onInput={(e) => {
            const v = (e.target as HTMLInputElement).value;
            setDraft(v);
            query.value = v;
            void fetchList();
          }}
        />
        <button type="button" class="mail-refresh" onClick={() => void fetchList()}>
          刷新
        </button>
      </div>
      {error.value && <div class="empty">读取失败：{error.value}</div>}
      <div class="mail-layout">
        <div class="mail-list">
          {!loaded.value && <div class="empty">正在读取邮件…</div>}
          {loaded.value && !mails.value.length && <div class="empty">没有邮件</div>}
          {mails.value.map((m) => (
            <button
              type="button"
              key={m.uid}
              class={`mail-item${selectedUid.value === m.uid ? ' active' : ''}`}
              onClick={() => select(m.uid)}
            >
              <div class="mail-item-top">
                <span class="mail-from">{senderName(m.from)}</span>
                <span class="mail-date">{shortDate(m.date)}</span>
              </div>
              <div class="mail-subject">{m.subject || '(无主题)'}</div>
              <div class="mail-excerpt">{m.excerpt}</div>
            </button>
          ))}
        </div>
        <div class="mail-reader">
          {detailLoading.value && <div class="empty">正在读取邮件…</div>}
          {!detailLoading.value && !detail.value && (
            <div class="empty">从左侧选择一封邮件查看内容</div>
          )}
          {detail.value && (
            <article class="mail-article">
              <h2>{detail.value.subject || '(无主题)'}</h2>
              <div class="mail-meta">
                <div>
                  <span class="mail-meta-label">发件人</span>
                  {detail.value.from}
                </div>
                <div>
                  <span class="mail-meta-label">收件人</span>
                  {detail.value.to}
                </div>
                <div>
                  <span class="mail-meta-label">时间</span>
                  {shortDate(detail.value.date)}
                </div>
              </div>
              <pre class="mail-body">{detail.value.body}</pre>
            </article>
          )}
        </div>
      </div>
    </div>
  );
}
