import { useEffect, useState } from 'preact/hooks';
import { api, type ScheduleEvent, type Summary, type TodoItem } from '../api.ts';
import { canFilter, usePageHead } from '../layout.tsx';
import { dayHref, docHref, taskHref } from '../router.ts';
import { index } from '../store.ts';
import { isoWeekKey, pct, todayKey } from '../utils.tsx';

type NoteSummary = Summary['learning']['notes'][number];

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

const MONTHS_CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];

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

function notesOf(): NoteSummary[] {
  return index.value?.learning.notes ?? [];
}

function noteDate(path: string): string {
  return path.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? '';
}

/** 报头右侧：近 7 / 14 天记录条数，圆角短柱，只标最高几天和今天 */
function WeekChart({ today }: { today: string }) {
  const [span, setSpan] = useState(7);
  const counts = new Map((index.value?.days ?? []).map((d) => [d.date, d.count]));
  const values: { date: string; count: number | null; day: number }[] = [];
  for (let i = span - 1; i >= 0; i--) {
    const date = addDays(today, -i);
    values.push({
      date,
      count: counts.has(date) ? (counts.get(date) ?? 0) : null,
      day: Number(date.slice(8)),
    });
  }
  const max = Math.max(1, ...values.map((v) => v.count ?? 0));
  const total = values.reduce((sum, v) => sum + (v.count ?? 0), 0);
  const recorded = values.filter((v) => v.count !== null).length;
  const cols = { gridTemplateColumns: `repeat(${span}, minmax(0, 1fr))` };
  return (
    <div class="home-week-wrap">
      <div class="home-week-head">
        <span class="home-week-meta">
          近 {span} 天 · {total} 条 · {recorded} 天有记录
        </span>
        <span class="home-week-tabs">
          <button type="button" aria-pressed={span === 7} onClick={() => setSpan(7)}>
            7 天
          </button>
          <button type="button" aria-pressed={span === 14} onClick={() => setSpan(14)}>
            14 天
          </button>
        </span>
      </div>
      <div class="home-week" style={cols} role="img" aria-label={`近 ${span} 天记录条数`}>
        {values.map((v) => {
          const count = v.count ?? 0;
          const h = count ? Math.max(3, Math.round((count / max) * 58)) : 0;
          const cls = `w${count === max && max > 0 ? ' peak' : ''}${v.date === today ? ' today' : ''}`;
          return (
            <div
              class={cls}
              key={v.date}
              title={`${cnDate(v.date)} · ${v.count === null ? '无日志' : `${v.count} 条`}`}
            >
              <span class="n">{v.count ?? '–'}</span>
              <i style={{ height: `${h}px` }} />
            </div>
          );
        })}
      </div>
      <div class="home-week-days" style={cols}>
        {values.map((v) => (
          <span key={v.date} class={v.date === today ? 'today' : undefined}>
            {v.day}
          </span>
        ))}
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
  const notes = notesOf();
  const today = todayKey();
  const yesterday = addDays(today, -1);
  const dayCounts = new Map((idx?.days ?? []).map((d) => [d.date, d.count]));
  const todayCount = dayCounts.get(today) ?? 0;
  const yesterdayCount = dayCounts.get(yesterday) ?? 0;
  const tasks = idx?.tasks ?? [];
  const activeTasks = tasks.filter((t) => t.status === '进行中');
  const activeIssues = (idx?.issues ?? []).filter((i) => i.status === '进行中');
  const nearestTask = [...activeTasks]
    .filter((t) => t.due)
    .sort((a, b) => a.due.localeCompare(b.due))[0];
  const dailyNotes = notes
    .filter((n) => n.daily)
    .sort(
      (a, b) => noteDate(b.path).localeCompare(noteDate(a.path)) || b.path.localeCompare(a.path),
    );
  const heroNote = dailyNotes.find((n) => noteDate(n.path) === yesterday) ?? dailyNotes[0];
  const heroDate = heroNote ? noteDate(heroNote.path) : yesterday;
  const heroTitle = heroNote?.title.split('｜').pop()?.trim() ?? '';
  const recentNotes = notes
    .filter((n) => !n.daily)
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || ''))
    .slice(0, 3);
  const pinnedNotes = notes
    .filter((n) => n.pinned && !n.daily)
    .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
  const todayEvents = events.filter((e) => e.date === today);
  const [selected, setSelected] = useState(today);
  const selectedDow = new Date(`${selected}T00:00:00`).getDay();
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(selected, i - selectedDow));
  const selectedEvents = events.filter((e) => e.date === selected);
  const weekNo = Number(isoWeekKey(today).split('-W')[1]);
  const [, m, d] = today.split('-');

  usePageHead(() => null, []);

  return (
    <div class="home">
      <section class="home-mast">
        <div class="home-mast-l">
          <p class="home-kicker">
            {MONTHS_CN[Number(m) - 1]}月 · {weekdayOf(today)} · 第 {weekNo} 周
          </p>
          <h1 class="home-date" aria-label={`${cnDate(today)} ${weekdayOf(today)}`}>
            {Number(m)}
            <span class="home-dot">.</span>
            {pad(Number(d))}
          </h1>
          <p class="home-lede">
            今日 {todayCount} 条流水<i>·</i>
            {todayEvents.length ? `今日 ${todayEvents.length} 个日程` : '今日无日程'}
            <i>·</i>
            {activeTasks.length} 项任务进行中
          </p>
        </div>
        <WeekChart today={today} />
      </section>

      <section class="home-figures">
        <a class="home-fig" href={dayCounts.has(today) ? dayHref(today) : '#/review'}>
          <span class="l">今日流水</span>
          <span class="v">
            <b>{todayCount}</b>
            <span class="h">昨日 {yesterdayCount} 条</span>
          </span>
        </a>
        <a class="home-fig" href="#/tasks">
          <span class="l">进行中任务</span>
          <span class="v">
            <b>{activeTasks.length}</b>
            <span class="h">
              {nearestTask?.due ? `${cnDate(nearestTask.due)}到期` : '暂无到期日'}
            </span>
          </span>
        </a>
        <a class="home-fig" href="#/issues">
          <span class="l">待跟进问题</span>
          <span class="v">
            <b class="red">{activeIssues.length}</b>
            <span class="h">共 {idx?.issues.length ?? 0} 个问题</span>
          </span>
        </a>
        <a class="home-fig" href="#/documents">
          <span class="l">学习笔记</span>
          <span class="v">
            <b>{notes.length}</b>
            <span class="h">每日学习 {dailyNotes.length} 篇</span>
          </span>
        </a>
      </section>

      <div class="home-dash">
        {/* 邮件待办 */}
        <section class="home-card home-todo-card">
          <div class="home-card-head home-todo-head">
            <div class="home-todo-tabs">
              <h2 class="on">
                待办 <b>{todoUndone}</b>
              </h2>
              <a href="#/mail">
                邮件 <b>{mailTotal}</b>
              </a>
            </div>
            <span class="home-todo-sub">从邮件自动识别 · 按截止时间排序</span>
          </div>
          {todos.length ? (
            <div class="home-todo-list">
              {todos.map((todo) => (
                <a class="home-todo" href={`#/mail?uid=${todo.uid}`} key={todo.id}>
                  <span class={`home-todo-kind ${todo.kind}`}>
                    {todo.kind === 'deadline' ? '截止' : todo.kind === 'remind' ? '提醒' : '待办'}
                  </span>
                  <span class="home-todo-body">
                    <span class="home-c-title">{todo.title}</span>
                    <span class="home-c-meta">
                      邮件 {mailDay(todo.mailDate)}
                      {todo.due ? (
                        <>
                          <i>·</i>截止 {todo.due}
                        </>
                      ) : null}
                    </span>
                  </span>
                  {todo.due ? (
                    <span class={`home-todo-due${todo.due === today ? ' urgent' : ''}`}>
                      {dueHint(todo.due, today)}
                    </span>
                  ) : (
                    <span class="home-todo-arrow" aria-hidden="true">
                      →
                    </span>
                  )}
                </a>
              ))}
            </div>
          ) : (
            <p class="home-empty">邮件里暂时没有待办</p>
          )}
        </section>

        {/* 日程 */}
        <section class="home-card home-sched-card">
          <div class="home-card-head home-sched-head">
            <h2>日程/会议</h2>
            <div class="home-sched-nav">
              <button
                type="button"
                aria-label="上一周"
                onClick={() => setSelected(addDays(selected, -7))}
              >
                ‹
              </button>
              <span>
                {Number(selected.slice(0, 4))}年{Number(selected.slice(5, 7))}月
              </span>
              <button
                type="button"
                aria-label="下一周"
                onClick={() => setSelected(addDays(selected, 7))}
              >
                ›
              </button>
            </div>
          </div>
          <div class="home-cal">
            {['日', '一', '二', '三', '四', '五', '六'].map((w) => (
              <span class="home-cal-wd" key={w}>
                {w}
              </span>
            ))}
            {weekDays.map((d) => {
              const n = events.filter((e) => e.date === d).length;
              const cls = `home-cal-day${d === selected ? ' on' : ''}${d === today ? ' today' : ''}${n ? ' has' : ''}`;
              return (
                <button
                  type="button"
                  key={d}
                  class={cls}
                  title={`${cnDate(d)}${n ? ` · ${n} 个日程` : ''}`}
                  onClick={() => setSelected(d)}
                >
                  {Number(d.slice(8))}
                  {n ? <i aria-hidden="true" /> : null}
                </button>
              );
            })}
          </div>
          <div class="home-sched-list">
            {selectedEvents.length ? (
              selectedEvents.map((e) => (
                <a class="home-sched" href={`#/review/schedule/${e.date}`} key={e.id}>
                  <span class="home-sched-date">
                    <b>{e.start}</b>
                    <small>{e.end}</small>
                  </span>
                  <span class="home-sched-body">
                    <span class="home-c-title">{e.title}</span>
                    <span class="home-c-meta">
                      {[e.location.replace(/^萤石总部园区/, ''), e.organizer]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                </a>
              ))
            ) : (
              <div class="home-sched-empty">
                <b>暂无日程安排</b>
                <span>美好的一天，从日程开始~</span>
              </div>
            )}
          </div>
        </section>

        {/* 进行中任务 */}
        <section class="home-card home-task-card">
          <div class="home-card-head">
            <h2>进行中任务</h2>
            <a href="#/tasks">全部任务 →</a>
          </div>
          {activeTasks.length ? (
            activeTasks.slice(0, 3).map((task) => {
              const total = task.progress.total;
              const done = task.progress.done;
              const p = pct(done, total);
              return (
                <div class="home-task" key={task.path}>
                  <span class="home-dot-badge accent" aria-hidden="true" />
                  <div class="home-task-body">
                    <div class="home-task-top">
                      <a class="home-c-title" href={taskHref(task.path)}>
                        {task.project && !task.title.startsWith(task.project)
                          ? `${task.project} · ${task.title}`
                          : task.title}
                      </a>
                      {task.due ? (
                        <span class="home-t-due">
                          {task.due.slice(5)} · {dueHint(task.due, today)}
                        </span>
                      ) : null}
                    </div>
                    <p class="home-c-meta">
                      <span class="home-t-id">{task.id}</span>
                      {task.next[0] ? (
                        <>
                          <i>·</i>下一项 {task.next[0].text}
                        </>
                      ) : total ? (
                        <>
                          <i>·</i>
                          {done}/{total} 项
                        </>
                      ) : null}
                    </p>
                    {total ? (
                      <div class="home-prog">
                        <span class="track">
                          <i style={{ width: `${p}%` }} />
                        </span>
                        <span class="pct">{p}%</span>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })
          ) : (
            <p class="home-empty">没有进行中的任务</p>
          )}
        </section>

        {/* 常用资料 */}
        {pinnedNotes.length ? (
          <section class="home-card home-pinned-card">
            <div class="home-card-head">
              <h2>常用资料</h2>
              <a href="#/documents?area=%E8%B5%84%E6%96%99">全部资料 →</a>
            </div>
            <div class="home-pinned-list">
              {pinnedNotes.map((note) => (
                <a class="home-k-note home-pinned-note" href={docHref(note.path)} key={note.path}>
                  <span class="t">{note.title}</span>
                  <small>
                    {note.category}
                    {note.projects[0] ? ` · ${note.projects[0]}` : ''}
                  </small>
                </a>
              ))}
            </div>
          </section>
        ) : null}

        {/* 待跟进问题 */}
        <section class="home-card home-issue-card">
          <div class="home-card-head">
            <h2>待跟进问题</h2>
            <a href="#/issues">全部问题 →</a>
          </div>
          {activeIssues.length ? (
            activeIssues.slice(0, 4).map((issue) => (
              <a class="home-issue" href={docHref(issue.path)} key={issue.path}>
                <span class="home-dot-badge" aria-hidden="true" />
                <span class="home-issue-body">
                  <span class="home-c-title">{issue.title}</span>
                  <span class="home-c-meta">
                    {issue.status}
                    {issue.project ? (
                      <>
                        <i>·</i>
                        {issue.project}
                      </>
                    ) : null}
                  </span>
                </span>
                <span class="home-issue-date">{issue.date.slice(5)}</span>
              </a>
            ))
          ) : (
            <p class="home-empty">没有待跟进的问题</p>
          )}
        </section>

        <section class="home-card home-note">
          {heroNote ? (
            <>
              <span class="k">
                昨日开发学习 · {Number(heroDate.slice(5, 7))}.{heroDate.slice(8, 10)}
              </span>
              <h3>{heroTitle || heroNote.title}</h3>
              <p>{heroNote.excerpt}</p>
              <a class="home-more" href={heroNote ? docHref(heroNote.path) : '#/documents'}>
                {heroNote.questionCount ? `阅读 ${heroNote.questionCount} 个问题` : '打开每日学习'}{' '}
                →
              </a>
            </>
          ) : (
            <>
              <span class="k">开发学习</span>
              <h3>昨天还没有学习笔记</h3>
              <p>从当天遇到的问题开始，记下关键判断和下次怎么验证。</p>
              <a class="home-more" href="#/documents">
                打开每日学习 →
              </a>
            </>
          )}
        </section>

        {/* 最近笔记 */}
        <section class="home-card home-k-card">
          <div class="home-card-head">
            <h2>最近笔记</h2>
            <a href="#/documents">全部文档 →</a>
          </div>
          {recentNotes.length ? (
            recentNotes.map((note) => (
              <a class="home-k-note" href={docHref(note.path)} key={note.path}>
                <span class="t">{note.title}</span>
                <small>
                  {note.category} · {note.projects[0] ?? '未关联'} ·{' '}
                  {note.updated?.slice(5, 10) ?? ''}
                </small>
              </a>
            ))
          ) : (
            <p class="home-empty">还没有知识笔记</p>
          )}
        </section>
      </div>
    </div>
  );
}
