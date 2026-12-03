import { useEffect, useState } from 'preact/hooks';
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

type Cell = { date: string; count: number; today: boolean; pad: boolean };

/** 只排本月的格子，前后用空格补齐到整周 */
function calendarRows(month: string, counts: Map<string, number>): Cell[][] {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const daysInMonth = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7;
  const today = todayKey();
  const cells: Cell[] = [];
  const keyOf = (day: number) => `${y}-${pad(m)}-${pad(day)}`;
  for (let i = 0; i < lead; i++) cells.push({ date: '', count: 0, today: false, pad: true });
  for (let day = 1; day <= daysInMonth; day++) {
    const key = keyOf(day);
    cells.push({ date: key, count: counts.get(key) ?? 0, today: key === today, pad: false });
  }
  while (cells.length % 7) cells.push({ date: '', count: 0, today: false, pad: true });
  const rows: Cell[][] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
  return rows;
}

export function DaysPage() {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const firstMonth = days.value[0]?.date.slice(0, 7) ?? todayKey().slice(0, 7);
  const [month, setMonth] = useState(firstMonth);
  const counts = new Map(days.value.map((d) => [d.date, d.flat.length]));
  const rows = calendarRows(month, counts);
  // 等级按这个月实际出现的条数分布切档，不写死阈值
  const scale = intensityScale(
    rows
      .flat()
      .filter((c) => !c.pad)
      .map((c) => c.count),
  );
  const monthDays = days.value.filter((d) => d.date.startsWith(month));
  const reports = index.value?.reports ?? [];
  const monthReport = reports.find((r) => r.level === 'monthly' && r.period === month);

  usePageHead(
    () => (
      <>
        <h1>日志</h1>
        <p class="sub">
          {monthLabel(month)} · {monthDays.length} 天 ·{' '}
          {monthDays.reduce((n, d) => n + d.flat.length, 0)} 条
        </p>
      </>
    ),
    [month, monthDays.length],
  );

  const byDomain = new Map((index.value?.days ?? []).map((d) => [d.date, d.domains]));
  // 周报按 ISO 周挂到对应行；不能按月份前缀过滤，跨月那一周的周报会丢
  const reportsByWeek = new Map(
    reports.filter((r) => r.level === 'weekly').map((r) => [r.period, r]),
  );

  return (
    <div>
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
        <span class="days-note">点一天看当天的整理和流水，底色深浅表示条数（按本月分布分级）</span>
      </div>

      <section class="cal-month">
        <div class="cal-head">
          <span>
            {monthDays.length} 天 · {monthDays.reduce((n, d) => n + d.flat.length, 0)} 条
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
        {rows.map((row, i) => {
          const rowStart = row.find((c) => c.date)?.date ?? monthDays[0]?.date ?? `${month}-01`;
          const weekKey = isoWeekKey(rowStart);
          const week = reportsByWeek.get(weekKey);
          return (
            <div class="cal-week-row" key={weekKey}>
              <div class="cal-days">
                {row.map((cell, j) => {
                  if (cell.pad)
                    return <span key={`pad-${i}-${j}`} class="cal-cell pad" aria-hidden="true" />;
                  const domains: Record<string, number> = byDomain.get(cell.date) ?? {};
                  const tone = scale.tone(cell.count);
                  const future = cell.date > todayKey();
                  const cls = `cal-cell${cell.count ? ` has lv-${tone}` : ' none'}${cell.today ? ' is-today' : ''}${future ? ' future' : ''}`;
                  if (!cell.count) {
                    return (
                      <span
                        key={cell.date}
                        class={cls}
                        title={`${cell.date} 还没有记录`}
                        aria-hidden={future || undefined}
                      >
                        <span class="cal-d">{Number(cell.date.slice(8))}</span>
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
                      <span class="cal-d">{Number(cell.date.slice(8))}</span>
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
    </div>
  );
}
