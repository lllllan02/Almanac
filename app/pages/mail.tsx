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
  read: boolean;
  todo?: { id: string; done: boolean; kind: string; due: string };
}

interface MailDetail extends MailSummary {
  to: string;
  body: string;
  bodyHtml?: string;
  message_id: string;
  toList?: string[];
}

const query = signal('');
const mails = signal<MailSummary[]>([]);
const total = signal(0);
const unreadTotal = signal(0);
const loaded = signal(false);
const error = signal('');
const selectedUid = signal<number | null>(null);
const detail = signal<MailDetail | null>(null);
const detailLoading = signal(false);
const refreshing = signal(false);
const showAllRecipients = signal(false);
const todoOnly = signal(false);
const todoTotal = signal(0);
const todoUndone = signal(0);

async function fetchList(silent = false): Promise<void> {
  if (!silent) refreshing.value = true;
  try {
    const res = await fetch(
      `/api/mail/list?q=${encodeURIComponent(query.value)}${todoOnly.value ? '&todo=1' : ''}`,
    );
    const data = (await res.json()) as {
      mails?: MailSummary[];
      total?: number;
      unreadTotal?: number;
      todoTotal?: number;
      todoUndone?: number;
      error?: string;
    };
    if (!res.ok) throw new Error(data.error || `加载失败（${res.status}）`);
    mails.value = data.mails ?? [];
    total.value = data.total ?? 0;
    unreadTotal.value = data.unreadTotal ?? 0;
    todoTotal.value = data.todoTotal ?? 0;
    todoUndone.value = data.todoUndone ?? 0;
    error.value = '';
  } catch (err) {
    if (!silent) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    loaded.value = true;
    refreshing.value = false;
  }
}

async function toggleTodo(id: string, done: boolean): Promise<void> {
  try {
    const res = await fetch('/api/todos/done', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, done }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) throw new Error(data.error || `操作失败（${res.status}）`);
    await fetchList(true);
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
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

function select(uid: number): void {
  selectedUid.value = uid;
  detail.value = null;
  showAllRecipients.value = false;
  void fetchDetail(uid);
}

function recipientLabel(raw: string): string {
  const name = raw.replace(/<[^>]+>/g, '').trim();
  return name || raw;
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

export function MailPage({ uid }: { uid?: number } = {}) {
  const [draft, setDraft] = useState('');

  usePageHead(
    () => (
      <>
        <h1>
          邮件{' '}
          <span class="sub">
            收件箱 · 共 {total.value} 封
            {unreadTotal.value ? ` · 未读 ${unreadTotal.value} 封` : ''}
          </span>
        </h1>
      </>
    ),
    [total.value, unreadTotal.value],
  );

  useEffect(() => {
    canFilter.value = false;
    void fetchList();
    const timer = setInterval(() => void fetchList(true), 15000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (uid && selectedUid.value !== uid) select(uid);
  }, [uid]);

  const groups = useMemo(() => groupMails(mails.value), [mails.value]);
  const current = detail.value;
  const currentTodo = current
    ? (mails.value.find((m) => m.uid === current.uid)?.todo ?? null)
    : null;

  return (
    <div class="mail-layout">
      <aside class="mail-list-pane">
        <div class="mail-tools">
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
        <div class="mail-filters" role="tablist" aria-label="邮件筛选">
          <button
            type="button"
            role="tab"
            aria-selected={!todoOnly.value}
            class={!todoOnly.value ? 'on' : ''}
            onClick={() => {
              if (todoOnly.value) {
                todoOnly.value = false;
                void fetchList();
              }
            }}
          >
            全部
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={todoOnly.value}
            class={todoOnly.value ? 'on' : ''}
            onClick={() => {
              if (!todoOnly.value) {
                todoOnly.value = true;
                void fetchList();
              }
            }}
          >
            待办{' '}
            <b>
              {todoUndone.value}/{todoTotal.value}
            </b>
          </button>
        </div>
        {!loaded.value && <div class="mail-placeholder">正在读取邮件…</div>}
        {loaded.value && !mails.value.length && (
          <div class="mail-placeholder">
            {query.value.trim()
              ? '没有匹配的邮件'
              : todoOnly.value
                ? '没有待办邮件'
                : '收件箱还没有邮件'}
          </div>
        )}
        <div class="mail-list">
          {groups.flatMap((g) => [
            <div class="mail-day" key={`d-${g.key}`}>
              {g.key === 'unknown' ? '未知时间' : dayLabel(g.key)}
            </div>,
            ...g.mails.map((m) => (
              <div class={`mail-row-wrap${m.todo?.done ? ' done' : ''}`} key={m.uid}>
                <button
                  type="button"
                  class={`mail-row${m.read ? ' is-read' : ' is-unread'}${selectedUid.value === m.uid ? ' active' : ''}${m.todo ? ' has-todo' : ''}`}
                  onClick={() => select(m.uid)}
                >
                  <span class="mail-subject">
                    <span
                      class={`mail-read-dot${m.read ? ' is-read' : ''}`}
                      aria-hidden="true"
                    />
                    <span class="mail-subject-text">{m.subject || '(无主题)'}</span>
                  </span>
                  <span class="mail-excerpt">{m.excerpt || '　'}</span>
                  <span class="mail-meta-line">
                    <span class={`mail-read-tag${m.read ? ' is-read' : ''}`}>
                      {m.read ? '已读' : '未读'}
                    </span>
                    · {senderName(m.from)} · {shortTime(m.date)}
                    {m.todo?.done ? ' · 已完成' : ''}
                  </span>
                </button>
                {m.todo ? (
                  <button
                    type="button"
                    class={`mail-done${m.todo.done ? ' on' : ''}`}
                    title={m.todo.done ? '点击恢复为未完成' : '标记为已完成'}
                    aria-pressed={m.todo.done}
                    onClick={() => void toggleTodo(m.todo!.id, !m.todo!.done)}
                  >
                    {m.todo.done ? '已完成' : '完成'}
                  </button>
                ) : null}
              </div>
            )),
          ])}
        </div>
      </aside>

      <section class="mail-reader">
        {error.value && <div class="mail-placeholder error">读取失败：{error.value}</div>}
        {!error.value && detailLoading.value && <div class="mail-placeholder">正在打开邮件…</div>}
        {!error.value && !detailLoading.value && !current && (
          <div class="mail-placeholder">从左侧选择一封邮件</div>
        )}
        {current && !detailLoading.value && (
          <article class="mail-article">
            <div class="mail-article-head">
              <h2 class="mail-article-title">{current.subject || '(无主题)'}</h2>
              {currentTodo ? (
                <button
                  type="button"
                  class={`mail-todo-btn${currentTodo.done ? ' on' : ''}`}
                  aria-pressed={currentTodo.done}
                  onClick={() => void toggleTodo(currentTodo.id, !currentTodo.done)}
                >
                  {currentTodo.done ? '✓ 已完成' : '完成'}
                </button>
              ) : null}
            </div>
            <p class="mail-article-meta">
              <span class={`mail-read-tag${current.read ? ' is-read' : ''}`}>
                {current.read ? '已读' : '未读'}
              </span>{' '}
              · {senderName(current.from)}{' '}
              <span class="mail-addr">&lt;{senderAddress(current.from)}&gt;</span>
              <br />
              {(current.toList?.length ?? 0) > 3 ? (
                <span class="mail-recipients">
                  发给{' '}
                  {showAllRecipients.value
                    ? current.toList?.join('，')
                    : current.toList?.slice(0, 2).join('，')}{' '}
                  {showAllRecipients.value ? (
                    <button
                      type="button"
                      class="mail-cc-toggle"
                      onClick={() => {
                        showAllRecipients.value = false;
                      }}
                    >
                      收起
                    </button>
                  ) : (
                    <>
                      <span class="mail-cc-more">等 {current.toList?.length} 人</span>
                      <button
                        type="button"
                        class="mail-cc-toggle"
                        onClick={() => {
                          showAllRecipients.value = true;
                        }}
                      >
                        展开全部
                      </button>
                    </>
                  )}
                </span>
              ) : (
                <>发给 {current.to || '我'}</>
              )}{' '}
              · {fullDate(current.date)}
            </p>
            {current.bodyHtml ? (
              <div
                class="mail-body mail-html"
                dangerouslySetInnerHTML={{ __html: current.bodyHtml }}
              />
            ) : (
              <pre class="mail-body">{current.body || '(这封邮件没有文本内容)'}</pre>
            )}
          </article>
        )}
      </section>
    </div>
  );
}
