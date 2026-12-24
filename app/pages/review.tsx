import { useEffect, useState } from 'preact/hooks';
import { intensityRangeLabel, intensityScale } from '../intensity.ts';
import { canFilter, usePageHead } from '../layout.tsx';
import { dayHref, docHref } from '../router.ts';
import { days, index } from '../store.ts';
import { domainLabel, inlineHtml, isoWeekKey, stripTags, todayKey } from '../utils.tsx';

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

export function ReviewPage() {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const firstMonth = days.value[0]?.date.slice(0, 7) ?? todayKey().slice(0, 7);
  const [month, setMonth] = useState(firstMonth);
  const [picked, setPicked] = useState('');
  const counts = new Map(days.value.map((d) => [d.date, d.flat.length]));
  const rows = calendarRows(month, counts);
  // 等级按这个月实际出现的条数分布切档，不写死阈值
  const scale = intensityScale(
    rows
      .flat()
      .filter((c) => !c.other)
      .map((c) => c.count),
  );
  const monthDays = days.value.filter((d) => d.date.startsWith(month));
  const reports = index.value?.reports ?? [];
  const monthReport = reports.find((r) => r.level === 'monthly' && r.period === month);

  usePageHead(
    () => (
      <>
        <h1>回顾</h1>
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
  const today = todayKey();
  const fallbackDate = monthDays.some((d) => d.date === today) ? today : (monthDays[0]?.date ?? '');
  const previewDate =
    picked.startsWith(month) && days.value.some((d) => d.date === picked) ? picked : fallbackDate;
  const previewDay = days.value.find((d) => d.date === previewDate);
  const previewDomainRows: [string, number][] = Object.entries(
    byDomain.get(previewDate) ?? {},
  ).sort((a, b) => b[1] - a[1]);
  const previewDomainTotal = previewDomainRows.reduce((n, [, v]) => n + v, 0);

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
        <span class="days-note">
          点一天看当天的整理和流水，底色深浅表示条数（按本月分布分级），浅色格是邻月日期
        </span>
      </div>

      <div class="cal-layout">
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
                    if (cell.other) {
                      // 邻月日期只做视觉补齐，样式放浅，也不标今天
                      const cls = `cal-cell other${cell.count ? ' has' : ''}${future ? ' future' : ''}`;
                      const title = `${cell.date} · ${cell.count ? `${cell.count} 条` : '没有记录'}`;
                      return cell.count ? (
                        <a
                          key={cell.date}
                          class={cls}
                          href={dayHref(cell.date)}
                          title={title}
                          onMouseEnter={() => setPicked(cell.date)}
                        >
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
                        onMouseEnter={() => setPicked(cell.date)}
                        onFocus={() => setPicked(cell.date)}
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

        <aside class="day-preview" aria-label="当天预览">
          <div class="peek-head">
            <h2>
              {previewDay
                ? `${Number(previewDate.slice(5, 7))} 月 ${Number(previewDate.slice(8, 10))} 日`
                : '选择一天'}
            </h2>
            <span>
              {previewDay?.weekday ?? ''}
              {previewDay ? ` · ${previewDay.flat.length} 条` : ''}
            </span>
          </div>
          {previewDay ? (
            <>
              {previewDay.flat.length ? (
                previewDay.flat.slice(0, 4).map((entry) => (
                  <a class="peek-entry" href={dayHref(previewDay.date)} key={entry.line}>
                    {entry.time ? <span class="time">{entry.time}</span> : null}
                    <span
                      dangerouslySetInnerHTML={{ __html: inlineHtml(stripTags(entry.title)) }}
                    />
                    {entry.tags.length ? (
                      <p>{entry.tags.map((tag) => `#${tag}`).join(' ')}</p>
                    ) : null}
                  </a>
                ))
              ) : (
                <p class="peek-empty">当天还没有记录</p>
              )}
              <div class="peek-stat">
                <div>
                  <span>记录</span>
                  <b>{previewDay.flat.length}</b>
                </div>
                <div>
                  <span>归属</span>
                  <b>{previewDomainRows.length}</b>
                </div>
              </div>
              {previewDomainTotal ? (
                <div class="side-legend">
                  {previewDomainRows.map(([key, n]) => (
                    <span key={key}>
                      <i class={`sw dom-${key}`} />
                      {domainLabel(key)}
                      <b>{n}</b>
                    </span>
                  ))}
                </div>
              ) : null}
              <div class="peek-links">
                <a class="ws-action" href={dayHref(previewDay.date)}>
                  查看当天 →
                </a>
                {monthReport ? (
                  <a class="ws-action" href={docHref(monthReport.path)}>
                    本月总结 {monthReport.period}
                  </a>
                ) : null}
              </div>
            </>
          ) : (
            <p class="peek-empty">本月还没有记录</p>
          )}
        </aside>
      </div>
    </div>
  );
}
