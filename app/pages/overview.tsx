import { useEffect, useState } from 'preact/hooks';
import type { Summary } from '../api.ts';
import { canFilter, usePageHead } from '../layout.tsx';
import { dayHref, docHref, knowledgeHref, learningHref, taskHref, workHref } from '../router.ts';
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

function Trend({ today }: { today: string }) {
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
  const first = values[0];
  const last = values[values.length - 1];
  const monthSpan =
    first.date.slice(0, 7) === last.date.slice(0, 7)
      ? `${cnDate(first.date)} 日至 ${Number(last.date.slice(8))} 日`
      : `${cnDate(first.date)} 至 ${cnDate(last.date)}`;
  return (
    <>
      <div class="ws-box ws-chart">
        <div class="ws-line">
          <h2>记录趋势</h2>
          <div class="ws-chart-tabs">
            <button type="button" aria-pressed={span === 7} onClick={() => setSpan(7)}>
              近 7 天
            </button>
            <button type="button" aria-pressed={span === 14} onClick={() => setSpan(14)}>
              近 14 天
            </button>
          </div>
        </div>
        <div class="ws-meta">
          {monthSpan} · {total} 条流水 · {recorded} 天有记录
        </div>
        <div class="ws-bars">
          {values.map((v) => (
            <div
              class="ws-day"
              key={v.date}
              title={`${cnDate(v.date)} · ${v.count === null ? '无日志' : `${v.count} 条`}`}
            >
              {v.count ?? '–'}
              <i
                style={{
                  height: `${v.count ? Math.max(2, Math.round((v.count / max) * 100)) : 0}px`,
                }}
              />
              <small>{v.day}</small>
            </div>
          ))}
        </div>
      </div>
    </>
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
  const workRows = [
    ...activeTasks.map((t) => ({
      key: t.path,
      title: t.project ? `${t.project} · ${t.title}` : t.title,
      desc: `任务　·　${t.due ? `${cnDate(t.due)}到期` : t.status}`,
      href: taskHref(t.path),
    })),
    ...activeIssues.map((i) => ({
      key: i.path,
      title: i.title,
      desc: `问题　·　${i.status}${i.project ? `　·　${i.project}` : ''}`,
      href: docHref(i.path),
    })),
  ];
  const upcoming = stats.items.filter((item) => !item.done);

  usePageHead(
    () => (
      <h1>
        {cnDate(today)}　{weekdayOf(today)}
      </h1>
    ),
    [today],
  );

  return (
    <div class="ws-home">
      <div class="ws-stats">
        <a href={dayCounts.has(today) ? dayHref(today) : '#/days'}>
          <span>今日流水</span>
          <b>{todayCount}</b>
          <small>昨日 {yesterdayCount} 条</small>
        </a>
        <a href={nearestTask?.project ? workHref(nearestTask.project) : '#/work'}>
          <span>进行中任务</span>
          <b>{activeTasks.length}</b>
          <small>{nearestTask?.due ? `${cnDate(nearestTask.due)}到期` : '暂无到期日'}</small>
        </a>
        <a href={workHref()}>
          <span>待跟进问题</span>
          <b class="red">{activeIssues.length}</b>
          <small>共 {idx?.issues.length ?? 0} 个问题</small>
        </a>
        <a href={learningHref('weekly')}>
          <span>本周学习</span>
          <b>
            {stats.done} / {stats.total}
          </b>
          <small>{hoursLabel(stats.hours) || '还没有本周计划'}</small>
        </a>
      </div>

      <div class="ws-cols">
        <div class="ws-stack ws-main">
          <div class="ws-box">
            <h2>工作跟进</h2>
            {workRows.length ? (
              workRows.slice(0, 4).map((row) => (
                <a class="ws-row" href={row.href} key={row.key}>
                  {row.title}
                  <small>{row.desc}</small>
                </a>
              ))
            ) : (
              <p class="ws-empty">没有进行中的任务或问题</p>
            )}
          </div>
          <Trend today={today} />
          <div class="ws-box">
            <h2>最近动态</h2>
            {recentNotes.map((note) => (
              <a class="ws-row" href={knowledgeHref(note.path)} key={note.path}>
                {note.title}
                <small>
                  {note.category}　·　{note.projects[0] ?? '未关联'}　·　
                  {note.updated?.slice(5, 10) ?? ''}
                </small>
              </a>
            ))}
            <button type="button" class="ws-action" onClick={() => (location.hash = '#/review')}>
              按日回顾 ↗
            </button>
          </div>
        </div>
        <div class="ws-stack ws-side">
          <div class="ws-box">
            <h2>本周学习</h2>
            {weekly?.progress ? (
              <span
                class="meter ws-progress"
                role="img"
                aria-label={`本周学习进度 ${stats.done}/${stats.total}`}
              >
                <i style={{ width: `${pct(stats.done, stats.total)}%` }} />
              </span>
            ) : null}
            {upcoming.length ? (
              upcoming.slice(0, 4).map((item) => (
                <a class="ws-row" href={learningHref('weekly')} key={item.text}>
                  {item.text}
                  <small>{item.duration ? `约 ${item.duration}` : '本周计划'}</small>
                </a>
              ))
            ) : stats.items.length ? (
              <p class="ws-empty">本周计划项都已完成</p>
            ) : (
              <p class="ws-empty">本周还没有学习计划</p>
            )}
            <button
              type="button"
              class="ws-action"
              onClick={() => (location.hash = learningHref('weekly'))}
            >
              打开周计划 ↗
            </button>
          </div>
          {heroNote ? (
            <div class="ws-hero">
              <small>
                昨日开发学习　/　{Number(heroDate.slice(5, 7))}.{heroDate.slice(8, 10)}
              </small>
              <h2>{heroTitle || heroNote.title}</h2>
              <p>{heroNote.excerpt}</p>
              <button
                type="button"
                class="ws-action"
                onClick={() => (location.hash = learningHref('daily'))}
              >
                {heroNote.questionCount ? `阅读 ${heroNote.questionCount} 个问题` : '打开每日学习'}{' '}
                ↗
              </button>
            </div>
          ) : (
            <div class="ws-hero">
              <small>开发学习</small>
              <h2>昨天还没有学习笔记</h2>
              <p>从当天遇到的问题开始，记下关键判断和下次怎么验证。</p>
              <button
                type="button"
                class="ws-action"
                onClick={() => (location.hash = learningHref('daily'))}
              >
                打开每日学习 ↗
              </button>
            </div>
          )}
          <div class="ws-box ws-quick">
            <h2>快速进入</h2>
            <a href="#/days">日志日历</a>
            <a href="#/tasks">工作任务</a>
            <a href="#/knowledge">知识库</a>
          </div>
        </div>
      </div>
    </div>
  );
}
