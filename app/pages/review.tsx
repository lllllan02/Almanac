import { useEffect, useState } from 'preact/hooks';
import { api, type ScheduleEvent } from '../api.ts';
import { intensityRangeLabel, intensityScale } from '../intensity.ts';
import { canFilter, usePageHead } from '../layout.tsx';
import { dayHref, docHref } from '../router.ts';
import { days, index } from '../store.ts';
import { isoWeekKey, todayKey } from '../utils.tsx';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${y}年${m}月`;
}

type Cell = { date: string; count: number; today: boolean; other: boolean };

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * 排本月的格子，前后补上邻月的真实日期凑满整周：格子不断档，周次也对得上。
 * 邻月格子标 other，只用浅样式，不算进本月统计和分级。
 */
function calendarRows(month: string, counts: Map<string, number>): Cell[][] {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const daysInMonth = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7;
  const today = todayKey();
  const cells: Cell[] = [];
  const other = (d: Date): Cell => ({
    date: dateKey(d),
    count: counts.get(dateKey(d)) ?? 0,
    today: false,
    other: true,
  });
  for (let i = lead; i > 0; i--) cells.push(other(new Date(y, m - 1, 1 - i)));
  for (let day = 1; day <= daysInMonth; day++) {
    const key = `${y}-${pad(m)}-${pad(day)}`;
    cells.push({ date: key, count: counts.get(key) ?? 0, today: key === today, other: false });
  }
  for (let day = daysInMonth + 1; cells.length % 7; day++) {
    cells.push(other(new Date(y, m - 1, day)));
  }
  const rows: Cell[][] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
  return rows;
}

export function ReviewPage({ date }: { date?: string } = {}) {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const [mode, setMode] = useState<'days' | 'schedule'>(date ? 'schedule' : 'days');
  useEffect(() => {
    if (date) setMode('schedule');
  }, [date]);
  const [events, setEvents] = useState<ScheduleEvent[]>([]);
  const [scheduleError, setScheduleError] = useState('');
  useEffect(() => {
    let alive = true;
    void api
      .schedule()
      .then((r) => {
        if (alive) {
          setEvents(r.events);
          setScheduleError('');
        }
      })
      .catch((err) => {
        if (alive) setScheduleError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, []);
  const firstMonth = days.value[0]?.date.slice(0, 7) ?? todayKey().slice(0, 7);
  const [month, setMonth] = useState(
    date ? date.slice(0, 7) : mode === 'schedule' ? todayKey().slice(0, 7) : firstMonth,
  );
  const switchMode = (next: 'days' | 'schedule') => {
    setMode(next);
    if (next === 'schedule') setMonth(todayKey().slice(0, 7));
  };
  const eventsByDate = new Map<string, ScheduleEvent[]>();
  for (const e of events) {
    const list = eventsByDate.get(e.date) ?? [];
    list.push(e);
    eventsByDate.set(e.date, list);
  }
  const counts = new Map(
    mode === 'schedule'
      ? [...eventsByDate].map(([date, list]) => [date, list.length])
      : days.value.map((d) => [d.date, d.entries.length]),
  );
  const rows = calendarRows(month, counts);
  // 等级按这个月实际出现的条数分布切档，不写死阈值
  const scale = intensityScale(
    rows
      .flat()
      .filter((c) => !c.other)
      .map((c) => c.count),
  );
  const monthDays = days.value.filter((d) => d.date.startsWith(month));
  const monthEvents = events.filter((e) => e.date.startsWith(month));
  const visibleEvents = date ? events.filter((e) => e.date === date) : monthEvents;
  const visibleDates = [...new Set(visibleEvents.map((e) => e.date))];
  const reports = index.value?.reports ?? [];
  const monthReport = reports.find((r) => r.level === 'monthly' && r.period === month);

  usePageHead(
    () => (
      <>
        <h1>回顾</h1>
        <p class="sub">
          {monthLabel(month)} ·{' '}
          {mode === 'schedule' ? (
            <>{monthEvents.length} 个日程</>
          ) : (
            <>
              {monthDays.length} 天 · {monthDays.reduce((n, d) => n + d.entries.length, 0)} 条
            </>
          )}
        </p>
      </>
    ),
    [month, monthDays.length, mode, monthEvents.length],
  );

  const byDomain = new Map((index.value?.days ?? []).map((d) => [d.date, d.domains]));
  // 周报按 ISO 周挂到对应行；不能按月份前缀过滤，跨月那一周的周报会丢
  const reportsByWeek = new Map(
    reports.filter((r) => r.level === 'weekly').map((r) => [r.period, r]),
  );

  return (
    <div>
      <div class="tabs review-tabs">
        <button
          type="button"
          class={mode === 'days' ? 'on' : ''}
          onClick={() => switchMode('days')}
        >
          日志
        </button>
        <button
          type="button"
          class={mode === 'schedule' ? 'on' : ''}
          onClick={() => switchMode('schedule')}
        >
          日程 <b>{events.length}</b>
        </button>
      </div>
      <div class="days-bar">
        <div class="month-nav">
          <button type="button" aria-label="上个月" onClick={() => setMonth(shiftMonth(month, -1))}>
            ‹
          </button>
          <b>{monthLabel(month)}</b>
          <button type="button" aria-label="下个月" onClick={() => setMonth(shiftMonth(month, 1))}>
            ›
          </button>
        </div>
        {mode === 'days' ? (
          <div class="cal-legend" title="颜色按本月条数分布自动分级">
            <span>少</span>
            <i class="cal-sw lv-0" title="没有记录" />
            {scale.steps.map((step) => (
              <i
                key={step.level}
                class={`cal-sw lv-${step.tone}`}
                title={intensityRangeLabel(step)}
              />
            ))}
            <span>多</span>
          </div>
        ) : (
          <div class="cal-legend">
            <span class="cal-sw sched" /> 有日程
          </div>
        )}
        <span class="days-note">
          {mode === 'days'
            ? '点一天进当天看整理和流水，底色深浅表示条数（按本月分布分级），浅色格是邻月日期'
            : '从邮件里识别并合并的有效会议日程（已改期按最新时间、已取消的不显示），点格子看当天日程'}
        </span>
      </div>

      <section class="cal-month">
        <div class="cal-head">
          <span>
            {mode === 'schedule'
              ? `${monthEvents.length} 个日程`
              : `${monthDays.length} 天 · ${monthDays.reduce((n, d) => n + d.entries.length, 0)} 条`}
          </span>
          {monthReport ? (
            <a class="cal-sum" href={docHref(monthReport.path)} title={monthReport.title}>
              月报
            </a>
          ) : (
            <span class="cal-sum none">月报未生成</span>
          )}
        </div>
        <div class="cal-week-head">
          <div class="cal-days">
            {['一', '二', '三', '四', '五', '六', '日'].map((d) => (
              <span class="cal-wd" key={d}>
                {d}
              </span>
            ))}
          </div>
          <span class="cal-wsum-label">周报</span>
        </div>
        {rows.map((row) => {
          const rowStart = row.find((c) => c.date)?.date ?? `${month}-01`;
          const weekKey = isoWeekKey(rowStart);
          const week = reportsByWeek.get(weekKey);
          return (
            <div class="cal-week-row" key={weekKey}>
              <div class="cal-days">
                {row.map((cell) => {
                  const day = Number(cell.date.slice(8));
                  const future = cell.date > todayKey();
                  const dayEvents = eventsByDate.get(cell.date) ?? [];
                  if (mode === 'schedule') {
                    const cls = `cal-cell sched${dayEvents.length ? ' has' : ''}${cell.other ? ' other' : ''}${cell.date === todayKey() ? ' is-today' : ''}${future ? ' future' : ''}`;
                    const title = dayEvents.length
                      ? `${cell.date} · ${dayEvents.map((e) => `${e.start} ${e.title}`).join('；')}`
                      : `${cell.date} · 没有日程`;
                    return dayEvents.length ? (
                      <a
                        key={cell.date}
                        class={cls}
                        href={`#/review/schedule/${cell.date}`}
                        title={title}
                      >
                        <span class="cal-d">{day}</span>
                        <span class="cal-evt">{dayEvents[0].title}</span>
                        {dayEvents.length > 1 ? (
                          <span class="cal-c">{dayEvents.length}</span>
                        ) : null}
                      </a>
                    ) : (
                      <span
                        key={cell.date}
                        class={cls}
                        title={title}
                        aria-hidden={future || cell.other || undefined}
                      >
                        <span class="cal-d">{day}</span>
                      </span>
                    );
                  }
                  if (cell.other) {
                    // 邻月日期只做视觉补齐，样式放浅，也不标今天
                    const cls = `cal-cell other${cell.count ? ' has' : ''}${future ? ' future' : ''}`;
                    const title = `${cell.date} · ${cell.count ? `${cell.count} 条` : '没有记录'}`;
                    return cell.count ? (
                      <a key={cell.date} class={cls} href={dayHref(cell.date)} title={title}>
                        <span class="cal-d">{day}</span>
                        <span class="cal-c">{cell.count}</span>
                      </a>
                    ) : (
                      <span
                        key={cell.date}
                        class={cls}
                        title={title}
                        aria-hidden={future || undefined}
                      >
                        <span class="cal-d">{day}</span>
                      </span>
                    );
                  }
                  const domains: Record<string, number> = byDomain.get(cell.date) ?? {};
                  const tone = scale.tone(cell.count);
                  const cls = `cal-cell${cell.count ? ` has lv-${tone}` : ' none'}${cell.today ? ' is-today' : ''}${future ? ' future' : ''}`;
                  if (!cell.count) {
                    return (
                      <span
                        key={cell.date}
                        class={cls}
                        title={`${cell.date} 还没有记录`}
                        aria-hidden={future || undefined}
                      >
                        <span class="cal-d">{day}</span>
                      </span>
                    );
                  }
                  return (
                    <a
                      key={cell.date}
                      class={cls}
                      href={dayHref(cell.date)}
                      title={`${cell.date} · ${cell.count} 条`}
                    >
                      <span class="cal-d">{day}</span>
                      <span class="cal-c">{cell.count}</span>
                      <span class="cal-bar" aria-hidden="true">
                        {Object.entries(domains).map(([key, n]) => (
                          <i key={key} class={`dom-${key}`} style={{ flex: n }} />
                        ))}
                      </span>
                    </a>
                  );
                })}
              </div>
              {week ? (
                <a class="cal-wsum has" href={docHref(week.path)} title={week.title}>
                  <b>{weekKey.slice(5)}</b>
                  <span>周报</span>
                </a>
              ) : (
                <span class="cal-wsum" title={`${weekKey} 还没有周报`}>
                  <b>{weekKey.slice(5)}</b>
                </span>
              )}
            </div>
          );
        })}
      </section>

      {mode === 'schedule' ? (
        <section class="sched-list">
          {date ? (
            <div class="sched-back">
              <a href="#/review">← 返回本月日程</a>
            </div>
          ) : null}
          {scheduleError ? (
            <div class="empty">读取日程失败：{scheduleError}</div>
          ) : visibleEvents.length === 0 ? (
            <div class="empty">{monthLabel(month)} 没有从邮件识别到的日程</div>
          ) : (
            visibleDates.map((d) => (
              <div class="sched-day" key={d}>
                <h3>
                  {d} · 周
                  {
                    '一二三四五六日'[
                      new Date(`${d}T00:00:00`).getDay() === 0
                        ? 6
                        : new Date(`${d}T00:00:00`).getDay() - 1
                    ]
                  }
                </h3>
                {(eventsByDate.get(d) ?? []).map((e) => (
                  <article class="sched-item" key={e.id}>
                    <div class="sched-time">
                      {e.start}–{e.end}
                    </div>
                    <div class="sched-main">
                      <b>{e.title}</b>
                      {e.uids.length ? (
                        <a class="sched-src" href={`#/mail?uid=${e.uids[0]}`} title="查看原邮件">
                          原邮件
                        </a>
                      ) : null}
                      <span class="sched-meta">
                        {[e.location, e.organizer ? `主持 ${e.organizer}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      {e.minutes ? <p class="sched-minutes">纪要：{e.minutes}</p> : null}
                    </div>
                  </article>
                ))}
              </div>
            ))
          )}
        </section>
      ) : null}
    </div>
  );
}
