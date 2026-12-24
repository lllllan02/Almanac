import { useEffect } from 'preact/hooks';
import { canFilter, usePageHead } from '../layout.tsx';
import { dayHref, docHref, learningHref } from '../router.ts';
import { days, index } from '../store.ts';
import { inlineHtml, stripTags } from '../utils.tsx';

function cnDate(key: string): string {
  const [, m, d] = key.split('-');
  return `${Number(m)} 月 ${Number(d)} 日`;
}

function periodLabel(period: string, fallback: string): string {
  const m = period.match(/(\d{4})-W(\d{2})/);
  if (m) return `第 ${Number(m[2])} 周`;
  const month = period.match(/^(\d{4})-(\d{2})$/);
  if (month) return `${Number(month[2])} 月`;
  return fallback;
}

export function ReviewPage() {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  usePageHead(() => <h1>回顾</h1>, []);
  const idx = index.value;
  const latestDay = days.value[0];
  const dailyNotes = (idx?.learning.notes ?? [])
    .filter((n) => n.daily)
    .sort((a, b) => b.path.localeCompare(a.path));
  const latestDaily = dailyNotes[0];
  const reports = [...(idx?.reports ?? [])].sort((a, b) => b.period.localeCompare(a.period));
  const weeklyReport = reports.find((r) => r.level === 'weekly');
  const monthlyReport = reports.find((r) => r.level === 'monthly');
  const recentDays = days.value.slice(0, 5);
  const latestMonth = days.value[0]?.date.slice(0, 7) ?? '';
  const monthDays = days.value.filter((d) => d.date.startsWith(latestMonth));
  const monthCount = monthDays.reduce((sum, d) => sum + d.flat.length, 0);
  const latestWeekly = [...(idx?.learning.weekly ?? [])].sort((a, b) =>
    b.path.localeCompare(a.path),
  )[0];
  const weeklyItems = (latestWeekly?.items ?? []).filter((item) => !item.skipped);
  const weeklyDone = weeklyItems.filter((item) => item.done).length;

  return (
    <div class="ws-review">
      <div class="ws-review-main">
        {recentDays.length ? (
          <section class="ws-recent" aria-label="最近记录">
            <h2>最近 7 天</h2>
            {recentDays.map((day, i) => (
              <a class="ws-recent-row" href={dayHref(day.date)} key={day.date}>
                <span class="ws-recent-dot" aria-hidden="true" />
                <span class="ws-recent-title">
                  {cnDate(day.date)}　{day.weekday}
                </span>
                <small>{i === 0 ? '最近' : `${i} 天前`}</small>
                <small>{day.flat.length} 条流水</small>
              </a>
            ))}
          </section>
        ) : null}
        <div class="ws-box">
          <h2>按时间回看</h2>
          {latestDay ? (
            <details class="ws-fold" open>
              <summary>
                <span>{cnDate(latestDay.date)}　当天流水</span>
                <small>{latestDay.entries.length} 条</small>
              </summary>
              <div class="ws-fold-body">
                {latestDay.entries.length ? (
                  <ul class="ws-review-list">
                    {latestDay.entries.slice(0, 3).map((entry) => (
                      <li
                        key={entry.line}
                        dangerouslySetInnerHTML={{ __html: inlineHtml(stripTags(entry.title)) }}
                      />
                    ))}
                  </ul>
                ) : (
                  <p>当天还没有记录</p>
                )}
                <a class="ws-action" href={dayHref(latestDay.date)}>
                  查看当天 ↗
                </a>
              </div>
            </details>
          ) : null}
          {latestDaily ? (
            <details class="ws-fold" open={!latestDay}>
              <summary>
                <span>
                  {cnDate(latestDaily.path.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? '')}　开发学习
                </span>
                <small>
                  {latestDaily.questionCount ? `共 ${latestDaily.questionCount} 个问题` : ''}
                </small>
              </summary>
              <div class="ws-fold-body">
                <p>{latestDaily.excerpt}</p>
                <a class="ws-action" href={learningHref('daily')}>
                  打开每日学习 ↗
                </a>
              </div>
            </details>
          ) : null}
          {[weeklyReport, monthlyReport].filter(Boolean).map((report) =>
            report ? (
              <details class="ws-fold" key={report.path}>
                <summary>
                  <span>
                    {periodLabel(report.period, report.title)}　
                    {report.level === 'weekly' ? '周报' : '月报'}
                  </span>
                  <small>{report.period}</small>
                </summary>
                <div class="ws-fold-body">
                  <p>{report.title}</p>
                  <a class="ws-action" href={docHref(report.path)}>
                    查看总结 ↗
                  </a>
                </div>
              </details>
            ) : null,
          )}
          {!latestDay && !latestDaily && !weeklyReport && !monthlyReport ? (
            <p class="ws-empty">还没有可以回看的内容</p>
          ) : null}
        </div>
      </div>
      <aside class="ws-review-side">
        <section class="rail">
          <h3>本月记录</h3>
          <div class="rail-big">
            {monthCount} 条<small>{monthDays.length} 天有记录</small>
          </div>
          <div class="ws-progress">
            <span class="meter">
              <i style={{ width: `${latestMonth ? (monthDays.length / 30) * 100 : 0}%` }} />
            </span>
          </div>
          <p>
            {latestMonth ? `${latestMonth.slice(0, 4)} 年 ${Number(latestMonth.slice(5))} 月` : ''}
          </p>
        </section>
        <section class="rail">
          <h3>本周学习</h3>
          <div class="rail-big">
            {weeklyDone} / {weeklyItems.length}
            <small>{latestWeekly ? '计划项' : '暂无周计划'}</small>
          </div>
          {weeklyItems.slice(0, 3).map((item) => (
            <a class="ws-row" href={learningHref('weekly')} key={item.text}>
              {item.text}
              <small>{item.duration ? `约 ${item.duration}` : ''}</small>
            </a>
          ))}
        </section>
      </aside>
      <div class="ws-review-foot">
        <a href="#/days">全部日志</a>
        <a href="#/tasks">任务</a>
        <a href="#/issues">问题</a>
        <a href="#/problems">内容检查</a>
      </div>
    </div>
  );
}
