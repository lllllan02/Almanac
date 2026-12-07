import type { ComponentChildren, JSX } from 'preact';
import type { TaskSummary } from './api.ts';
import { docHref } from './router.ts';
import { index } from './store.ts';

const PATHS: Record<string, JSX.Element> = {
  overview: (
    <>
      <rect x="3" y="3" width="7" height="9" rx="1" />
      <rect x="14" y="3" width="7" height="5" rx="1" />
      <rect x="14" y="12" width="7" height="9" rx="1" />
      <rect x="3" y="16" width="7" height="5" rx="1" />
    </>
  ),
  days: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </>
  ),
  tasks: (
    <>
      <path d="m9 11 3 3L22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </>
  ),
  issues: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v4M12 16h.01" />
    </>
  ),
  learning: (
    <>
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
    </>
  ),
  menu: (
    <>
      <path d="M4 6h16M4 12h16M4 18h16" />
    </>
  ),
  refresh: (
    <>
      <path d="M21 12a9 9 0 0 0-15-6.7L3 8" />
      <path d="M3 3v5h5M3 12a9 9 0 0 0 15 6.7l3-2.7" />
      <path d="M16 16h5v5" />
    </>
  ),
  up: <path d="m18 15-6-6-6 6" />,
  back: <path d="m15 18-6-6 6-6" />,
  search: (
    <>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </>
  ),
};

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg
      class="svg-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {PATHS[name] ?? null}
    </svg>
  );
}

const FALLBACK_TYPE: Record<string, string> = {
  done: '完成',
  bug: '问题',
  decision: '决定',
  meeting: '沟通',
  learn: '学习',
  help: '互助',
  risk: '风险',
  idea: '想法',
  misc: '其他',
  research: '调研',
};

const FALLBACK_DOMAIN: Record<string, string> = {
  work: '工作',
  study: '学习',
  personal: '个人',
  meta: '维护',
  other: '未分类',
};

export function tagLabel(tag: string): string {
  return index.value?.config.types[tag] ?? FALLBACK_TYPE[tag] ?? tag;
}

export function domainLabel(domain: string): string {
  return index.value?.config.domains[domain]?.label ?? FALLBACK_DOMAIN[domain] ?? domain;
}

export function TagChip({ tag }: { tag: string }) {
  const known = Object.hasOwn(index.value?.config.types ?? FALLBACK_TYPE, tag);
  return <span class={`tag ${known ? `t-${tag}` : 't-other'}`}>{tagLabel(tag)}</span>;
}

export function DomainDot({ domain }: { domain: string }) {
  return <span class={`dom-dot dom-${domain}`} title={domainLabel(domain)} />;
}

export function Meter({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <span class="meter" title={`${done}/${total}`}>
      <i style={{ width: `${pct}%` }} />
    </span>
  );
}

export function Empty({ children = '没有内容' }: { children?: ComponentChildren }) {
  return <div class="empty">{children}</div>;
}

export function fmtDate(date: string): string {
  const [, m, d] = date.split('-');
  return `${Number(m)}月${Number(d)}日`;
}

export function shortDate(date: string): string {
  return date.slice(5).replace('-', '/');
}

export function pct(done: number, total: number): number {
  return total ? Math.round((done / total) * 100) : 0;
}

export function todayKey(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function isoWeekKey(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  const day = d.getDay() || 7;
  d.setDate(d.getDate() + 4 - day);
  const yearStart = new Date(d.getFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getFullYear()}-W${String(week).padStart(2, '0')}`;
}

const TAG_RE = /(^|\s)#[\p{L}\p{N}_-]+/gu;

export function stripTags(text: string): string {
  return text.replace(TAG_RE, ' ').replace(/\s+/g, ' ').trim();
}

export function esc(text: string): string {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|svg)(?:[?#].*)?$/i;

/** 流水果条里的行内 Markdown：链接、代码、粗体、图片；标签另行渲染 */
export function inlineHtml(source: string): string {
  let text = stripTags(source);
  const stash: string[] = [];
  const keep = (html: string) => `\uE000${stash.push(html) - 1}\uE000`;

  text = text.replace(/`([^`]+)`/g, (_m, code: string) => keep(`<code>${esc(code)}</code>`));
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt: string, href: string) => {
    const src = attachmentSrc(href);
    if (!src) return esc(`![${alt}](${href})`);
    return keep(
      `<img class="thumb" src="${esc(src)}" alt="${esc(alt)}" loading="lazy" data-zoom="${esc(src)}">`,
    );
  });
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => {
    const external = isExternal(href);
    return keep(
      `<a href="${esc(linkHref(href))}" class="text-link${external ? ' ext' : ''}"${external ? ' target="_blank" rel="noopener"' : ''}>${inlineHtml(label)}</a>`,
    );
  });
  text = text.replace(/\*\*([^*]+)\*\*/g, (_m, bold: string) =>
    keep(`<strong>${esc(bold)}</strong>`),
  );
  text = text.replace(/(?<![\w/.-])(T-\d{3,})(?![\w-])/g, (_m, id: string) =>
    keep(
      `<span class="copy-chip task-id" data-copy="${esc(id)}" role="button" tabindex="0" title="点击复制 ${esc(id)}">${esc(id)}<span class="copy-ico" aria-hidden="true"></span></span>`,
    ),
  );
  text = esc(text).replace(/\n/g, '<br>');
  return text.replace(/\uE000(\d+)\uE000/g, (_m, i: string) => stash[Number(i)] ?? '');
}

function isExternal(href: string): boolean {
  return /^(?:(?:https?:)?\/\/|mailto:)/i.test(href);
}

function attachmentSrc(href: string): string {
  const m = href.match(/^(?:\.{1,2}\/)*attachments\/(.+)$/);
  if (m) return `/attachments/${m[1]}`;
  if (IMAGE_EXT.test(href) && !isExternal(href)) return `/attachments/${href.replace(/^.*\//, '')}`;
  return '';
}

export function linkHref(href: string): string {
  if (href.startsWith('#') || isExternal(href) || href.startsWith('mailto:')) return href;
  const att = attachmentSrc(href);
  if (att) return att;
  const repo = href.match(/^([a-z0-9][a-z0-9-]*):(.+)$/i);
  if (repo) return docHref(href);
  const clean = href.split('#')[0];
  if (!clean) return href;
  const withMd = /\.[a-z0-9]+$/i.test(clean) ? clean : `${clean}.md`;
  return docHref(withMd);
}

/** 任务的时间轴：创建 → 截止，标出所有截止节点和今天 */
export function TaskAxis({
  task,
  today,
  labels = false,
}: {
  task: TaskSummary;
  today: string;
  labels?: boolean;
}) {
  const start = task.start;
  if (!start) return null;
  const dayNum = (value: string) => {
    const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
    return Number.isNaN(date.getTime()) ? null : Math.floor(date.getTime() / 86400000);
  };
  const startNum = dayNum(start);
  const dates = [today, task.due, ...task.deadlines.map((n) => n.date)].filter(Boolean).sort();
  const end = dates[dates.length - 1] ?? '';
  const endNum = dayNum(end);
  const span = startNum !== null && endNum !== null ? endNum - startNum : null;
  const elapsed = Math.max(0, Math.min((dayNum(today) ?? 0) - (startNum ?? 0), span ?? 0));
  const leftPct = span ? (elapsed / span) * 100 : 100;
  const marks = task.deadlines
    .filter((n) => {
      const num = dayNum(n.date);
      return startNum !== null && span && num !== null && num >= startNum && num <= (endNum ?? 0);
    })
    .map((n) => ({
      ...n,
      pos: span ? (((dayNum(n.date) ?? 0) - (startNum ?? 0)) / span) * 100 : 0,
    }));
  return (
    <div class={`tp-axis${labels ? '' : ' compact'}`}>
      {labels && start ? <span class="tp-axis-date">{start.slice(5, 10)}</span> : null}
      <span class="tp-track">
        <i class="tp-fill" style={{ width: `${leftPct}%` }} />
        {marks.map((mark) => (
          <i
            key={`${mark.date}-${mark.text}`}
            class={`tp-mark${mark.date < today ? ' past' : ''}`}
            style={{ left: `${mark.pos}%` }}
            title={`${mark.date} 截止：${mark.text}`}
          />
        ))}
        <b class="tp-today" style={{ left: `${leftPct}%` }} />
      </span>
      {labels && end ? <span class="tp-axis-date">{end.slice(5, 10)}</span> : null}
      {labels ? <span class="tp-axis-note">时间轴：圆点为截止，竖线为今天</span> : null}
    </div>
  );
}
