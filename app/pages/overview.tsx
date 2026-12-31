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

const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];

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
  code: string;
  title: string;
  hint: string;
  due: string;
  dueLabel: string;
  hot: boolean;
  href: string;
  extra: string;
  meta: string;
  progress?: number;
};

const KIND_LABEL: Record<WorkKind, string> = { task: '任务', mail: '邮件', issue: '问题' };

function KindIcon({ kind }: { kind: WorkKind }) {
  if (kind === 'task') return <Icon name="tasks" size={15} />;
  if (kind === 'mail') return <Icon name="mail" size={15} />;
  return <Icon name="issues" size={15} />;
}

/** 14 天记录足迹：柱高表示当天条数，今天描边，点击去当天 */
function Footprint({ today, dayCounts }: { today: string; dayCounts: Map<string, number> }) {
  const days: { date: string; count: number | null }[] = [];
  for (let i = 13; i >= 0; i--) {
    const date = addDays(today, -i);
    days.push({ date, count: dayCounts.has(date) ? (dayCounts.get(date) ?? 0) : null });
  }
  const max = Math.max(1, ...days.map((d) => d.count ?? 0));
  return (
    <div class="led-footprints">
      <div class="led-footprints-head">
        <span>近 14 天记录</span>
        <small>{days.filter((d) => d.count !== null).length} 天有记录</small>
      </div>
      <div class="led-foot-grid">
        {days.map((d, i) => {
          const count = d.count ?? 0;
          const cls = `led-cell${count ? ' has' : ''}${d.date === today ? ' today' : ''}`;
          const height = count ? Math.max(5, Math.round((count / max) * 32)) : 3;
          const title = `${cnDate(d.date)} ${weekdayOf(d.date)} · ${d.count === null ? '无记录' : `${d.count} 条`}`;
          const inner = (
            <>
              <i style={{ height: `${height}px` }} />
              {i === 13 || d.date === today || i === 0 ? (
                <small>{Number(d.date.slice(8))}</small>
              ) : (
                <small aria-hidden="true">&nbsp;</small>
              )}
            </>
          );
          return d.count !== null ? (
            <a class={cls} href={dayHref(d.date)} title={title} key={d.date}>
              {inner}
            </a>
          ) : (
            <span class={cls} title={title} key={d.date}>
              {inner}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function OverviewPage() {
  useEffect(() => {
    canFilter.value = false;
  }, []);

  const [events, setEvents] = useState<ScheduleEvent[]>([]);
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [mailTotal, setMailTotal] = useState(0);
  const [mailUnread, setMailUnread] = useState(0);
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
          setMailUnread(r.mailUnread);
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
  const yesterday = addDays(today, -1);
  const dayCounts = new Map((idx?.days ?? []).map((d) => [d.date, d.count]));
  const todayCount = dayCounts.get(today) ?? 0;
  const yesterdayCount = dayCounts.get(yesterday) ?? 0;
  const tasks = idx?.tasks ?? [];
  const activeTasks = tasks.filter((t) => t.status === '进行中' && !t.deleted);
  const activeIssues = (idx?.issues ?? []).filter((i) => i.status === '进行中');
  const nearestTask = [...activeTasks]
    .filter((t) => t.due)
    .sort((a, b) => a.due.localeCompare(b.due))[0];
  const dailyNotes = notes
    .filter((n) => n.daily)
    .sort(
      (a, b) => noteDate(b.path).localeCompare(noteDate(a.path)) || b.path.localeCompare(a.path),
    );
  const recentNotes = notes
    .filter((n) => !n.daily)
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || ''))
    .slice(0, 4);
  const pinnedNotes = notes
    .filter((n) => n.pinned && !n.daily)
    .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));

  const [selected, setSelected] = useState(today);
  const [weekStart, setWeekStart] = useState(() => addDays(today, -6));
  const [filter, setFilter] = useState<'all' | WorkKind>('all');
  const [showAll, setShowAll] = useState(false);

  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const selectedEvents = events.filter((e) => e.date === selected);
  const weekEventCount = weekDays.reduce(
    (sum, d) => sum + events.filter((e) => e.date === d).length,
    0,
  );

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
        code: task.id || '任务',
        title,
        hint: task.next[0]?.text ?? (total ? `已完成 ${done} / ${total} 项` : task.project),
        due: task.due,
        dueLabel: task.due
          ? `${task.due.slice(5).replace('-', '/')} · ${dueHint(task.due, today)}`
          : '无截止日',
        hot: !!task.due && task.due <= today,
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
        code: `邮件 ${mailDay(todo.mailDate)}`,
        title: todo.title,
        hint: `${kind} · 从邮件识别`,
        due: todo.due,
        dueLabel: todo.due ? dueHint(todo.due, today) : '待回复',
        hot: !!todo.due && todo.due <= today,
        href: `#/mail?uid=${todo.uid}`,
        extra: '从邮件中识别出的待办，打开邮件查看原文与上下文。',
        meta: `邮件 ${mailDay(todo.mailDate)}${todo.due ? ` · 截止 ${todo.due}` : ''}`,
      };
    }),
    ...activeIssues.map(
      (issue): WorkItem => ({
        key: `issue-${issue.path}`,
        kind: 'issue',
        code: issue.date.slice(5).replace('-', '/'),
        title: issue.title,
        hint: [issue.project, issue.status].filter(Boolean).join(' · '),
        due: issue.date,
        dueLabel: issue.date.slice(5).replace('-', '/'),
        hot: false,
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
      const ad = a.due || '9999-99-99';
      const bd = b.due || '9999-99-99';
      if (ad !== bd) return ad.localeCompare(bd);
      return a.kind.localeCompare(b.kind);
    });
  const visibleWork = showAll ? filteredWork : filteredWork.slice(0, 6);

  const heroNote = dailyNotes.find((n) => noteDate(n.path) === yesterday) ?? dailyNotes[0];
  const heroDate = heroNote ? noteDate(heroNote.path) : '';
  const heroTitle = heroNote?.title.split('｜').pop()?.trim() ?? '';

  const todayDate = new Date(`${today}T00:00:00`);

  usePageHead(() => null, []);

  return (
    <div class="led">
      <header class="led-head">
        <div class="led-headline">
          <div class="led-date">
            <b>{todayDate.getDate()}</b>
            <div>
              <span>
                {todayDate.getMonth() + 1} 月 · {weekdayOf(today)}
              </span>
              <small>已记录 {dayCounts.size} 天</small>
            </div>
          </div>
          <p class="led-status">
            今天已记录 <b>{todayCount}</b> 条，昨日 {yesterdayCount} 条
            {activeTasks.length ? (
              <>
                ；<b>{activeTasks.length}</b> 项任务进行中
              </>
            ) : null}
            {todoUndone ? (
              <>
                ，<b>{todoUndone}</b> 件邮件待办
              </>
            ) : null}
            {mailUnread ? (
              <>
                ，<b>{mailUnread}</b> 封未读邮件
              </>
            ) : null}
            {activeIssues.length ? (
              <>
                ，<b>{activeIssues.length}</b> 个问题待跟进
              </>
            ) : null}
            。
          </p>
        </div>
        <Footprint today={today} dayCounts={dayCounts} />
      </header>

      <nav class="led-summary" aria-label="工作概况">
        <a href={dayCounts.has(today) ? dayHref(today) : '#/review'}>
          <span>今日流水</span>
          <b>{todayCount}</b>
          <small>昨日 {yesterdayCount} 条</small>
        </a>
        <a href="#/tasks">
          <span>进行中任务</span>
          <b>{activeTasks.length}</b>
          <small>{nearestTask?.due ? `${nearestTask.due.slice(5)} 到期` : '暂无到期日'}</small>
        </a>
        <a href="#/mail">
          <span>邮件待办</span>
          <b>{todoUndone}</b>
          <small>共 {mailTotal} 封邮件</small>
        </a>
        <a href="#/mail" class={`led-unread${mailUnread ? ' has-unread' : ''}`}>
          <span>未读邮件</span>
          <b>{mailUnread}</b>
          <small>{mailUnread ? '待查看' : '全部已读'}</small>
        </a>
        <a href="#/issues">
          <span>待跟进问题</span>
          <b>{activeIssues.length}</b>
          <small>共 {idx?.issues.length ?? 0} 个问题</small>
        </a>
      </nav>

      <div class="led-main">
        <section class="led-work" aria-labelledby="led-work-title">
          <div class="led-tabs">
            <h2 id="led-work-title">工作清单</h2>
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
                  setShowAll(false);
                }}
              >
                {label}
                <span>{n}</span>
              </button>
            ))}
          </div>
          {visibleWork.length ? (
            <div class="led-rows">
              {visibleWork.map((item) => (
                <details class={`led-row ${item.kind}`} key={item.key}>
                  <summary>
                    <span class="led-code">
                      <span class={`led-kind-icon ${item.kind}`}>
                        <KindIcon kind={item.kind} />
                      </span>
                      {item.code}
                    </span>
                    <span class="led-body">
                      <span class="led-title">{item.title}</span>
                      <span class="led-hint">{item.hint}</span>
                    </span>
                    <span class={`led-due${item.hot ? ' hot' : ''}`}>{item.dueLabel}</span>
                  </summary>
                  <div class="led-extra">
                    <p>{item.extra}</p>
                    {typeof item.progress === 'number' ? (
                      <div
                        class="led-progress"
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
                    <div class="led-extra-foot">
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
                  class="led-more"
                  aria-expanded={showAll}
                  onClick={() => setShowAll((v) => !v)}
                >
                  {showAll ? '收起 ↑' : `展开其余 ${filteredWork.length - 6} 项 ↓`}
                </button>
              ) : null}
            </div>
          ) : (
            <p class="led-empty">
              {work.length ? '这个分类下没有待跟进项' : '暂时没有进行中的任务、邮件待办或问题'}
            </p>
          )}
        </section>

        <aside class="led-side">
          <section class="led-sched" aria-labelledby="led-sched-title">
            <div class="led-side-head">
              <h2 id="led-sched-title">日程</h2>
              <span class="led-week-nav">
                <button
                  type="button"
                  aria-label="上一周"
                  onClick={() => {
                    const prev = addDays(weekStart, -7);
                    setWeekStart(prev);
                    setSelected(addDays(prev, 6));
                  }}
                >
                  ‹
                </button>
                <button
                  type="button"
                  aria-label="下一周"
                  onClick={() => {
                    const next = addDays(weekStart, 7);
                    setWeekStart(next);
                    setSelected(next);
                  }}
                >
                  ›
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelected(today);
                    setWeekStart(addDays(today, -6));
                  }}
                  disabled={selected === today && weekStart === addDays(today, -6)}
                >
                  回到今天
                </button>
              </span>
            </div>
            <div class="led-week">
              {weekDays.map((day) => {
                const n = events.filter((e) => e.date === day).length;
                return (
                  <button
                    type="button"
                    key={day}
                    class={`led-day${day === selected ? ' on' : ''}${day === today ? ' today' : ''}`}
                    aria-pressed={day === selected}
                    title={`${cnDate(day)} ${weekdayOf(day)}${n ? ` · ${n} 个日程` : ''}`}
                    onClick={() => setSelected(day)}
                  >
                    <small>{WEEK_CN[new Date(`${day}T00:00:00`).getDay()]}</small>
                    <b>{Number(day.slice(8))}</b>
                    <i class={n ? 'has' : undefined} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
            <div class="led-sched-list">
              {selectedEvents.length ? (
                selectedEvents.map((e) => {
                  const mailUid = e.uids[0];
                  const location = e.location.replace(/^萤石总部园区/, '');
                  return (
                    <a
                      class={`led-event${mailUid ? ' has-mail' : ''}`}
                      href={mailUid ? `#/mail?uid=${mailUid}` : `#/review/schedule/${e.date}`}
                      title={mailUid ? '打开原邮件' : '查看日程'}
                      key={e.id}
                    >
                      <time>{e.start}</time>
                      <span>
                        {e.title}
                        <small>
                          {location}
                          {mailUid
                            ? `${location ? ' · ' : ''}邮件${e.uids.length > 1 ? ` 等 ${e.uids.length} 封` : ''} ↗`
                            : ''}
                        </small>
                      </span>
                    </a>
                  );
                })
              ) : (
                <p class="led-sched-empty">
                  {selected === today ? '今天没有日程安排。' : `${cnDate(selected)} 没有日程。`}
                </p>
              )}
            </div>
            <p class="led-sched-foot">
              {selected === today ? '今天' : cnDate(selected)} · {selectedEvents.length} 场 · 本周共{' '}
              {weekEventCount} 场
            </p>
          </section>
        </aside>
      </div>

      <section class="led-docs" aria-labelledby="led-docs-title">
        <div class="led-side-head">
          <h2 id="led-docs-title">资料</h2>
          <a href="#/documents">全部文档 ↗</a>
        </div>
        <div class="led-docs-grid">
          {pinnedNotes.length ? (
            <div class="led-doc-group">
              <span class="led-doc-label">常用资料</span>
              {pinnedNotes.slice(0, 3).map((note) => (
                <a class="led-note" href={docHref(note.path)} key={note.path}>
                  <span>{note.title}</span>
                  <small>{note.category}</small>
                </a>
              ))}
            </div>
          ) : null}
          <div class="led-doc-group">
            <span class="led-doc-label">最近笔记</span>
            {recentNotes.length ? (
              recentNotes.slice(0, 3).map((note) => (
                <a class="led-note" href={docHref(note.path)} key={note.path}>
                  <span>{note.title}</span>
                  <small>{note.updated?.slice(5, 10) ?? note.category}</small>
                </a>
              ))
            ) : (
              <p class="led-empty">还没有知识笔记</p>
            )}
          </div>
          {heroNote ? (
            <a class="led-learn" href={docHref(heroNote.path)}>
              <small>每日学习{heroDate ? ` · ${heroDate.slice(5).replace('-', '/')}` : ''}</small>
              <b>{heroTitle || heroNote.title}</b>
              <span>{heroNote.excerpt}</span>
              <em>
                {heroNote.questionCount ? `阅读 ${heroNote.questionCount} 个问题` : '打开学习笔记'}{' '}
                ↗
              </em>
            </a>
          ) : null}
        </div>
      </section>

      <footer class="led-foot">
        <span>
          Almanac · {notes.length} 篇笔记 · {tasks.length} 个任务 · {idx?.issues.length ?? 0} 个问题
        </span>
        <span>
          {todayDate.getFullYear()} 年 {todayDate.getMonth() + 1} 月 {todayDate.getDate()} 日
        </span>
      </footer>
    </div>
  );
}
