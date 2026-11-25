// 列表页的展示规则（纯函数，方便测试）：
// 日志按月分组，问题按状态分组，学习笔记按主题分组

export const monthOf = (date) => String(date).slice(0, 7);

export const monthLabel = (key) => {
  const [y, m] = String(key).split('-');
  return `${y}年${Number(m)}月`;
};

// days 已按日期倒序排好，同一个月合成一组，顺序不变
export function groupByMonth(days = []) {
  const out = [];
  for (const d of days) {
    const key = monthOf(d.date);
    const last = out[out.length - 1];
    if (last && last.key === key) last.days.push(d);
    else out.push({ key, days: [d] });
  }
  return out;
}

// 问题列表：进行中排最前，其次搁置，最后已解决；未知状态归到"其他"
export const ISSUE_STATUS_ORDER = ['进行中', '搁置', '已解决'];

export function groupByStatus(items = []) {
  const buckets = new Map(ISSUE_STATUS_ORDER.map((s) => [s, []]));
  const other = [];
  for (const x of items) (buckets.get(x.status) || other).push(x);
  const out = ISSUE_STATUS_ORDER
    .map((status) => ({ status, items: buckets.get(status) }))
    .filter((g) => g.items.length);
  if (other.length) out.push({ status: '其他', items: other });
  return out;
}

// 笔记文件名是 <topic>-<slug>.md，扫描时已把 topic 放进 group；同主题排在一起
export function groupByTopic(notes = []) {
  const map = new Map();
  for (const n of notes) {
    const topic = n.group || '其他';
    if (!map.has(topic)) map.set(topic, []);
    map.get(topic).push(n);
  }
  return [...map.entries()].map(([topic, items]) => ({ topic, items }));
}
