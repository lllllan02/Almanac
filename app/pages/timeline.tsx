import { useEffect } from 'preact/hooks';
import { EntryList } from '../components/EntryList.tsx';
import { isFiltering, matchesEntry } from '../filters.ts';
import { canFilter, usePageHead } from '../layout.tsx';
import { dayHref } from '../router.ts';
import { days } from '../store.ts';
import { Empty, shortDate, todayKey } from '../utils.tsx';

export function TimelinePage() {
  useEffect(() => {
    canFilter.value = true;
  }, []);
  const filtering = isFiltering();
  const blocks = days.value
    .map((day) => ({ day, rows: day.flat.filter((e) => matchesEntry(e, day.date)) }))
    .filter((b) => b.rows.length);
  const total = blocks.reduce((n, b) => n + b.rows.length, 0);
  const all = days.value.reduce((n, d) => n + d.flat.length, 0);
  usePageHead(
    () => (
      <>
        <h1>时间线</h1>
        <p class="sub">
          {filtering ? `筛出 ${total} 条` : `${days.value.length} 天 · ${all} 条记录`}
        </p>
      </>
    ),
    [filtering, total, days.value.length, all],
  );

  if (!blocks.length) return <Empty>没有匹配的条目</Empty>;
  return (
    <div>
      {blocks.map(({ day, rows }) => (
        <div class="day-block" key={day.date}>
          <div class={`day-head${day.date === todayKey() ? ' today' : ''}`}>
            <a href={dayHref(day.date)}>
              {day.date} {day.weekday}
            </a>
            <span>{rows.length} 条</span>
          </div>
          <EntryList entries={rows} />
        </div>
      ))}
    </div>
  );
}

export { shortDate };
