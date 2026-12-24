import { useEffect, useState } from 'preact/hooks';
import type { Summary } from '../api.ts';
import { canFilter, usePageHead } from '../layout.tsx';
import { dayHref, docHref, knowledgeHref, learningHref, taskHref, workHref } from '../router.ts';
import { days, index } from '../store.ts';
import { domainLabel, inlineHtml, isoWeekKey, pct, tagLabel, todayKey } from '../utils.tsx';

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

function durationHours(texts: string[]): number {
  let minutes = 0;
  for (const text of texts) {
    const m = text.match(/(\d+(?:\.\d+)?)\s*(h|小时|min|分钟)/i);
    if (!m) continue;
    const n = Number(m[1]);
    minutes += /h|小时/i.test(m[2]) ? n * 60 : n;
  }
  return minutes / 60;
}

function hoursLabel(hours: number): string {
  return hours ? `计划 ${Number(hours.toFixed(1))} 小时` : '';
}

function currentWeekly() {
  const weekly = index.value?.learning.weekly ?? [];
  const key = isoWeekKey(todayKey());
  return (
    [...weekly].sort((a, b) => b.path.localeCompare(a.path)).find((w) => w.path.includes(key)) ??
    [...weekly].sort((a, b) => b.path.localeCompare(a.path))[0]
  );
}

/** 本周计划的顶层有效项：跳过项不算，嵌套资料已在服务端排除 */
export function weeklyStats(weekly: ReturnType<typeof currentWeekly>) {
  const items = (weekly?.items ?? []).filter((item) => !item.skipped);
  return {
    done: items.filter((item) => item.done).length,
    total: items.length,
    hours: durationHours(items.map((item) => item.duration)),
    items,
  };
}

/** 报头右侧：近 7 / 14 天记录条数，2px 细柱，只标最高几天和今天 */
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
          const h = count ? Math.max(2, Math.round((count / max) * 58)) : 0;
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
  const idx = index.value;
  const notes = notesOf();
  const today = todayKey();
  const yesterday = addDays(today, -1);
  const dayCounts = new Map((idx?.days ?? []).map((d) => [d.date, d.count]));
  const todayCount = dayCounts.get(today) ?? 0;
  const yesterdayCount = dayCounts.get(yesterday) ?? 0;
  const todayDay = days.value.find((d) => d.date === today);
  const todayEntries = todayDay?.entries.slice(0, 4) ?? [];
  const tasks = idx?.tasks ?? [];
  const activeTasks = tasks.filter((t) => t.status === '进行中');
  const activeIssues = (idx?.issues ?? []).filter((i) => i.status === '进行中');
  const nearestTask = [...activeTasks]
    .filter((t) => t.due)
    .sort((a, b) => a.due.localeCompare(b.due))[0];
  const weekly = currentWeekly();
  const stats = weeklyStats(weekly);
  const dailyNotes = notes.filter((n) => n.daily).sort((a, b) => b.path.localeCompare(a.path));
  const heroNote = dailyNotes.find((n) => noteDate(n.path) === yesterday) ?? dailyNotes[0];
  const heroDate = heroNote ? noteDate(heroNote.path) : yesterday;
  const heroTitle = heroNote?.title.split('｜').pop()?.trim() ?? '';
  const recentNotes = notes
    .filter((n) => !n.daily)
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || ''))
    .slice(0, 2);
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
            {activeTasks.length} 项任务进行中<i>·</i>
            {activeIssues.length} 个问题待跟进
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
        <a class="home-fig" href={nearestTask?.project ? workHref(nearestTask.project) : '#/work'}>
          <span class="l">进行中任务</span>
          <span class="v">
            <b>{activeTasks.length}</b>
            <span class="h">
              {nearestTask?.due ? `${cnDate(nearestTask.due)}到期` : '暂无到期日'}
            </span>
          </span>
        </a>
        <a class="home-fig" href={workHref()}>
          <span class="l">待跟进问题</span>
          <span class="v">
            <b class="red">{activeIssues.length}</b>
            <span class="h">共 {idx?.issues.length ?? 0} 个问题</span>
          </span>
        </a>
        <a class="home-fig" href={learningHref('weekly')}>
          <span class="l">本周学习</span>
          <span class="v">
            <b>
              {stats.done}
              <small> / {stats.total}</small>
            </b>
            <span class="h">{hoursLabel(stats.hours) || '还没有本周计划'}</span>
          </span>
        </a>
      </section>

      <div class="home-spread">
        <div class="home-spine">
          {activeTasks.length ? (
            <section class="home-chap">
              <div class="home-chap-lab">
                <span class="lab">进行中</span>
              </div>
              {activeTasks.slice(0, 3).map((task) => {
                const total = task.progress.total;
                const done = task.progress.done;
                const p = pct(done, total);
                return (
                  <div class="home-item now" key={task.path}>
                    <div class="g">任务</div>
                    <div class="c">
                      <div class="home-t-row">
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
              })}
            </section>
          ) : null}

          <section class="home-chap">
            <div class="home-chap-lab">
              <span class="lab">今日流水</span>
            </div>
            {todayEntries.length ? (
              todayEntries.map((entry) => (
                <div class="home-item done" key={entry.line}>
                  <div class="g">{entry.time || '—'}</div>
                  <div class="c">
                    <a
                      class="log-title"
                      href={dayHref(today)}
                      dangerouslySetInnerHTML={{ __html: inlineHtml(entry.title) }}
                    />
                    <p class="home-c-meta">
                      {domainLabel(entry.domain)}
                      {entry.types.length ? (
                        <>
                          <i>·</i>
                          {entry.types.map(tagLabel).join(' · ')}
                        </>
                      ) : null}
                    </p>
                  </div>
                </div>
              ))
            ) : (
              <div class="home-item empty">
                <div class="g" />
                <div class="c">
                  <p class="home-empty">今天还没有记录</p>
                </div>
              </div>
            )}
            {todayDay ? (
              <a class="home-more" href={dayHref(today)}>
                查看今天 →
              </a>
            ) : null}
          </section>

          {activeIssues.length ? (
            <section class="home-chap">
              <div class="home-chap-lab">
                <span class="lab">待跟进</span>
              </div>
              {activeIssues.slice(0, 4).map((issue) => (
                <div class="home-item issue" key={issue.path}>
                  <div class="g" />
                  <div class="c">
                    <div class="home-i-row">
                      <a class="home-c-title" href={docHref(issue.path)}>
                        {issue.title}
                      </a>
                      <span class="home-i-date">{issue.date.slice(5)}</span>
                    </div>
                    <p class="home-c-meta">
                      问题<i>·</i>
                      {issue.status}
                      {issue.project ? (
                        <>
                          <i>·</i>
                          {issue.project}
                        </>
                      ) : null}
                    </p>
                  </div>
                </div>
              ))}
            </section>
          ) : null}
        </div>

        <aside class="home-rail">
          <section>
            <div class="home-rail-head">
              <h2>本周学习</h2>
              <span class="num">
                {stats.done} / {stats.total}
              </span>
            </div>
            {stats.items.length ? (
              stats.items.slice(0, 4).map((item) => (
                <a
                  class={`home-plan${item.done ? ' done' : ''}`}
                  href={learningHref('weekly')}
                  key={item.text}
                >
                  <span class="ring" />
                  <span class="p-title">{item.text}</span>
                  <span class="p-time">{item.duration || '—'}</span>
                </a>
              ))
            ) : (
              <p class="home-empty">本周还没有学习计划</p>
            )}
            <a class="home-more" href={learningHref('weekly')}>
              打开周计划 →
            </a>
          </section>

          {heroNote ? (
            <section class="home-note">
              <span class="k">
                昨日开发学习 · {Number(heroDate.slice(5, 7))}.{heroDate.slice(8, 10)}
              </span>
              <h3>{heroTitle || heroNote.title}</h3>
              <p>{heroNote.excerpt}</p>
              <a class="home-more" href={learningHref('daily')}>
                {heroNote.questionCount ? `阅读 ${heroNote.questionCount} 个问题` : '打开每日学习'}{' '}
                →
              </a>
            </section>
          ) : (
            <section class="home-note">
              <span class="k">开发学习</span>
              <h3>昨天还没有学习笔记</h3>
              <p>从当天遇到的问题开始，记下关键判断和下次怎么验证。</p>
              <a class="home-more" href={learningHref('daily')}>
                打开每日学习 →
              </a>
            </section>
          )}

          {recentNotes.length ? (
            <section>
              <h2 class="home-sec-title">最近笔记</h2>
              {recentNotes.map((note) => (
                <a class="home-k-note" href={knowledgeHref(note.path)} key={note.path}>
                  <span class="t">{note.title}</span>
                  <small>
                    {note.category} · {note.projects[0] ?? '未关联'} ·{' '}
                    {note.updated?.slice(5, 10) ?? ''}
                  </small>
                </a>
              ))}
            </section>
          ) : null}

          <div class="home-quick">
            <a href="#/days">日志日历</a>
            <a href="#/tasks">工作任务</a>
            <a href="#/knowledge">知识库</a>
          </div>
        </aside>
      </div>
    </div>
  );
}
