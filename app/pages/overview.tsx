import { useEffect, useState } from 'preact/hooks';
import { api, type ScheduleEvent, type TodoItem } from '../api.ts';
import { canFilter, usePageHead } from '../layout.tsx';
import { dayHref, docHref, taskHref } from '../router.ts';
import { index } from '../store.ts';
import { Icon, pct, todayKey } from '../utils.tsx';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function addDays(key: string, delta: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d + delta);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function cnDate(key: string): string {
  const [, m, d] = key.split('-');
  return `${Number(m)} 月 ${Number(d)} 日`;
}

function weekdayOf(key: string): string {
  const date = new Date(`${key}T00:00:00`);
  return `星期${'日一二三四五六'[date.getDay()]}`;
}

function shortWeekday(key: string): string {
  const date = new Date(`${key}T00:00:00`);
  return '日一二三四五六'[date.getDay()];
}

function daysBetween(from: string, to: string): number {
  const a = new Date(`${from}T00:00:00`).getTime();
  const b = new Date(`${to}T00:00:00`).getTime();
  return Math.round((b - a) / 86400000);
}

function mailDay(raw: string): string {
  const d = new Date(raw);
  if (!Number.isNaN(d.getTime())) return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return raw.slice(0, 10);
}

function dueHint(due: string, today: string): string {
  if (!due) return '';
  const n = daysBetween(today, due);
  if (n > 0) return `还剩 ${n} 天`;
  if (n === 0) return '今天到期';
  return `逾期 ${-n} 天`;
}

function noteDate(path: string): string {
  return path.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? '';
}

type WorkKind = 'task' | 'mail' | 'issue';
type WorkItem = {
  key: string;
  kind: WorkKind;
  title: string;
  hint: string;
  due: string;
  dueLabel: string;
  href: string;
  extra: string;
  meta: string;
  progress?: number;
};

const KIND_LABEL: Record<WorkKind, string> = { task: '任务', mail: '邮件', issue: '问题' };

function WorkIcon({ kind }: { kind: WorkKind }) {
  if (kind === 'task') return <Icon name="tasks" size={16} />;
  if (kind === 'mail') return <Icon name="mail" size={16} />;
  return <Icon name="issues" size={16} />;
}

function HeroArt() {
  return (
    <svg
      class="hm-art"
      viewBox="0 0 500 110"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="452" cy="24" r="14" fill="#f1d7a6" opacity="0.92" />
      <path fill="#8fb3a1" d="M230 110 345 87 390 62 412 67 456 41 470 45 500 28V110Z" />
      <path fill="#568a7b" d="M175 110 310 80 360 85 398 67 436 74 485 51 500 56V110Z" />
      <path fill="#2c665b" d="M40 110 220 88 350 97 405 79 438 83 500 61V110Z" />
      <path fill="#15463f" d="M310 110 389 92 430 98 500 77V110Z" />
    </svg>
  );
}

export function OverviewPage() {
  useEffect(() => {
    canFilter.value = false;
  }, []);

  const [events, setEvents] = useState<ScheduleEvent[]>([]);
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [mailTotal, setMailTotal] = useState(0);
  const [todoUndone, setTodoUndone] = useState(0);
  useEffect(() => {
    let alive = true;
    void api
      .schedule()
      .then((r) => {
        if (alive) setEvents(r.events);
      })
      .catch(() => {});
    void api
      .todos()
      .then((r) => {
        if (alive) {
          setTodos(r.todos.filter((t) => !t.done));
          setTodoUndone(r.undone);
          setMailTotal(r.mailTotal);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const idx = index.value;
  const notes = idx?.learning.notes ?? [];
  const today = todayKey();
  const dayCounts = new Map((idx?.days ?? []).map((d) => [d.date, d.count]));
  const todayCount = dayCounts.get(today) ?? 0;
  const tasks = idx?.tasks ?? [];
  const activeTasks = tasks.filter((t) => t.status === '进行中');
  const activeIssues = (idx?.issues ?? []).filter((i) => i.status === '进行中');
  const dailyNotes = notes
    .filter((n) => n.daily)
    .sort(
      (a, b) => noteDate(b.path).localeCompare(noteDate(a.path)) || b.path.localeCompare(a.path),
    );
  const recentNotes = notes
    .filter((n) => !n.daily)
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || ''))
    .slice(0, 5);
  const pinnedNotes = notes
    .filter((n) => n.pinned && !n.daily)
    .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));

  const [selected, setSelected] = useState(today);
  const [filter, setFilter] = useState<'all' | WorkKind>('all');
  const [showAllWork, setShowAllWork] = useState(false);
  const [docTabChoice, setDocTab] = useState<'pinned' | 'recent' | 'daily' | null>(null);

  const selectedDate = new Date(`${selected}T00:00:00`);
  const selectedDow = selectedDate.getDay();
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(selected, i - selectedDow));
  const selectedEvents = events.filter((e) => e.date === selected);
  const weekEventCount = weekDays.reduce(
    (sum, d) => sum + events.filter((e) => e.date === d).length,
    0,
  );
  const selectedLogCount = dayCounts.get(selected) ?? 0;

  const work: WorkItem[] = [
    ...activeTasks.map((task): WorkItem => {
      const total = task.progress.total;
      const done = task.progress.done;
      const p = total ? pct(done, total) : undefined;
      const title =
        task.project && !task.title.startsWith(task.project)
          ? `${task.project} · ${task.title}`
          : task.title;
      return {
        key: `task-${task.path}`,
        kind: 'task',
        title,
        hint: task.next[0]?.text ?? (total ? `已完成 ${done} / ${total} 项` : task.project),
        due: task.due,
        dueLabel: task.due
          ? `${task.due.slice(5).replace('-', '/')} · ${dueHint(task.due, today)}`
          : '无截止日',
        href: taskHref(task.path),
        extra:
          task.next[0]?.text ??
          task.leaves.find((l) => !l.complete)?.text ??
          '打开任务查看子任务与节点',
        meta: `${task.id}${total ? ` · 已完成 ${done}/${total} 项 · ${p}%` : ''}`,
        progress: p,
      };
    }),
    ...todos.map((todo): WorkItem => {
      const kind = todo.kind === 'deadline' ? '截止' : todo.kind === 'remind' ? '提醒' : '待办';
      return {
        key: `mail-${todo.id}`,
        kind: 'mail',
        title: todo.title,
        hint: `${kind} · 邮件 ${mailDay(todo.mailDate)}`,
        due: todo.due,
        dueLabel: todo.due ? dueHint(todo.due, today) : '待回复',
        href: `#/mail?uid=${todo.uid}`,
        extra: '从邮件中识别出的待办，打开邮件查看原文与上下文。',
        meta: `邮件 ${mailDay(todo.mailDate)}${todo.due ? ` · 截止 ${todo.due}` : ''}`,
      };
    }),
    ...activeIssues.map(
      (issue): WorkItem => ({
        key: `issue-${issue.path}`,
        kind: 'issue',
        title: issue.title,
        hint: [issue.project, issue.status].filter(Boolean).join(' · '),
        due: issue.date,
        dueLabel: issue.date.slice(5).replace('-', '/'),
        href: docHref(issue.path),
        extra: issue.excerpt || '打开问题查看根因与处理记录。',
        meta: [issue.status, issue.project].filter(Boolean).join(' · '),
      }),
    ),
  ];
  const countBy = (kind: WorkKind) => work.filter((w) => w.kind === kind).length;
  const filteredWork = work
    .filter((w) => filter === 'all' || w.kind === filter)
    .sort((a, b) => {
      // 有截止日的排前面；同为今天/逾期先提醒；其余保持任务 → 邮件 → 问题
      const ad = a.due || '9999-99-99';
      const bd = b.due || '9999-99-99';
      if (ad !== bd) return ad.localeCompare(bd);
      return a.kind.localeCompare(b.kind);
    });
  const visibleWork = showAllWork ? filteredWork : filteredWork.slice(0, 6);

  const pinnedCount = pinnedNotes.length;
  const docTab = docTabChoice ?? (pinnedCount ? 'pinned' : 'recent');
  const docRows: {
    key: string;
    href: string;
    title: string;
    meta: string;
    icon: string;
    note?: string;
  }[] =
    docTab === 'pinned'
      ? pinnedNotes.map((n) => ({
          key: n.path,
          href: docHref(n.path),
          title: n.title,
          meta: [n.category, n.projects[0]].filter(Boolean).join(' · ') || '常用资料',
          icon: 'learning',
        }))
      : docTab === 'recent'
        ? recentNotes.map((n) => ({
            key: n.path,
            href: docHref(n.path),
            title: n.title,
            meta: [n.category, n.updated?.slice(5, 10)].filter(Boolean).join(' · '),
            icon: 'days',
          }))
        : dailyNotes.slice(0, 5).map((n) => ({
            key: n.path,
            href: docHref(n.path),
            title: n.title,
            meta: noteDate(n.path).slice(5).replace('-', '/') || '每日学习',
            icon: 'learning',
            note: n.excerpt,
          }));

  const [m, d] = today.split('-');
  const selYear = selected.slice(0, 4);
  const selMonth = Number(selected.slice(5, 7));

  usePageHead(() => null, []);

  return (
    <div class="hm">
      <section class="hm-hero">
        <div class="hm-hero-top">
          <div class="hm-date">
            <b>{selected.slice(8, 10)}</b>
            <div>
              <span class="hm-weekday">{weekdayOf(selected)}</span>
              <small>
                {selYear} 年 {selMonth} 月{selected === today ? ' · 今天' : ''}
              </small>
            </div>
          </div>
          <div class="hm-week-wrap">
            <div class="hm-week-nav">
              <button
                type="button"
                aria-label="上一周"
                onClick={() => setSelected(addDays(selected, -7))}
              >
                ‹
              </button>
              <span>
                {Number(weekDays[0].slice(5, 7))}.{Number(weekDays[0].slice(8, 10))} –{' '}
                {Number(weekDays[6].slice(5, 7))}.{Number(weekDays[6].slice(8, 10))}
              </span>
              <button
                type="button"
                aria-label="下一周"
                onClick={() => setSelected(addDays(selected, 7))}
              >
                ›
              </button>
            </div>
            <div class="hm-week">
              {weekDays.map((day) => {
                const ev = events.filter((e) => e.date === day).length;
                const logs = dayCounts.get(day) ?? 0;
                const on = day === selected;
                return (
                  <button
                    type="button"
                    key={day}
                    class={`hm-day${on ? ' on' : ''}${day === today ? ' today' : ''}`}
                    aria-pressed={on}
                    title={`${cnDate(day)}${ev ? ` · ${ev} 个日程` : ''}${logs ? ` · ${logs} 条记录` : ''}`}
                    onClick={() => setSelected(day)}
                  >
                    <small>{shortWeekday(day)}</small>
                    <b>{Number(day.slice(8))}</b>
                    <span class="hm-day-mark" aria-hidden="true">
                      {ev ? <i class="ev" /> : null}
                      {logs ? <i class="log" /> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <div class="hm-lede">
          <p>
            {cnDate(today)} · 今日 <b>{todayCount}</b> 条流水
            <em>·</em>
            {activeTasks.length} 项任务进行中
            <em>·</em>
            {activeIssues.length} 个问题待跟进
          </p>
          <a href={dayCounts.has(today) ? dayHref(today) : '#/review'}>
            今日流水 {todayCount} 条 ↗
          </a>
        </div>
        <HeroArt />
      </section>

      <section class="hm-agenda" aria-live="polite">
        <div class="hm-agenda-head">
          <b>{selected === today ? '今日日程' : `${cnDate(selected)} 日程`}</b>
        </div>
        {selectedEvents.length ? (
          <div class="hm-agenda-list">
            {selectedEvents.map((e) => (
              <a class="hm-event" href={`#/review/schedule/${e.date}`} key={e.id}>
                <time>{e.start}</time>
                <span>{e.title}</span>
                {e.location ? <small>{e.location.replace(/^萤石总部园区/, '')}</small> : null}
              </a>
            ))}
          </div>
        ) : (
          <span class="hm-agenda-empty">
            {selectedLogCount ? `当日 ${selectedLogCount} 条记录` : '暂无安排'}
          </span>
        )}
        <div class="hm-agenda-tail">
          {selected !== today ? (
            <button type="button" onClick={() => setSelected(today)}>
              回到今天
            </button>
          ) : (
            <small>本周共 {weekEventCount} 场</small>
          )}
        </div>
      </section>

      <section class="hm-section" aria-labelledby="hm-work-title">
        <div class="hm-tabs">
          <h2 id="hm-work-title">工作清单</h2>
          {(
            [
              ['all', '全部', work.length],
              ['task', '任务', countBy('task')],
              ['mail', '邮件', countBy('mail')],
              ['issue', '问题', countBy('issue')],
            ] as const
          ).map(([key, label, n]) => (
            <button
              type="button"
              key={key}
              aria-pressed={filter === key}
              onClick={() => {
                setFilter(key);
                setShowAllWork(false);
              }}
            >
              {label}
              <span>{n}</span>
            </button>
          ))}
          <small class="hm-tabs-tail">
            邮件待办 {todoUndone} / 全部 {mailTotal}
          </small>
        </div>
        {visibleWork.length ? (
          <div class="hm-rows">
            {visibleWork.map((item) => (
              <details class={`hm-row hm-${item.kind}`} key={item.key}>
                <summary>
                  <span class="hm-kind">
                    <span class={`hm-kind-tile ${item.kind}`}>
                      <WorkIcon kind={item.kind} />
                    </span>
                    {KIND_LABEL[item.kind]}
                  </span>
                  <span class="hm-subject">{item.title}</span>
                  <span class="hm-hint">{item.hint}</span>
                  <span
                    class={`hm-due${
                      item.due === today || (item.due && item.due < today && item.kind !== 'issue')
                        ? ' hot'
                        : ''
                    }`}
                  >
                    {item.dueLabel}
                  </span>
                </summary>
                <div class="hm-extra">
                  <p>{item.extra}</p>
                  {typeof item.progress === 'number' ? (
                    <div
                      class="hm-progress"
                      role="progressbar"
                      aria-valuenow={item.progress}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label="完成度"
                    >
                      <span class="track">
                        <i style={{ width: `${item.progress}%` }} />
                      </span>
                      <span class="pct">{item.progress}%</span>
                    </div>
                  ) : null}
                  <div class="hm-extra-foot">
                    <small>{item.meta}</small>
                    <a href={item.href}>
                      {item.kind === 'task'
                        ? '打开任务'
                        : item.kind === 'mail'
                          ? '打开邮件'
                          : '打开问题'}{' '}
                      ↗
                    </a>
                  </div>
                </div>
              </details>
            ))}
            {filteredWork.length > 6 ? (
              <button
                type="button"
                class="hm-more"
                aria-expanded={showAllWork}
                onClick={() => setShowAllWork((v) => !v)}
              >
                {showAllWork ? '收起 ↑' : `展开其余 ${filteredWork.length - 6} 项 ↓`}
              </button>
            ) : null}
          </div>
        ) : (
          <p class="hm-empty">
            {work.length ? '这个分类下没有待跟进项' : '暂时没有进行中的任务、邮件待办或问题'}
          </p>
        )}
      </section>

      <section class="hm-section hm-docs" aria-labelledby="hm-docs-title">
        <div class="hm-tabs">
          <h2 id="hm-docs-title">资料与笔记</h2>
          {(
            [
              ['pinned', '常用资料', pinnedCount],
              ['recent', '最近笔记', recentNotes.length],
              ['daily', '每日学习', dailyNotes.length],
            ] as const
          ).map(([key, label, n]) => (
            <button
              type="button"
              key={key}
              aria-pressed={docTab === key}
              onClick={() => setDocTab(key)}
            >
              {label}
              <span>{n}</span>
            </button>
          ))}
          <a class="hm-tabs-tail hm-all-docs" href="#/documents">
            全部文档 ↗
          </a>
        </div>
        {docRows.length ? (
          <div class="hm-rows">
            {docRows.map((row) => (
              <a class="hm-doc" href={row.href} key={row.key}>
                <span class={`hm-kind-tile doc`}>
                  <Icon name={row.icon} size={16} />
                </span>
                <span class="hm-doc-body">
                  <span class="hm-subject">{row.title}</span>
                  {row.note ? <span class="hm-doc-note">{row.note}</span> : null}
                </span>
                <small>{row.meta}</small>
                <span class="hm-doc-arrow" aria-hidden="true">
                  ↗
                </span>
              </a>
            ))}
          </div>
        ) : (
          <p class="hm-empty">
            {docTab === 'pinned' ? '还没有置顶的常用资料，可在文档页收藏。' : '还没有相关笔记。'}
          </p>
        )}
      </section>

      <footer class="hm-foot">
        <span>
          Almanac · {notes.length} 篇学习笔记 · {tasks.length} 个任务 · {idx?.issues.length ?? 0}{' '}
          个问题
        </span>
        <span>
          {Number(m)} 月 {Number(d)} 日 {weekdayOf(today)}
        </span>
      </footer>
    </div>
  );
}
