// 工作任务：tasks/<slug>.md 里 "## 子任务" 小节的复选框树，浏览器和 node 共用。
//
//   ## 子任务
//   - [x] 调研现有方案 @2026-11-20
//   - [ ] 接口开发
//       - [x] 列表接口
//       - [ ] 导出接口
//           - 备注：不带复选框的行算说明，挂在上一项下面，不计进度
//
// 进度只数"叶子"（没有带复选框子项的那一项），父项的完成情况由子项推出来，
// 这样拆得再细也不会重复计数。完成时间写在行尾 "@YYYY-MM-DD"，可带 HH:MM。
//
// "## 节点" 小节记录任务的各种时间点：
//   - 2026-11-19 创建：接到任务
//   - 2026-11-26 截止：初版原型图
//   - 2026-12-03 截止：与坤鹏对齐（原定 11-26，延期）
// 类型可写 创建/开始/截止/完成/延期/搁置/恢复/决定，也可以不写。

export const TASK_STATUSES = ['进行中', '未开始', '搁置', '已完成'];

const ITEM_RE = /^(\s*)[-*]\s+(?:\[([ xX])\]\s+)?(.*)$/;

// 取某个二级标题下的正文（到下一个二级标题为止）
export function sectionOf(body, name) {
  const lines = String(body || '').split('\n');
  const out = [];
  let inside = false;
  let fence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) fence = !fence;
    if (!fence && /^##\s/.test(line)) {
      if (inside) break;
      inside = line.replace(/^##\s+/, '').trim() === name;
      continue;
    }
    if (inside) out.push(line);
  }
  return out.join('\n');
}

// ---------- 时间节点 ----------
export const NODE_TYPES = ['创建', '开始', '截止', '完成', '延期', '搁置', '恢复', '决定'];
const NODE_SECTIONS = ['节点', '时间节点', '里程碑'];

const NODE_RE = /^\s*[-*]\s+(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?\s+(.+)$/;
const TYPE_RE = /^(创建|开始|截止|完成|延期|搁置|恢复|决定)\s*[:：]\s*(.+)$/;
const DONE_AT_RE = /^(.*?)\s*@(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?$/s;

/** 解析 "## 节点" 小节，返回按时间正序的 [{ date, time, type, text }]；type 没写就是空串 */
export function parseNodes(body) {
  let text = '';
  for (const name of NODE_SECTIONS) {
    text = sectionOf(body, name);
    if (text.trim()) break;
  }
  const nodes = [];
  let fence = false;
  for (const raw of text.split('\n')) {
    if (/^\s*```/.test(raw)) { fence = !fence; continue; }
    if (fence || !raw.trim() || raw.trim().startsWith('<!--')) continue;
    const m = raw.match(NODE_RE);
    if (!m) continue;
    const rest = m[3].trim();
    const t = rest.match(TYPE_RE);
    nodes.push({
      date: m[1],
      time: m[2] || '',
      type: t ? t[1] : '',
      text: (t ? t[2] : rest).trim(),
    });
  }
  return nodes.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

/** 所有截止节点，按日期正序 */
export const deadlinesOf = (nodes) => (nodes || []).filter((n) => n.type === '截止');

/**
 * 任务的完整时间线：节点 + 子任务完成时间（行尾 @日期），按时间正序。
 * 返回 [{ date, time, type, text, source }]，source 是 node / subtask。
 */
export function taskTimeline(nodes, roots) {
  const out = (nodes || []).map((n) => ({ ...n, source: 'node' }));
  const walk = (list) => {
    for (const n of list || []) {
      if (n.doneAt) {
        out.push({ date: n.doneAt.slice(0, 10), time: n.doneAt.slice(11, 16), type: '完成', text: n.text, source: 'subtask' });
      }
      if (n.children?.length) walk(n.children);
    }
  };
  walk(roots);
  return out.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

// 两个日期相差的天数（to - from），只取日期部分；用 UTC 算，避免时区把结果差一天
const DAY_MS = 86400000;
const utcDay = (s) => {
  const d = new Date(`${String(s || '').slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
};

export function daysBetween(from, to) {
  const a = utcDay(from);
  const b = utcDay(to);
  return a === null || b === null ? null : Math.round((b - a) / DAY_MS);
}

// 任务实际开始时间：created 元数据和"创建/开始"节点里最早的那个
export function taskStart(created, nodes) {
  const cands = [String(created || '').slice(0, 10)];
  for (const n of nodes || []) {
    if (n.type === '创建' || n.type === '开始') cands.push(n.date);
  }
  return cands.filter(Boolean).sort()[0] || '';
}

export function parseSubtasks(body) {
  const roots = [];
  const stack = []; // { width, node }
  let fence = false;
  for (const raw of sectionOf(body, '子任务').split('\n')) {
    if (/^\s*```/.test(raw)) { fence = !fence; continue; }
    if (fence || !raw.trim() || raw.trim().startsWith('<!--')) continue;
    const m = raw.match(ITEM_RE);
    if (!m) continue;
    const width = m[1].replace(/\t/g, '    ').length;
    let text = m[3].trim();
    let doneAt = '';
    // 复选框行末尾的完成时间：- [x] 导出接口 @2026-11-24
    if (m[2] !== undefined) {
      const dm = text.match(DONE_AT_RE);
      if (dm) {
        text = dm[1].trim();
        doneAt = dm[2] + (dm[3] ? ` ${dm[3]}` : '');
      }
    }
    while (stack.length && stack[stack.length - 1].width >= width) stack.pop();
    const parent = stack[stack.length - 1]?.node;
    if (m[2] === undefined) {
      // 不带复选框：当说明挂在上一项下面；顶层的说明没有归属，忽略
      if (parent && text) parent.notes.push(text);
      continue;
    }
    const node = { text, doneAt, checkbox: m[2].toLowerCase() === 'x', children: [], notes: [] };
    (parent ? parent.children : roots).push(node);
    stack.push({ width, node });
  }

  const tally = (node) => {
    if (!node.children.length) {
      node.total = 1;
      node.done = node.checkbox ? 1 : 0;
    } else {
      node.total = 0;
      node.done = 0;
      for (const c of node.children) {
        tally(c);
        node.total += c.total;
        node.done += c.done;
      }
    }
    node.complete = node.total > 0 && node.done === node.total;
    return node;
  };
  roots.forEach(tally);
  return {
    nodes: roots,
    done: roots.reduce((n, x) => n + x.done, 0),
    total: roots.reduce((n, x) => n + x.total, 0),
  };
}

// 状态以元数据为准；没写时按进度推：没开始 / 做了一部分 / 全做完
export function taskStatus(meta, progress) {
  const s = String(meta?.status || '').trim();
  if (TASK_STATUSES.includes(s)) return s;
  if (progress.total && progress.done === progress.total) return '已完成';
  return progress.done ? '进行中' : '未开始';
}

export const pct = ({ done = 0, total = 0 } = {}) => (total ? Math.round((done / total) * 100) : 0);

// 任务列表排序：按状态分组（进行中 → 未开始 → 搁置 → 已完成），组内有截止日期的按日期在前，再按最近更新
export function sortTasks(tasks) {
  const rank = (s) => {
    const i = TASK_STATUSES.indexOf(s);
    return i < 0 ? TASK_STATUSES.length : i;
  };
  return tasks.slice().sort((a, b) =>
    rank(a.status) - rank(b.status)
    || (a.due || '9999').localeCompare(b.due || '9999')
    || String(b.updated || '').localeCompare(String(a.updated || '')));
}

// 截止日期已过且没完成
export function isOverdue(task, today) {
  return Boolean(task.due && task.status !== '已完成' && task.due < today);
}

// 还没做的子任务（未勾选的叶子），按文件里的顺序；parent 是上一级的文字，方便看出它属于哪一块
export function openLeaves(nodes, parent = '') {
  const out = [];
  for (const n of nodes || []) {
    if (n.children.length) out.push(...openLeaves(n.children, n.text));
    else if (!n.checkbox) out.push({ text: n.text, parent });
  }
  return out;
}

export const isActiveTask = (t) => t.status === '进行中' || t.status === '未开始';
