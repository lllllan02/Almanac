// 概览页用的汇总逻辑：只做计算，不碰 DOM，server 和浏览器都能用。
// 数据来自 scanTree() 的返回值（days 已按日期倒序）。

const DOMAINS = ['work', 'study', 'meta', 'other'];

const emptyDomains = () => ({ work: 0, study: 0, meta: 0, other: 0 });

const domainOf = (e) => (DOMAINS.includes(e.domain) ? e.domain : 'other');

// 顶部指标：记录天数、条目、任务和待做子任务、问题（进行中）
export function summarize(tree) {
  const days = tree.days || [];
  const domains = emptyDomains();
  let entries = 0;
  for (const d of days) {
    for (const e of d.entries) {
      entries++;
      domains[domainOf(e)]++;
    }
  }
  const issues = tree.issues || [];
  const tasks = tree.tasks || [];
  return {
    tasks: tasks.length,
    activeTasks: tasks.filter((t) => t.status === '进行中').length,
    subDone: tasks.reduce((n, t) => n + (t.progress?.done || 0), 0),
    subTotal: tasks.reduce((n, t) => n + (t.progress?.total || 0), 0),
    days: days.length,
    entries,
    // 待做 = 进行中/未开始任务里还没勾的子任务；流水里不记待办
    openSubtasks: tasks.filter((t) => t.status === '进行中' || t.status === '未开始').reduce((n, t) => n + (t.next?.length || 0), 0),
    issues: issues.length,
    openIssues: issues.filter((x) => x.status === '进行中').length,
    domains,
    untagged: domains.other,
    latest: days[0]?.date || '',
    earliest: days[days.length - 1]?.date || '',
  };
}

// 最近记录：日期倒序取天，同一天里从后往前（流水按时间追加），最多 limit 条
export function recentEntries(days, limit = 8) {
  const out = [];
  for (const d of days || []) {
    for (let i = d.entries.length - 1; i >= 0 && out.length < limit; i--) {
      out.push({ date: d.date, weekday: d.weekday, path: d.path, ...d.entries[i] });
    }
    if (out.length >= limit) break;
  }
  return out;
}

// 活跃度：最近 limit 个有记录的日子，按时间正序，便于从左到右画柱子
export function activitySeries(days, limit = 14) {
  return (days || []).slice(0, limit).reverse().map((d) => {
    const byDomain = emptyDomains();
    for (const e of d.entries) byDomain[domainOf(e)]++;
    return { date: d.date, weekday: d.weekday, count: d.entries.length, byDomain };
  });
}

// 学习概览：最近一份周计划（scan 已把周计划按文件名倒序）、全部路线、全部笔记
export function learningOverview(learning) {
  const plans = (learning || []).filter((x) => x.kind === 'plan');
  return {
    weekly: plans.find((x) => x.group === '周计划') || null,
    roadmaps: plans.filter((x) => x.group === '路线'),
    notes: (learning || []).filter((x) => x.kind === 'note'),
  };
}

const WEEKDAY_SHORT = ['一', '二', '三', '四', '五', '六', '日'];
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// 记录情况热力图：按周排成列（周一在上），最近 weeks 周，未来日期标 future。
// 返回 { weeks: [[7 个格子]...], months: [{ col, label }] }，便于按月标注。
export function heatmapWeeks(days, weeks = 12, today = new Date()) {
  const counts = new Map();
  for (const d of days || []) counts.set(d.date, d.entries.length);

  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const endKey = ymd(end);
  const dow = (end.getDay() + 6) % 7; // 周一 = 0
  const start = new Date(end);
  start.setDate(end.getDate() - dow - (weeks - 1) * 7);

  const cols = [];
  const months = [];
  let lastMonth = -1;
  for (let w = 0; w < weeks; w++) {
    const col = [];
    for (let i = 0; i < 7; i++) {
      const dt = new Date(start);
      dt.setDate(start.getDate() + w * 7 + i);
      const date = ymd(dt);
      const future = date > endKey;
      col.push({
        date,
        count: future ? 0 : (counts.get(date) || 0),
        future,
        weekday: `周${WEEKDAY_SHORT[(dt.getDay() + 6) % 7]}`,
      });
    }
    const monday = new Date(start);
    monday.setDate(start.getDate() + w * 7);
    if (monday.getMonth() !== lastMonth) {
      months.push({ col: w, label: `${monday.getMonth() + 1}月` });
      lastMonth = monday.getMonth();
    }
    cols.push(col);
  }
  return { weeks: cols, months };
}

// 热力图分档：0 = 没记录，往上是记录越多颜色越深
export function heatLevel(count) {
  if (!count) return 0;
  if (count < 5) return 1;
  if (count < 15) return 2;
  if (count < 30) return 3;
  return 4;
}
