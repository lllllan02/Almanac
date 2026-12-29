import type { ComponentChildren, JSX } from 'preact';
import type { Subtask, Task } from '../core/model.ts';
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
  check: <path d="m20 6-11 11-5-5" />,
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </>
  ),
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

/** 流水果条里的行内 Markdown：链接、代码、粗体、删除线、图片；标签另行渲染 */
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
  text = text.replace(/~~([^~]+)~~/g, (_m, del: string) => keep(`<del>${esc(del)}</del>`));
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

export type TaskTrackTab = 'subtasks' | 'nodes' | 'pending' | 'notes' | 'flow' | 'issues';

const DAY_MS = 86400000;

function dayValue(value: string | undefined | null): number | null {
  const date = value?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!date) return null;
  const ms = Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]));
  return Number.isNaN(ms) ? null : ms / DAY_MS;
}

function isoDay(value: number): string {
  return new Date(value * DAY_MS).toISOString().slice(0, 10);
}

function leafSubtasks(nodes: Subtask[]): Subtask[] {
  const out: Subtask[] = [];
  for (const node of nodes) {
    if (node.children.length) out.push(...leafSubtasks(node.children));
    else out.push(node);
  }
  return out;
}

type TrackDot = {
  key: string;
  at: number;
  state: 'done' | 'open';
  title: string;
};

/** 详情页和概览共用的任务数据：叶子子任务、截止节点，以及节点页签要的原始节点 */
type TrackData = {
  leaves: { text: string; complete: boolean; doneAt: string }[];
  deadlines: { date: string; text: string }[];
  nodes: { date: string; time?: string; type?: string; text: string }[];
};

function trackData(task: Task | TaskSummary): TrackData {
  if ('leaves' in task) {
    return { leaves: task.leaves, deadlines: task.deadlines, nodes: [] };
  }
  return {
    leaves: leafSubtasks(task.subtasks).map((node) => ({
      text: node.text,
      complete: node.checkbox,
      doneAt: node.doneAt,
    })),
    deadlines: task.nodes.filter((node) => node.type === '截止'),
    nodes: task.nodes,
  };
}

/**
 * 任务详情页的唯一进度条：填充是子任务完成度，节点按时间落点。
 * 子任务页签显示完成 / 待完成的子任务，节点页签显示节点事件，
 * 其他页签只保留截止和今天，避免无关信息堆在轴上。
 */
export function TaskTimeline({
  task,
  tab,
  today,
  compact = false,
}: {
  task: Task | TaskSummary;
  tab: TaskTrackTab;
  today: string;
  compact?: boolean;
}) {
  const now = dayValue(today);
  if (now === null) return null;

  const { leaves, deadlines, nodes } = trackData(task);
  // 概览只带 start，详情带节点日期；用 start 对齐两边的起点
  const origin = 'start' in task ? task.start || task.created : task.created;
  const done = leaves.filter((node) => node.complete);
  const open = leaves.filter((node) => !node.complete);
  const undatedDone = done.filter((node) => dayValue(node.doneAt) === null).length;
  const dated = [origin, task.due, ...nodes.map((node) => node.date)]
    .map(dayValue)
    .filter((value): value is number => value !== null);
  for (const node of done) {
    const value = dayValue(node.doneAt);
    if (value !== null) dated.push(value);
  }
  dated.push(now);

  let start = Math.min(...dated);
  let end = Math.max(...dated);
  const anchors = [task.due, ...deadlines.map((node) => node.date)]
    .map(dayValue)
    .filter((value): value is number => value !== null && value >= now)
    .sort((a, b) => a - b);
  const anchor = anchors[0] ?? null;
  // 没有未来截止时，给待完成子任务留出一段「未排期」的展示区
  if (open.length && (anchor === null || anchor <= now)) end = Math.max(end, now + 14);
  if (start === end) {
    start -= 7;
    end += 7;
  }
  const span = Math.max(end - start, 1);
  const pos = (value: number) => Math.min(99, Math.max(1, ((value - start) / span) * 100));
  const fill = task.progress.total ? (task.progress.done / task.progress.total) * 100 : 0;

  const dots: TrackDot[] = [];
  if (tab === 'subtasks') {
    done.forEach((node, i) => {
      const at = dayValue(node.doneAt);
      if (at === null) return;
      dots.push({
        key: `done-${i}`,
        at,
        state: 'done',
        title: `${node.doneAt.slice(0, 10)} 完成：${node.text}`,
      });
    });
    const until = anchor && anchor > now ? anchor : now + 14;
    open.forEach((node, i) => {
      dots.push({
        key: `open-${i}`,
        at: now + ((i + 1) / (open.length + 1)) * (until - now),
        state: 'open',
        title: `待完成：${node.text}（${
          anchor && anchor > now ? `计划排到 ${isoDay(anchor)} 前` : '未排期，按未来两周排布'
        }）`,
      });
    });
  } else if (tab === 'nodes') {
    nodes.forEach((node, i) => {
      const at = dayValue(node.date) ?? now;
      dots.push({
        key: `node-${i}`,
        at,
        state: node.type === '完成' || at <= now ? 'done' : 'open',
        title: `${node.date} ${node.time ? `${node.time} ` : ''}${node.type ? `${node.type}：` : ''}${node.text}`,
      });
    });
  }

  // 同一天的节点并排错开，避免完全叠住
  const groups = new Map<number, TrackDot[]>();
  for (const dot of [...dots].sort((a, b) => a.at - b.at)) {
    const key = Math.round(dot.at * 10) / 10;
    const group = groups.get(key);
    if (group) group.push(dot);
    else groups.set(key, [dot]);
  }
  const placed = [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .flatMap(([, group]) =>
      group.map((dot, i) => ({
        ...dot,
        left: `calc(${pos(dot.at)}% + ${(i - (group.length - 1) / 2) * 9}px)`,
      })),
    );

  const ticks = new Map<number, { key: string; at: number; past: boolean; title: string }>();
  for (const node of deadlines) {
    const at = dayValue(node.date);
    if (at !== null)
      ticks.set(at, {
        key: `d-${at}`,
        at,
        past: at < now,
        title: `${node.date} 截止：${node.text}`,
      });
  }
  const dueAt = dayValue(task.due);
  if (dueAt !== null && !ticks.has(dueAt)) {
    ticks.set(dueAt, {
      key: `due-${dueAt}`,
      at: dueAt,
      past: dueAt < now,
      title: `${task.due} 任务截止`,
    });
  }

  let note =
    tab === 'subtasks'
      ? '填充＝完成度 · 实心＝已完成 · 空心＝待完成 · 竖点＝截止 · 竖线＝今天'
      : tab === 'nodes'
        ? '填充＝完成度 · 实心＝已发生 · 空心＝未到 · 竖点＝截止 · 竖线＝今天'
        : '填充＝完成度 · 竖点＝截止 · 竖线＝今天';
  if (tab === 'subtasks' && undatedDone) note += ` · 另有 ${undatedDone} 项完成未记日期`;

  return (
    <div class={`tp-timeline${compact ? ' compact' : ''}`}>
      <div class="tp-track">
        <i class="tp-fill" style={{ width: `${fill}%` }} />
        {[...ticks.values()].map((tick) => (
          <button
            type="button"
            key={tick.key}
            class={`tp-tick${tick.past ? ' past' : ''}`}
            style={{ left: `${pos(tick.at)}%` }}
            data-tip={tick.title}
            aria-label={tick.title}
          />
        ))}
        {placed.map((dot) => (
          <button
            type="button"
            key={dot.key}
            class={`tp-dot ${dot.state}`}
            style={{ left: dot.left }}
            data-tip={dot.title}
            aria-label={dot.title}
          />
        ))}
        <b class="tp-today" style={{ left: `${pos(now)}%` }} data-tip={`今天 ${today}`} />
      </div>
      <div class="tp-scale">
        <span class="tp-axis-date">{isoDay(start).slice(5)}</span>
        {compact ? null : <span class="tp-axis-note">{note}</span>}
        <span class="tp-axis-date">{isoDay(end).slice(5)}</span>
      </div>
    </div>
  );
}
