import { mdToHtml, inline, esc, copyChip } from '/md.js';
import { depthClass } from '/entry.js';
import { splitFrontMatter, docTitle, stripLeadingTitle, META_FIELDS, TYPE_LABEL } from '/meta.js';
import { summarize, recentEntries, learningOverview, heatmapWeeks, heatLevel, calendarMonth, isoWeekKey, monthSummaries, shiftMonth } from '/dash.js';
import { parseSubtasks, pct, isOverdue, isActiveTask, TASK_STATUSES, daysBetween, taskStart } from '/task.js';
import { parseRoadmap, stepStates, roadmapProgress, STEP_LABEL } from '/roadmap.js';
import { monthLabel, groupByStatus, groupByTopic } from '/nav.js';

const TAG_LABEL = {
  done: '完成', bug: '问题', decision: '决定', meeting: '沟通', learn: '学习',
  todo: '待办', help: '互助', risk: '风险', idea: '想法', misc: '其他', research: '调研',
};
const KNOWN = Object.keys(TAG_LABEL);

// 归属：work 工作 / study 学习 / meta 本项目 / personal 个人 / other 未分类（不进汇报）
const SCOPES = [
  { key: 'all', label: '全部' },
  { key: 'work', label: '工作' },
  { key: 'study', label: '学习' },
  { key: 'meta', label: '本项目' },
  { key: 'personal', label: '个人' },
  { key: 'other', label: '未分类' },
];
const SCOPE_TAGS = ['work', 'study', 'meta', 'personal'];
const DOM_NAME = { work: '工作', study: '学习', meta: '本项目', personal: '个人', other: '未分类' };

const $ = (s) => document.querySelector(s);

// 图标：lucide 风格线条，用 CSS mask 着色
const ICON_PATHS = {
  overview: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  timeline: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  days: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  tasks: '<path d="m9 11 3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  issues: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
  learning: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  reports: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>',
  refresh: '<path d="M21 12a9 9 0 0 0-15-6.7L3 8"/><path d="M3 3v5h5M3 12a9 9 0 0 0 15 6.7l3-2.7"/><path d="M16 16h5v5"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  entry: '<path d="M4 6h16M4 12h16M4 18h10"/>',
};
const icon = (name) => {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${ICON_PATHS[name] || ''}</svg>`;
  return `<i class="ico" style="--i:url(&quot;data:image/svg+xml,${encodeURIComponent(svg)}&quot;)"></i>`;
};
const state = { tree: null, rev: '', selected: new Set(), query: '', scope: 'all', view: { name: 'timeline' }, dayTab: 'summary', taskTab: 'overview', daysView: readDaysView(), daysMonth: null };

// 日志页默认用日历，切到列表后记住选择
function readDaysView() {
  try { return localStorage.getItem('log-days-view') === 'list' ? 'list' : 'cal'; } catch { return 'cal'; }
}

const tagClass = (t) => (KNOWN.includes(t) ? `t-${t}` : 't-other');
const tagChip = (t) => `<span class="tag ${tagClass(t)}">${TAG_LABEL[t] || t}</span>`;

const fmtDate = (d) => {
  const [, m, day] = d.split('-');
  return `${Number(m)}月${Number(day)}日`;
};

// ISO 周编号（周一开始）在 dash.js 里，和 learning/weekly、reports 的文件名一致

function linkToFile(p) {
  return `#/file/${encodeURI(p)}`;
}

// ---------- 数据 ----------
async function load() {
  const r = await fetch('/api/tree');
  const data = await r.json();
  state.tree = data;
  state.rev = data.rev;
  return data;
}

async function fileView(p) {
  const r = await fetch(`/api/file?path=${encodeURIComponent(p)}`);
  if (!r.ok) return { error: (await r.json()).error || '打不开' };
  return r.json();
}

// ---------- 侧栏 ----------
// 侧栏只放面板入口，条目越多侧栏也不变长；具体列表到各自的页面看
function panelOf(view) {
  if (view.name === 'day') return 'days';
  if (view.name !== 'file') return view.name;
  const p = view.path;
  if (p.startsWith('tasks/')) return 'tasks';
  if (p.startsWith('issues/')) return 'issues';
  if (p.startsWith('learning/')) return 'learning';
  if (p.startsWith('reports/')) return 'reports';
  if (p.startsWith('daily/')) return 'days';
  return '';
}

function renderNav() {
  const { days, issues, learning, reports = [], tasks = [] } = state.tree;
  const active = panelOf(state.view);
  const entries = days.reduce((n, d) => n + d.entries.length, 0);
  const openTasks = tasks.filter((t) => t.status === '进行中').length;
  const openIssues = issues.filter((x) => x.status === '进行中').length;
  const notes = learning.filter((x) => x.kind === 'note').length;
  const item = (key, label, href, meta, live = false) =>
    `<a class="nav-item${active === key ? ' active' : ''}" href="${href}"${active === key ? ' aria-current="page"' : ''}>${icon(key)}<span class="nav-label">${esc(label)}</span><span class="nav-meta${live ? ' live' : ''}">${esc(meta)}</span></a>`;

  $('#nav').innerHTML = [
    item('overview', '概览', '#/', ''),
    '<div class="nav-sep">记录</div>',
    item('timeline', '时间线', '#/timeline', `${entries} 条`),
    item('days', '日志', '#/days', `${days.length} 天`),
    item('reports', '总结', '#/reports', `${reports.length} 份`),
    '<div class="nav-sep">事项</div>',
    item('tasks', '任务', '#/tasks', openTasks ? `${openTasks} 进行中` : `${tasks.length} 个`, openTasks > 0),
    item('issues', '问题', '#/issues', openIssues ? `${openIssues} 进行中` : `${issues.length} 个`, openIssues > 0),
    '<div class="nav-sep">沉淀</div>',
    item('learning', '学习', '#/learning', `${notes} 篇笔记`),
  ].join('');
}

// 筛选栏的数字只统计当前页面范围内的条目：时间线是全部，某一天就只是那一天。
// 归属数字受类型/搜索约束，类型数字受归属/搜索约束（互不把自己筛掉）
function viewEntries() {
  const { days } = state.tree;
  const list = state.view.name === 'day' ? days.filter((d) => d.date === state.view.date) : days;
  return list.flatMap((d) => d.entries.map((e) => ({ e, date: d.date })));
}

function facetCounts() {
  const scopeCounts = {};
  const tagCounts = {};
  for (const { e, date } of viewEntries()) {
    if (matches(e, date, { scope: false })) scopeCounts[e.domain] = (scopeCounts[e.domain] || 0) + 1;
    if (matches(e, date, { tags: false })) for (const t of new Set(e.tags)) tagCounts[t] = (tagCounts[t] || 0) + 1;
  }
  return { scopeCounts, tagCounts };
}

function renderTagBar() {
  const counts = facetCounts().tagCounts;
  const tags = [...new Set([...Object.keys(counts), ...state.selected])]
    .filter((t) => !SCOPE_TAGS.includes(t))
    .sort((a, b) => (counts[b] || 0) - (counts[a] || 0));
  const chip = (t) => {
    const on = state.selected.has(t);
    return `<button class="chip ${tagClass(t)}${on ? ' on' : ''}" data-tag="${esc(t)}">${TAG_LABEL[t] || t}<b>${counts[t] || 0}</b></button>`;
  };
  const extra = [
    state.selected.size ? `<button class="chip clear" data-clear="1">清除筛选</button>` : '',
  ].join('');
  $('#tags').innerHTML = tags.map(chip).join('') + extra;
}

// ---------- 时间线 ----------
function entryHtml(e) {
  const cls = depthClass(e.depth);
  const box = e.checkbox !== null
    ? `<input type="checkbox" disabled${e.checkbox ? ' checked' : ''}>`
    : '';
  const text = inline(e.text.replace(/(?:^|\s)#[\p{L}\p{N}_-]+/gu, ' ').trim());
  const links = e.links.map((l) => `<a class="ref" href="#/file/${encodeURI(l.endsWith('.md') ? l : l + '.md')}">↗ ${esc(l)}</a>`).join('');
  // 子项没有时间，不占时间列，正文才不会被推到右边
  const time = e.time ? `<span class="time">${esc(e.time)}</span>` : '<span class="time empty"></span>';
  return `<li class="${cls}"><span class="dom-dot dom-${e.domain}" title="${DOM_NAME[e.domain] || '未分类'}"></span>${time}
    <div class="entry-body">${box}<span class="entry-text">${text}</span>
    <span class="entry-tags">${e.tags.map(tagChip).join('')}</span>${links ? `<div class="refs">${links}</div>` : ''}</div></li>`;
}

function renderScopeBar() {
  const counts = facetCounts().scopeCounts;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  $('#scopes').innerHTML = SCOPES.map((s) => {
    const n = s.key === 'all' ? total : (counts[s.key] || 0);
    return `<button class="chip scope${state.scope === s.key ? ' on' : ''}" data-scope="${s.key}">${s.label}<b>${n}</b></button>`;
  }).join('');
}

function matches(e, date, skip = {}) {
  if (skip.scope !== false && state.scope !== 'all' && e.domain !== state.scope) return false;
  const sel = [...state.selected];
  if (skip.tags !== false && sel.length && !sel.some((t) => e.tags.includes(t))) return false;
  if (state.query) {
    const hay = `${date} ${e.text} ${e.tags.join(' ')}`.toLowerCase();
    if (!hay.includes(state.query.toLowerCase())) return false;
  }
  return true;
}

function renderTimeline() {
  const { days } = state.tree;
  const blocks = [];
  let total = 0;
  for (const d of days) {
    const rows = d.entries.filter((e) => matches(e, d.date));
    if (!rows.length) continue;
    total += rows.length;
    blocks.push(`<div class="day-block">
      <div class="day-head${d.date === todayKey() ? ' today' : ''}"><a href="#/day/${d.date}">${d.date} ${d.weekday}</a><span>${rows.length} 条</span></div>
      <ul class="entries">${rows.map(entryHtml).join('')}</ul></div>`);
  }
  const filtering = isFiltering();
  setHead(`<h1>时间线</h1>
    <p class="sub">${filtering ? `筛出 ${total} 条` : `${days.length} 天 · ${days.reduce((n, d) => n + d.entries.length, 0)} 条记录`}</p>`);
  $('#content').innerHTML = blocks.join('') || '<div class="empty">没有匹配的条目</div>';
}

// 页面标题放在吸顶的 #topbar 里，滚动时和筛选栏一起常驻
function setHead(html) {
  $('#pagehead').innerHTML = html;
}

const crumb = (href, label) => `<a class="crumb" href="${href}">${icon('back').replace('class="ico"', 'class="ico" style="width:13px;height:13px"')}${esc(label)}</a>`;
const PANEL_LABEL = { tasks: ['#/tasks', '任务'], issues: ['#/issues', '问题'], learning: ['#/learning', '学习'], reports: ['#/reports', '总结'], days: ['#/days', '日志'] };
const fileCrumb = (p) => { const c = PANEL_LABEL[panelOf({ name: 'file', path: p })]; return c ? crumb(c[0], c[1]) : ''; };

// 外层本身是链接（整行/整卡可点）时用：链接只留文字，避免 <a> 嵌套把布局拆坏
const unlink = (t) => String(t)
  .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/(^|[\s(（])https?:\/\/[^\s<>"'（）()，。、；：]+/gi, '$1');
const safeInline = (t) => inline(unlink(t));

const isFiltering = () => Boolean(state.selected.size || state.query);

// 筛选只作用于流水，筛选时直接看流水
function dayTabOf(day) {
  return day?.summary && !isFiltering() ? state.dayTab : 'flow';
}

function showsFlow() {
  const v = state.view;
  if (v.name === 'timeline') return true;
  if (v.name === 'day') return dayTabOf(state.tree.days.find((d) => d.date === v.date)) === 'flow';
  return false;
}

// ---------- 某一天 ----------
async function renderDay(date) {
  const day = state.tree.days.find((d) => d.date === date);
  const idx = state.tree.days.findIndex((d) => d.date === date);
  const prev = state.tree.days[idx + 1];
  const next = state.tree.days[idx - 1];
  const nav = `<div class="daynav">
    ${next ? `<a href="#/day/${next.date}">← ${fmtDate(next.date)}</a>` : '<span></span>'}
    <span class="mid"><a href="#/days">全部日志</a><a href="#/timeline">时间线</a></span>
    ${prev ? `<a href="#/day/${prev.date}">${fmtDate(prev.date)} →</a>` : '<span></span>'}</div>`;

  if (!day) {
    setHead(`<h1>${esc(date)}</h1>`);
    $('#content').innerHTML = nav + `<div class="empty">没有 ${esc(date)} 的记录</div>`;
    return;
  }
  const data = await fileView(day.path);
  const rows = day.entries.filter((e) => matches(e, day.date));
  const filtering = isFiltering();
  // 日志和各级总结同属"记录"：这一天的周 / 月总结直接链过去
  const sumsAll = state.tree.reports || [];
  const weekSum = sumsAll.find((r) => r.kind === 'weekly' && r.key === isoWeekKey(day.date));
  const monthSum = sumsAll.find((r) => r.kind === 'monthly' && r.key === day.date.slice(0, 7));
  const sums = [
    weekSum ? `<a href="${linkToFile(weekSum.path)}">本周总结 ${esc(weekSum.key)}</a>` : '',
    monthSum ? `<a href="${linkToFile(monthSum.path)}">本月总结 ${esc(monthSum.key)}</a>` : '',
  ].filter(Boolean).join('');
  // 整理：用户要求时才写的工作/其他整理；流水：按时间的原始记录。筛选只作用于流水，筛选时直接看流水
  const tab = dayTabOf(day);
  const tabs = `<div class="tabs">
    <button data-daytab="summary" class="${tab === 'summary' ? 'on' : ''}"${day.summary ? '' : ' disabled title="当天还没有整理"'}>整理</button>
    <button data-daytab="flow" class="${tab === 'flow' ? 'on' : ''}">流水 <b>${rows.length}</b></button></div>`;

  setHead(`${crumb('#/days', '日志')}<h1>${day.date} <span class="weekday">${esc(day.weekday)}</span></h1>
    <p class="sub">${day.entries.length} 条记录${filtering ? ` · 筛出 ${rows.length} 条` : ''}</p>`);
  $('#content').innerHTML = nav + `
    ${sums ? `<p class="day-sums">${sums}</p>` : ''}
    ${tabs}
    ${tab === 'summary'
    ? `<article class="md summary">${mdToHtml(day.summary)}</article>`
    : rows.length ? `<ul class="entries big">${rows.map((e) => entryHtml(e)).join('')}</ul>` : '<div class="empty">没有匹配的条目</div>'}
    <details class="raw"><summary>原文</summary><article class="md">${mdToHtml(data.markdown || '')}</article></details>`;
}

// ---------- 任意 md 文件 ----------
async function renderFile(p) {
  const data = await fileView(p);
  if (data.error) {
    setHead(`<h1>${esc(p)}</h1>`);
    $('#content').innerHTML = `<div class="empty">${esc(data.error)}</div>`;
    return;
  }
  // 页头只显示文档标题和元数据，不显示文件名
  const { meta, body } = splitFrontMatter(data.markdown);
  const title = docTitle(meta, body, p.split('/').pop());
  if (meta.type === 'task' || p.startsWith('tasks/')) return renderTask(p, meta, body, title);
  if (meta.type === 'roadmap' || p.startsWith('learning/roadmaps/')) return renderRoadmap(p, meta, body, title);
  setHead(`${fileCrumb(p)}<h1>${esc(title)}</h1>${metaHtml(meta)}`);
  $('#content').innerHTML = `
    <article class="md">${mdToHtml(stripLeadingTitle(body, title))}</article>`;
}

// 学习路线的进度条：一步一段，段内按这一步知识点的完成比例填充；不数最底层的资料。
// 文字写「步骤 x/y」，知识点进度放 title 里，避免随着后面的步骤展开，分母来回变。
function roadmapMeter(pr) {
  const segs = pr.steps.map((s) => {
    const w = s.state === 'done' ? 100 : s.total ? Math.round((s.done / s.total) * 100) : 0;
    return `<i class="seg ${s.state}"><b style="width:${w}%"></b></i>`;
  }).join('');
  return `<span class="meter segs" role="img" aria-label="${pr.stepsDone}/${pr.stepsTotal} 步">${segs}</span>`;
}
const roadmapNum = (pr) => `${pr.stepsDone}/${pr.stepsTotal} 步`;
const roadmapTip = (pr) => (pr.total ? `知识点 ${pr.done}/${pr.total}（已展开的步骤）` : '还没有展开的步骤');

// ---------- 学习路线：一条主轴 + 节点（参考 roadmap.sh 的排法） ----------
function renderRoadmap(p, meta, body, title) {
  const rm = parseRoadmap(body);
  const steps = stepStates(rm.steps);
  const pr = roadmapProgress(steps);
  const { done, total } = pr;
  const cur = steps.find((s) => s.state === 'current' || s.state === 'unplanned');
  setHead(`${fileCrumb(p)}<h1>${esc(title)}</h1>${metaHtml(meta)}`);

  const items = steps.map((s) => {
    const open = s.state !== 'locked';
    const side = s.total ? `${s.done}/${s.total}` : STEP_LABEL[s.state];
    const leaves = open && s.nodes.length
      ? `<ul class="rm-leaves">${s.nodes.map((n) => {
        const res = n.res || [];
        const seen = res.filter((r) => r.done).length;
        const has = n.notes || res.length;
        const count = res.length ? `<span class="rm-seen${seen === res.length ? ' all' : ''}">${seen}/${res.length}</span>` : '';
        const chip = has
          ? `<button type="button" class="rm-text rm-open" aria-expanded="false" title="点开看说明和资料">${inline(n.text)}${count}<span class="rm-caret" aria-hidden="true">▸</span></button>`
          : `<span class="rm-text">${inline(n.text)}</span>`;
        const list = res.length
          ? `<ul class="rm-res">${res.map((r) => `<li class="${r.done ? 'done' : ''}${r.skipped ? ' skipped' : ''}"><span class="rm-check" aria-hidden="true"></span><span>${inline(r.text)}</span></li>`).join('')}</ul>`
          : '';
        const more = has
          ? `<div class="rm-more">${n.notes ? `<div class="md rm-desc">${mdToHtml(n.notes)}</div>` : ''}${list}</div>` : '';
        return `<li class="rm-leaf${n.done ? ' done' : ''}${n.skipped ? ' skipped' : ''}"><span class="rm-dot"></span>${chip}${more}</li>`;
      }).join('')}</ul>`
      : '';
    // 锁定的步骤只露出「范围」；当前/已完成的步骤把自测和资料收进抽屉，点开再看
    const note = s.notes
      ? (open
        ? `<details class="rm-note"><summary>自测与资料</summary><div class="md">${mdToHtml(s.notes)}</div></details>`
        : `<div class="rm-note">${mdToHtml(s.notes)}</div>`)
      : '';
    const tail = s.state === 'locked'
      ? `<div class="rm-lock">完成第 ${s.order - 1} 步后解锁</div>`
      : s.state === 'unplanned' ? '<div class="rm-lock open">轮到这一步了，还没展开</div>' : '';
    return `<li class="rm-step ${s.state}">
      <span class="rm-idx">${s.state === 'done' ? '✓' : s.order}</span>
      <div class="rm-card"><span class="rm-name">${esc(s.title)}</span><span class="rm-meta">${side}</span></div>
      ${leaves}${note}${tail}</li>`;
  }).join('');

  const extras = rm.extras
    .map((x) => `<details class="raw"><summary>${esc(x.title)}</summary><article class="md">${mdToHtml(x.lines)}</article></details>`)
    .join('');

  $('#content').innerHTML = `
    <div class="rm-stats">
      ${steps.length
        ? `<span class="rm-big">${pr.stepsDone}<small>/${pr.stepsTotal} 步</small></span>${roadmapMeter(pr)}
           <span class="rm-sub">${total ? `知识点 ${done}/${total}` : '还没有展开的步骤'}</span>`
        : '<span class="rm-big">—<small> 还没有步骤</small></span>'}
      ${cur ? `<span class="rm-now">当前 第 ${cur.order} 步 · ${esc(cur.title)}</span>` : ''}
    </div>
    ${rm.intro ? `<div class="rm-intro md">${mdToHtml(rm.intro)}</div>` : ''}
    <ol class="rm-track">${items}</ol>
    ${extras}`;

  // 点知识点胶囊，展开它下面的资料抽屉
  for (const btn of document.querySelectorAll('.rm-open')) {
    btn.addEventListener('click', () => {
      const li = btn.closest('.rm-leaf');
      const open = li.classList.toggle('open');
      btn.setAttribute('aria-expanded', String(open));
    });
  }
}

// ---------- 工作任务 ----------
const meterHtml = (p) => `<span class="meter"><i style="width:${pct(p)}%"></i></span>`;

function subtaskTree(nodes) {
  if (!nodes.length) return '';
  return `<ul class="subtasks">${nodes.map((n) => {
    const parent = n.children.length > 0;
    // 父项的勾选由子项推出：子项全完成才算完成
    const done = parent ? n.complete : n.checkbox;
    const notes = n.notes.map((x) => `<div class="st-note">${inline(x)}</div>`).join('');
    const doneAt = n.doneAt ? `<span class="st-date">${shortDate(n.doneAt)}</span>` : '';
    return `<li class="st${done ? ' done' : ''}${parent ? ' parent' : ''}">
      <div class="st-line"><span class="st-box"></span><span class="st-text">${inline(n.text)}</span>${doneAt}
        ${parent ? `<span class="st-prog">${meterHtml(n)}<span class="meter-num">${n.done}/${n.total}</span></span>` : ''}</div>
      ${notes}${subtaskTree(n.children)}</li>`;
  }).join('')}</ul>`;
}

// 截止日期的人话：还剩 N 天 / 今天截止 / 已过 N 天
function dueLeft(due, today = todayKey()) {
  const d = daysBetween(today, due);
  if (d === null) return '';
  return d > 0 ? `还剩 ${d} 天` : d === 0 ? '今天截止' : `已过 ${-d} 天`;
}

function dueBadge(due, today = todayKey()) {
  if (!due) return '';
  const d = daysBetween(today, due);
  const overdue = d !== null && d < 0;
  return `<span class="task-due${overdue ? ' overdue' : ''}">截止 ${shortDate(due)} · ${esc(dueLeft(due, today))}</span>`;
}

// 进度条只表示时间：创建 → 截止，标出今天和各个截止点。compact 只出条形，给仪表盘列表用
function taskAxisHtml(info, today, compact = false) {
  const nodes = info?.nodes || [];
  const start = taskStart(info?.created, nodes);
  const due = info?.due || '';
  // 轴的终点：截止日期、今天、最晚的截止节点里最靠后的那个，保证多个截止都落在轴上
  const end = [start ? today : '', due, ...(info?.deadlines || []).map((n) => n.date)]
    .filter(Boolean).sort().pop() || '';
  const span = start && end ? daysBetween(start, end) : null;
  const elapsed = Math.max(0, Math.min(daysBetween(start, today) ?? 0, span ?? 0));
  const leftPct = span ? (elapsed / span) * 100 : 100;
  const marks = (info?.deadlines || [])
    .filter((n) => start && span && n.date >= start && n.date <= end)
    .map((n) => {
      const pos = (daysBetween(start, n.date) / span) * 100;
      return `<i class="tp-mark${n.date < today ? ' past' : ''}" style="left:${pos}%" title="${esc(n.date)} 截止：${esc(n.text)}"></i>`;
    }).join('');
  const track = `<span class="tp-track"><i class="tp-fill" style="width:${leftPct}%"></i>${marks}<b class="tp-today" style="left:${leftPct}%"></b></span>`;

  if (compact) return start ? `<div class="tp-axis compact">${track}</div>` : '';
  if (!start) return '<div class="tp-axis"><span class="tp-axis-note">没有创建时间，也没有截止日期</span></div>';
  if (!span) {
    return `<div class="tp-axis"><span class="tp-axis-date">${shortDate(start)}</span>${track}
      <span class="tp-axis-date">今天</span><span class="tp-axis-note">${due ? esc(dueLeft(due, today)) : '未设截止'}</span></div>`;
  }
  return `<div class="tp-axis">
    <span class="tp-axis-date">${shortDate(start)}</span>${track}
    <span class="tp-axis-date">${shortDate(end)}</span>
    <span class="tp-axis-note">已用 ${Math.max(0, daysBetween(start, today))} 天 · 共 ${span} 天</span>
  </div>`;
}

// 进度卡的主数字：离截止还有几天；没有截止日期就显示 —
function remainHtml(info, today) {
  const due = info?.due || '';
  if (!due) return '<span class="tp-num tp-none">—<small> 未设截止</small></span>';
  const d = daysBetween(today, due);
  if (d === null) return '<span class="tp-num tp-none">—</span>';
  if (d >= 0) return `<span class="tp-num">${d}<small> 天剩余</small></span>`;
  return `<span class="tp-num overdue">${-d}<small> 天已超期</small></span>`;
}

const NODE_CLASS = { 创建: 'create', 开始: 'start', 截止: 'deadline', 完成: 'done', 延期: 'delay', 搁置: 'hold', 恢复: 'resume', 决定: 'decision' };

// 节点时间线：## 节点 的内容 + 子任务完成时间，按时间正序
function taskTimelineHtml(items, today) {
  if (!items?.length) return '<div class="empty">还没有时间节点。在任务文件里写 <code>## 节点</code>，一行一条 <code>- 2026-12-31 截止：初版交付</code></div>';
  return `<ul class="tl">${items.map((n) => {
    const cls = n.type ? ` ${NODE_CLASS[n.type] || 'other'}` : '';
    let state = '';
    if (n.type === '截止') {
      const d = daysBetween(today, n.date);
      if (d !== null) state = `<em class="tl-state${d < 0 ? ' past' : ''}">${esc(dueLeft(n.date, today))}</em>`;
    }
    return `<li class="tl-item${cls}">
      <span class="tl-date">${shortDate(n.date)}${n.time ? ` ${esc(n.time)}` : ''}</span>
      <span class="tl-dot"></span>
      <span class="tl-body">${n.type ? `<span class="tl-type">${esc(n.type)}</span>` : ''}<span class="tl-text">${inline(n.text)}</span>${state}${
        n.source === 'subtask' ? '<span class="tl-src">子任务</span>' : ''
      }</span></li>`;
  }).join('')}</ul>`;
}

// 正文按二级标题切开，"子任务" 一节换成带进度的树，其余照常渲染
function splitSections(body) {
  const out = [{ head: '', lines: [] }];
  let fence = false;
  for (const line of String(body || '').split('\n')) {
    if (/^\s*```/.test(line)) fence = !fence;
    if (!fence && /^##\s/.test(line)) out.push({ head: line.replace(/^##\s+/, '').trim(), lines: [] });
    else out[out.length - 1].lines.push(line);
  }
  return out;
}

// 任务事件：每日流水里链接到这个任务的条目（新的在前），点日期回到当天流水
function taskEventsHtml(events) {
  if (!events.length) return '<div class="empty">流水里还没有关于这个任务的事件</div>';
  const groups = [];
  for (const e of events) {
    let g = groups[groups.length - 1];
    if (!g || g.date !== e.date) groups.push(g = { date: e.date, weekday: e.weekday, items: [] });
    g.items.push(e);
  }
  return groups.map((g) => `<div class="day-block">
    <div class="day-head"><a href="#/day/${g.date}">${g.date} ${esc(g.weekday)}</a><span>${g.items.length} 条</span></div>
    <ul class="entries">${g.items.map((e) => entryHtml({ ...e, depth: 0, links: [], checkbox: null })).join('')}</ul></div>`).join('');
}

// 卡片/列表里的"最近一条事件"：去掉标签；链接只留文字（卡片本身是链接，里面不能再套链接）
const eventText = (e) => safeInline(stripTags(e.text));

// 任务详情：进度卡和概览（背景、目标等正文）常驻在页签上方，其余小节各占一个页签：
// 子任务、时间节点、备注、流水记录。页签状态记在内存里，文件变动自动重绘时不会跳回第一页。
const TASK_SECTION_TAB = { 子任务: 'subtasks', 节点: 'timeline', 时间节点: 'timeline', 里程碑: 'timeline', 备注: 'notes' };

function renderTask(p, meta, body, title) {
  const info = (state.tree.tasks || []).find((t) => t.path === p);
  const sub = parseSubtasks(body);
  const status = info?.status || meta.status || '';
  const today = todayKey();
  const overdue = info && isOverdue(info, today);
  setHead(`${fileCrumb(p)}<h1>${esc(title)}</h1>${metaHtml({ ...meta, status })}`);

  const events = info?.events || [];
  const timeline = info?.timeline || [];
  const overview = [];
  const notes = [];
  for (const sec of splitSections(stripLeadingTitle(body, title))) {
    const kind = TASK_SECTION_TAB[sec.head];
    if (kind === 'subtasks' || kind === 'timeline') continue;
    // 独占一个页签的小节不再重复显示标题
    const html = mdToHtml(`${sec.head && kind !== 'notes' ? `## ${sec.head}\n` : ''}${sec.lines.join('\n')}`);
    (kind === 'notes' ? notes : overview).push(html);
  }

  const tabs = [
    { key: 'subtasks', label: '子任务', count: sub.total ? `${sub.done}/${sub.total}` : '' },
    { key: 'timeline', label: '时间节点', count: timeline.length },
    notes.length ? { key: 'notes', label: '备注' } : null,
    { key: 'events', label: '流水记录', count: events.length },
  ].filter(Boolean);
  const tab = tabs.some((t) => t.key === state.taskTab) ? state.taskTab : tabs[0].key;
  const tabBar = `<div class="tabs">${tabs.map((t) => `<button data-tasktab="${t.key}" class="${tab === t.key ? 'on' : ''}">${t.label}${
    t.count === undefined || t.count === '' ? '' : ` <b>${t.count}</b>`}</button>`).join('')}</div>`;

  // 进度卡常驻页签上方，切页签不丢上下文
  const progress = `<div class="task-progress">
    <div class="tp-line">${remainHtml(info, today)}
      <span class="tp-sub">子任务 ${sub.done}/${sub.total} · ${pct(sub)}%${overdue ? ` · <span class="overdue">已过截止日期 ${esc(info.due)}</span>` : ''}</span></div>
    ${taskAxisHtml(info, today)}
  </div>`;

  const panels = {
    subtasks: sub.nodes.length ? `<article class="md task-doc">${subtaskTree(sub.nodes)}</article>` : '<div class="empty">还没有拆子任务</div>',
    timeline: `<article class="md task-doc">${taskTimelineHtml(timeline, today)}</article>`,
    notes: `<article class="md task-doc">${notes.join('')}</article>`,
    events: `<div class="task-events"><p class="task-note">${events.length} 条 · 原始过程，要点已提炼到节点和子任务</p>${taskEventsHtml(events)}</div>`,
  };

  // 概览内容不多，和进度卡一起常驻页签上方
  $('#content').innerHTML = `${progress}${overview.length ? `<article class="md task-doc task-overview">${overview.join('')}</article>` : ''}${tabBar}${panels[tab]}`;
}

function taskRow(t, today) {
  const subs = t.subtasks.slice(0, 6).map((s) => `<span class="ts${s.complete ? ' done' : ''}" title="${esc(s.text)} ${s.done}/${s.total}">${safeInline(s.text)}${s.total > 1 ? ` <b>${s.done}/${s.total}</b>` : ''}</span>`).join('');
  return `<a class="task-row" href="${linkToFile(t.path)}">
    <span class="task-line">${issueStatus(t.status)}${t.id ? copyChip(t.id) : ''}<span class="task-title">${esc(t.title)}</span>
      ${t.project ? `<span class="task-project">${esc(t.project)}</span>` : ''}
      ${dueBadge(t.due, today)}
      <span class="meter-num">子任务 ${t.progress.total ? `${t.progress.done}/${t.progress.total} · ${pct(t.progress)}%` : '未拆分'}</span></span>
    ${taskAxisHtml(t, today, true)}
    ${subs ? `<span class="task-subs">${subs}${t.subtasks.length > 6 ? `<span class="ts more">+${t.subtasks.length - 6}</span>` : ''}</span>` : ''}
    ${t.events?.length ? `<span class="task-last"><b>${shortDate(t.events[0].date)}</b>${eventText(t.events[0])}</span>` : ''}
  </a>`;
}

function renderTasks() {
  const tasks = state.tree.tasks || [];
  const today = todayKey();
  const active = tasks.filter((t) => t.status === '进行中').length;
  setHead(`<h1>工作任务</h1><p class="sub">${tasks.length ? `${active} 个进行中 · 共 ${tasks.length} 个` : '还没有任务'}</p>`);
  const groups = TASK_STATUSES.map((s) => [s, tasks.filter((t) => t.status === s)]).filter(([, l]) => l.length);
  const other = tasks.filter((t) => !TASK_STATUSES.includes(t.status));
  if (other.length) groups.push(['其他', other]);
  $('#content').innerHTML = groups.map(([s, list]) => `<section class="task-group">
      <div class="task-group-head">${esc(s)}<span>${list.length}</span></div>
      <div class="task-cards">${list.map((t) => taskRow(t, today)).join('')}</div>
    </section>`).join('') || '<div class="empty">还没有任务。跟 Claude 说"新建一个任务：xxx，拆成 a、b、c"就行</div>';
}

// ---------- 列表页：日志 / 问题 / 学习 / 总结 ----------
// 侧栏只到面板，具体文档在各自页面里按组列出，条目再多也只是页面变长
function docGroup(title, count, body) {
  return `<section class="doc-group">
      <div class="doc-group-head">${esc(title)}<span>${count}</span></div>
      <div class="doc-list">${body}</div></section>`;
}

// 日志行的一句话预览：优先取整理里的第一行正文，没有整理就取当天第一条流水
const dayPreview = (d) => {
  const line = (d.summary || '').split('\n').map((x) => x.trim()).find((x) => x && !x.startsWith('#'));
  return line ? line.replace(/^[-*+]\s+/, '') : (d.entries[0]?.text || '');
};

function renderDays() {
  const { days } = state.tree;
  const entries = days.reduce((n, d) => n + d.entries.length, 0);
  const latest = days[0];
  setHead(`<h1>日志</h1><p class="sub">${days.length ? `${days.length} 天 · ${entries} 条记录${latest ? ` · 最近 ${fmtDate(latest.date)}` : ''}` : '还没有记录'}</p>`);
  if (!days.length) {
    $('#content').innerHTML = '<div class="empty">还没有记录，跟 Claude 说说今天做了什么</div>';
    return;
  }
  const today = todayKey();
  // 一次看一个月：上下限取最早有记录的那个月和最近有记录的月份（通常就是本月）
  const months = [...new Set([...days.map((d) => d.date.slice(0, 7)), today.slice(0, 7)])].sort();
  const first = months[0];
  const last = months[months.length - 1];
  let month = state.daysMonth || today.slice(0, 7);
  if (month < first) month = first;
  if (month > last) month = last;
  state.daysMonth = month;
  const nav = `<div class="month-nav" role="group" aria-label="切换月份">
      <button type="button" data-month-step="-1" aria-label="上个月"${month <= first ? ' disabled' : ''}>‹</button>
      <b>${monthLabel(month)}</b>
      <button type="button" data-month-step="1" aria-label="下个月"${month >= last ? ' disabled' : ''}>›</button>
      ${month !== today.slice(0, 7) ? '<button type="button" class="month-now" data-month-step="0">回到本月</button>' : ''}
    </div>`;
  const toggle = `<div class="view-switch" role="group" aria-label="展示方式">
      ${[['cal', '日历'], ['list', '列表']].map(([k, label]) => `<button type="button" data-days-view="${k}" class="${state.daysView === k ? 'on' : ''}" aria-pressed="${state.daysView === k}">${label}</button>`).join('')}
    </div>`;
  const bar = `<div class="days-bar">${nav}${toggle}${state.daysView === 'cal'
    ? `<div class="cal-legend"><span>少</span>${[0, 1, 2, 3, 4].map((n) => `<i class="cal-sw lv-${n}"></i>`).join('')}<span>多</span></div>
       <span class="days-note">点一天看当天的整理和流水，底色深浅表示条数，右侧是当周的周报</span>`
    : `<span class="days-note">一句话一行，点开看当天的整理和流水</span>`}</div>`;
  $('#content').innerHTML = bar + (state.daysView === 'list' ? daysList(days, month) : daysCalendar(days, month));
}

const shortDay = (d) => `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;

function summTag(kind) {
  return `<span class="sum-tag ${kind === 'monthly' ? 'monthly' : 'weekly'}">${kind === 'monthly' ? '月报' : '周报'}</span>`;
}

function reportRow(r, kind, period) {
  return `<a class="doc-row" href="${linkToFile(r.path)}">
      ${summTag(kind)}<span class="doc-main">${esc(r.title)}</span><span class="doc-meta">${esc(period)}</span></a>`;
}

// 当月的总结：月报一条，加上日历里每周对应的周报
function monthReportGroup(month) {
  const { monthly, weeks } = monthSummaries(state.tree.reports || [], month);
  const rows = [];
  if (monthly) rows.push(reportRow(monthly, 'monthly', '全月'));
  for (const w of weeks) if (w.report) rows.push(reportRow(w.report, 'weekly', `${shortDay(w.start)} ~ ${shortDay(w.end)}`));
  return rows.length ? docGroup('本月总结', `${rows.length} 份`, rows.join('')) : '';
}

function daysList(days, month) {
  const list = days.filter((d) => d.date.startsWith(month));
  const entries = list.reduce((n, d) => n + d.entries.length, 0);
  const rows = list.map((d) => `<a class="doc-row" href="#/day/${d.date}">
        <span class="doc-date${d.date === todayKey() ? ' today' : ''}">${fmtDate(d.date)} ${esc(d.weekday)}</span>
        <span class="doc-main">${safeInline(stripTags(dayPreview(d)))}</span>
        <span class="doc-dots">${[...new Set(d.entries.map((e) => e.domain))].filter((k) => DOM_KEYS.includes(k)).map((k) => `<i class="dom-${k}" title="${DOM_NAME[k]}"></i>`).join('')}</span>
        <span class="doc-meta">${d.entries.length} 条</span>
      </a>`).join('');
  const group = docGroup('本月日志', list.length ? `${list.length} 天 · ${entries} 条` : '这个月没有记录',
    rows || '<div class="doc-empty">这个月没有记录</div>');
  return group + monthReportGroup(month);
}

// 一个格子的内容：有记录时底部按归属配色，没有记录只留日期
function calCell(c, today) {
  if (!c) return '<span class="cal-cell pad" aria-hidden="true"></span>';
  const cls = `cal-cell${c.count ? ' has' : ' none'}${c.date === today ? ' is-today' : ''}${c.future ? ' future' : ''}`;
  if (!c.count) return `<span class="${cls}"${c.future ? ' aria-hidden="true"' : ''}><span class="cal-d">${c.day}</span></span>`;
  const segs = DOM_KEYS.filter((k) => c.by?.[k]).map((k) => `<i class="dom-${k}" style="flex:${c.by[k]}"></i>`).join('');
  const split = DOM_KEYS.filter((k) => c.by?.[k]).map((k) => `${DOM_NAME[k]} ${c.by[k]}`).join(' · ');
  const tip = `${c.date} ${c.weekday} · ${c.count} 条${split ? ` · ${split}` : ''}`;
  return `<a class="${cls} lv-${heatLevel(c.count)}" href="#/day/${c.date}" title="${esc(tip)}" aria-label="${esc(tip)}">
      <span class="cal-d">${c.day}</span><span class="cal-c">${c.count}</span><span class="cal-bar" aria-hidden="true">${segs}</span>
    </a>`;
}

// 日历视图：一次只看一个月，周一到周日 7 列；右侧一列挂当周的周报，月报挂在月份统计旁
function daysCalendar(days, month) {
  const today = todayKey();
  const m = calendarMonth(month, days, today);
  const { monthly, weeks } = monthSummaries(state.tree.reports || [], month);
  const padded = [...Array(m.lead).fill(null), ...m.cells, ...Array(m.tail).fill(null)];
  const rows = [];
  for (let i = 0; i < padded.length; i += 7) rows.push(padded.slice(i, i + 7));
  const wd = ['一', '二', '三', '四', '五', '六', '日'].map((w) => `<span class="cal-wd">${w}</span>`).join('');
  const body = rows.map((row, i) => {
    const w = weeks[i];
    const sum = w && w.report
      ? `<a class="cal-wsum has" href="${linkToFile(w.report.path)}" title="${esc(`${w.report.title} · ${shortDay(w.start)} ~ ${shortDay(w.end)}`)}"><b>${w.key.slice(5)}</b><span>周报</span></a>`
      : `<span class="cal-wsum"${w ? ` title="${w.key} 还没有周报"` : ''}><b>${w ? w.key.slice(5) : ''}</b></span>`;
    return `<div class="cal-week-row"><div class="cal-days">${row.map((c) => calCell(c, today)).join('')}</div>${sum}</div>`;
  }).join('');
  const stats = m.days ? `${m.days} 天 · ${m.entries} 条` : '这个月没有记录';
  const monthSum = monthly
    ? `<a class="cal-sum" href="${linkToFile(monthly.path)}" title="${esc(monthly.title)}">月报</a>`
    : '<span class="cal-sum none">月报未生成</span>';
  return `<section class="cal-month">
      <div class="cal-head"><span>${stats}</span>${monthSum}</div>
      <div class="cal-week-head"><div class="cal-days">${wd}</div><span class="cal-wsum-label">周报</span></div>
      ${body}
    </section>`;
}


function renderIssues() {
  const { issues } = state.tree;
  const open = issues.filter((x) => x.status === '进行中').length;
  setHead(`<h1>问题</h1><p class="sub">${issues.length ? `${open} 个进行中 · 共 ${issues.length} 个` : '还没有单独记录的问题'}</p>`);
  if (!issues.length) {
    $('#content').innerHTML = '<div class="empty">还没有单独记录的问题。排查超过一次、有根因分析的，跟 Claude 说一声就会记成问题文档</div>';
    return;
  }
  $('#content').innerHTML = groupByStatus(issues).map((g) => docGroup(g.status, g.items.length,
    g.items.map((x) => `<a class="doc-row" href="${linkToFile(x.path)}">
        ${issueStatus(x.status)}<span class="doc-main">${esc(x.title)}</span>
        <span class="doc-meta">${esc(x.date)}</span></a>`).join(''))).join('');
}

function renderLearning() {
  const { learning } = state.tree;
  const plans = learning.filter((x) => x.kind === 'plan');
  const notes = learning.filter((x) => x.kind === 'note');
  const known = ['主线', '周计划', '路线'];
  const planRow = (x) => `<a class="doc-row" href="${linkToFile(x.path)}">
      <span class="doc-main">${esc(x.title)}</span>${x.status ? issueStatus(x.status) : ''}
      ${x.progress?.steps
        ? `<span class="doc-meter wide" title="${roadmapTip(x.progress)}">${roadmapMeter(x.progress)}<span class="doc-meta">${roadmapNum(x.progress)}</span></span>`
        : x.progress?.total
          ? `<span class="doc-meter"><span class="meter"><i style="width:${Math.round((x.progress.done / x.progress.total) * 100)}%"></i></span><span class="doc-meta">${x.progress.done}/${x.progress.total}</span></span>`
          : `<span class="doc-meta">${esc(x.group)}</span>`}
    </a>`;
  const planPart = (label, list) => (list.length ? docGroup(label, list.length, list.map(planRow).join('')) : '');
  const noteHtml = groupByTopic(notes).map((g) => docGroup(g.topic, `${g.items.length} 篇`,
    g.items.map((x) => `<a class="doc-row" href="${linkToFile(x.path)}">
        <span class="doc-main">${esc(x.title)}</span>
        ${x.updated ? `<span class="doc-meta">${esc(x.updated.slice(0, 10))}</span>` : ''}</a>`).join(''))).join('');

  setHead(`<h1>学习</h1><p class="sub">${plans.length || notes.length ? `${plans.length} 份计划 · ${notes.length} 篇笔记` : '还没有学习记录'}</p>`);
  $('#content').innerHTML = [
    planPart('主线', plans.filter((x) => x.group === '主线')),
    planPart('周计划', plans.filter((x) => x.group === '周计划')),
    planPart('学习路线', plans.filter((x) => x.group === '路线')),
    planPart('其他', plans.filter((x) => !known.includes(x.group))),
    noteHtml,
  ].join('') || '<div class="empty">还没有学习计划。先在 learning/plan.md 里写主线</div>';
}

const SUMMARY_GROUPS = [['weekly', '周总结'], ['monthly', '月总结'], ['other', '其他总结']];

function renderReports() {
  const { reports = [] } = state.tree;
  const count = (k) => reports.filter((r) => r.kind === k).length;
  const groups = SUMMARY_GROUPS
    .map(([kind, label]) => [label, reports.filter((r) => r.kind === kind)])
    .filter(([, list]) => list.length);
  const nums = [count('weekly') && `周 ${count('weekly')}`, count('monthly') && `月 ${count('monthly')}`, count('other') && `其他 ${count('other')}`]
    .filter(Boolean).join(' · ');
  setHead(`<h1>总结</h1><p class="sub">${reports.length ? `${reports.length} 份${nums ? ` · ${nums}` : ''} · 和日志同属"记录"` : '还没有总结'}</p>`);
  $('#content').innerHTML = groups.length
    ? groups.map(([label, list]) => docGroup(label, `${list.length} 份`, list.map((x) => `<a class="doc-row" href="${linkToFile(x.path)}">
        <span class="doc-main">${esc(x.title)}</span>
        <span class="doc-meta">${esc(x.key)}</span></a>`).join(''))).join('')
    : '<div class="empty">还没有总结。跟 Claude 说"整理一下这周的"就会生成</div>';
}

// 概览上的"当前任务"：紧凑列表（不占一张大卡），进度条只表示时间，子任务进度用数字
function tasksBoard(tasks) {
  const today = todayKey();
  const open = tasks.filter((t) => t.status === '进行中' || t.status === '未开始');
  const hold = tasks.filter((t) => t.status === '搁置').length;
  const done = tasks.filter((t) => t.status === '已完成').length;
  const sum = open.reduce((a, t) => ({ done: a.done + t.progress.done, total: a.total + t.progress.total }), { done: 0, total: 0 });
  const sub = [
    open.length ? `子任务 ${sum.done}/${sum.total}` : '',
    hold ? `搁置 ${hold}` : '',
    done ? `已完成 ${done}` : '',
  ].filter(Boolean).join(' · ');
  const rows = open.map((t) => `<a class="tb-row" href="${linkToFile(t.path)}">
      <span class="tb-head">${issueStatus(t.status)}${t.id ? copyChip(t.id) : ''}<span class="tb-title">${esc(t.title)}</span>
        ${t.project ? `<span class="task-project">${esc(t.project)}</span>` : ''}
        <span class="meter-num">子任务 ${t.progress.total ? `${t.progress.done}/${t.progress.total} · ${pct(t.progress)}%` : '未拆分'}</span>
        ${dueBadge(t.due, today)}</span>
      ${taskAxisHtml(t, today, true)}
    </a>`).join('');
  return `<section class="card tasks-board">
    <div class="card-head"><h2>当前任务 <span class="card-sub">${sub}</span></h2><a href="#/tasks">全部任务 →</a></div>
    ${rows ? `<div class="tb-list">${rows}</div>` : `<div class="empty">${tasks.length ? '没有进行中的任务' : '还没有任务。跟 Claude 说"新建任务：xxx，拆成 a、b、c"就行'}</div>`}
  </section>`;
}

// ---------- 概览 ----------
const DOM_KEYS = ['work', 'study', 'meta', 'personal', 'other'];
const stripTags = (text) => text.replace(/(?:^|\s)#[\p{L}\p{N}_-]+/gu, ' ').trim();
const shortDate = (d) => d.slice(5).replace('-', '/');
const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const ISSUE_CLASS = { 进行中: 's-open', 已解决: 's-done', 已完成: 's-done', 未完成: 's-hold', 搁置: 's-hold', 未开始: 's-new' };
const issueStatus = (s) => `<span class="status-pill ${ISSUE_CLASS[s] || 's-open'}">${esc(s || '进行中')}</span>`;

function stat(label, value, sub = '', href = '') {
  const tag = href ? `a href="${href}"` : 'div';
  return `<${tag} class="stat"><span class="stat-k">${label}</span>
    <span class="stat-v">${value}</span>${sub ? `<span class="stat-sub">${sub}</span>` : ''}</${href ? 'a' : 'div'}>`;
}

function heatmapCard(days, stats) {
  const h = heatmapWeeks(days, 26);
  const cells = h.weeks.flatMap((col) => col.map((c) => c.future
    ? '<i class="hm-cell future"></i>'
    : `<${c.count ? 'a' : 'i'} class="hm-cell lv-${heatLevel(c.count)}${c.date === todayKey() ? ' is-today' : ''}"${c.count ? ` href="#/day/${c.date}"` : ''} title="${c.date} ${esc(c.weekday)} · ${c.count} 条"></${c.count ? 'a' : 'i'}>`)).join('');
  const months = h.months.map((m) => `<span style="grid-column:${m.col + 1} / span 4">${m.label}</span>`).join('');
  const dayLabels = ['一', '', '三', '', '五', '', '日'].map((d) => `<span>${d}</span>`).join('');
  const seg = DOM_KEYS.filter((k) => stats.domains[k])
    .map((k) => `<i class="seg dom-${k}" style="flex:${stats.domains[k]}" title="${DOM_NAME[k]} ${stats.domains[k]} 条"></i>`).join('');
  const legend = DOM_KEYS.filter((k) => stats.domains[k])
    .map((k) => `<span class="lg"><i class="sw dom-${k}"></i>${DOM_NAME[k]}<b>${stats.domains[k]}</b></span>`).join('');
  return `<section class="card heat-card">
    <div class="card-head"><h2>记录情况</h2><span class="card-sub">近 26 周</span></div>
    <div class="heat-wrap">
      <div class="heatmap">
        <div class="hm-months">${months}</div>
        <div class="hm-body">
          <div class="hm-days">${dayLabels}</div>
          <div class="hm-grid">${cells}</div>
        </div>
        <div class="hm-legend"><span>少</span>${[0, 1, 2, 3, 4].map((n) => `<i class="hm-cell lv-${n}"></i>`).join('')}<span>多</span></div>
      </div>
      ${stats.entries ? `<div class="heat-side"><div class="learn-k">归属分布 · 共 ${stats.entries} 条</div><div class="split">${seg}</div><div class="split-legend">${legend}</div></div>` : ''}
    </div>
  </section>`;
}

function recentCard(days, limit = 6) {
  const rows = recentEntries(days, limit);
  const groups = [];
  for (const e of rows) {
    let g = groups[groups.length - 1];
    if (!g || g.date !== e.date) {
      g = { date: e.date, weekday: e.weekday, total: days.find((d) => d.date === e.date)?.entries.length || 0, items: [] };
      groups.push(g);
    }
    g.items.push(e);
  }
  const html = groups.map((g) => `<div class="recent-group">
      <div class="recent-day"><a href="#/day/${g.date}">${shortDate(g.date)} ${esc(g.weekday)}</a><span>共 ${g.total} 条</span></div>
      <ul class="recent">${g.items.map((e) => `<li>
        <span class="time${e.time ? '' : ' empty'}">${esc(e.time)}</span>
        <span class="dom-dot dom-${e.domain}" title="${DOM_NAME[e.domain] || '未分类'}"></span>
        <span class="recent-text">${inline(stripTags(e.text))}</span>
      </li>`).join('')}</ul>
    </div>`).join('');
  return `<section class="card">
    <div class="card-head"><h2>最近记录</h2><a href="#/timeline">时间线 →</a></div>
    ${rows.length ? html : '<div class="empty">还没有记录</div>'}
  </section>`;
}

// 待做：进行中/未开始任务里还没勾的子任务，按任务分组；流水里不记待办
function nextCard(tasks) {
  const groups = tasks.filter(isActiveTask)
    .map((t) => ({ task: t, items: t.next || [] }))
    .filter((g) => g.items.length);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const list = groups.map((g) => {
    const shown = g.items.slice(0, 3);
    const more = g.items.length - shown.length;
    return `<div class="todo-group">
      <a class="todo-group-head" href="${linkToFile(g.task.path)}">
        ${g.task.id ? copyChip(g.task.id) : ''}<span class="todo-group-title">${esc(g.task.title)}</span><b>${g.items.length}</b>
      </a>
      <ul class="todo-list">${shown.map((x) => `<li><a href="${linkToFile(g.task.path)}">
          <span class="todo-box"></span>
          <span class="todo-text">${x.parent ? `<span class="todo-parent">${safeInline(x.parent)} ›</span> ` : ''}${safeInline(x.text)}</span>
        </a></li>`).join('')}</ul>
      ${more ? `<div class="todo-more">还有 ${more} 项，见<a href="${linkToFile(g.task.path)}">任务</a></div>` : ''}
    </div>`;
  }).join('');
  return `<section class="card">
    <div class="card-head"><h2>待做</h2><span class="card-sub">${total ? `${total} 项 · ${groups.length} 个任务` : ''}</span></div>
    ${total ? list : '<div class="empty">任务里没有待做的子任务</div>'}
  </section>`;
}

function learnRow(x) {
  const pr = x.progress || {};
  const { done = 0, total = 0 } = pr;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const road = !!pr.steps;
  return `<a class="learn-row" href="${linkToFile(x.path)}"${road ? ` title="${roadmapTip(pr)}"` : ''}>
      <span class="learn-line"><span class="learn-title">${esc(x.title)}</span>
        ${road ? `<span class="meter-num">${roadmapNum(pr)}</span>` : total ? `<span class="meter-num">${done}/${total}</span>` : '<span class="learn-open">查看</span>'}</span>
      ${road ? roadmapMeter(pr) : total ? `<span class="meter"><i style="width:${pct}%"></i></span>` : ''}
    </a>`;
}

function learningCard(learn) {
  const weekly = learn.weekly
    ? `<div class="learn-block">
        <div class="learn-k">本周计划 ${learn.weekly.status ? issueStatus(learn.weekly.status) : ''}</div>
        ${learnRow(learn.weekly)}
      </div>` : '';
  const roadmaps = learn.roadmaps.length
    ? `<div class="learn-block"><div class="learn-k">学习路线</div>${learn.roadmaps.map(learnRow).join('')}</div>` : '';
  const notes = learn.notes.length
    ? `<div class="learn-foot">笔记 ${learn.notes.length} 篇 · 最新 <a href="${linkToFile(learn.notes[0].path)}">${esc(learn.notes[0].title)}</a></div>` : '';
  const body = weekly + roadmaps + notes;
  return `<section class="card">
    <div class="card-head"><h2>学习</h2><a href="${linkToFile('learning/plan.md')}">学习计划 →</a></div>
    ${body || '<div class="empty">还没有学习计划</div>'}
  </section>`;
}

function issuesCard(issues) {
  const open = issues.filter((x) => x.status === '进行中');
  const done = issues.length - open.length;
  const rows = issues.slice()
    .sort((a, b) => (a.status === '进行中' ? 0 : 1) - (b.status === '进行中' ? 0 : 1))
    .slice(0, 4)
    .map((x) => `<a class="issue-row" href="${linkToFile(x.path)}">
      ${issueStatus(x.status)}
      <span class="issue-title">${esc(x.title)}</span>
      <span class="issue-date">${esc(x.date)}</span>
    </a>`).join('');
  const sub = issues.length ? `${open.length} 个进行中${done ? ` · ${done} 个已归档` : ''}` : '';
  return `<section class="card">
    <div class="card-head"><h2>问题</h2><span class="card-sub">${sub}</span></div>
    ${issues.length ? rows : '<div class="empty">还没有单独记录的问题</div>'}
  </section>`;
}

function renderOverview() {
  const { days, issues, learning, tasks = [] } = state.tree;
  const s = summarize(state.tree);
  const learn = learningOverview(learning);
  const today = days.find((d) => d.date === todayKey());
  const todayLine = today ? `今天 ${today.entries.length} 条` : '今天还没有记录';

  const now = new Date();
  const hour = now.getHours();
  const hello = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  const wk = '日一二三四五六'[now.getDay()];
  setHead(`<h1>${hello}</h1><p class="sub">${now.getMonth() + 1}月${now.getDate()}日 周${wk} · ${s.days
    ? todayLine
    : '还没有记录，跟 Claude 说说今天做了什么'}</p>`);

  $('#content').innerHTML = `<div class="dash">
    <div class="stats">
      ${stat('记录', `${s.days}<small>天</small> <span class="stat-sep">·</span> ${s.entries}<small>条</small>`, s.latest ? `最近 ${shortDate(s.latest)}` : '', '#/timeline')}
      ${stat('进行中任务', s.activeTasks, s.tasks ? `共 ${s.tasks} 个 · 子任务 ${s.subDone}/${s.subTotal}` : '', '#/tasks')}
      ${stat('待做子任务', s.openSubtasks, s.openSubtasks ? '来自进行中的任务' : '', '#/tasks')}
      ${stat('进行中问题', s.openIssues, s.issues ? `共 ${s.issues} 个` : '', '#/issues')}
    </div>
    ${s.untagged ? `<div class="dash-warn">${s.untagged} 条记录没写归属标签（#work / #study / #meta / #personal），不会进汇报。<a href="#/timeline">去看看</a></div>` : ''}
    ${tasksBoard(tasks)}
    <div class="dash-pair">
      ${nextCard(tasks)}
      ${recentCard(days, 5)}
    </div>
    <div class="dash-pair${issues.length ? '' : ' single'}">
      ${learningCard(learn)}
      ${issues.length ? issuesCard(issues) : ''}
    </div>
    ${heatmapCard(days, s)}
  </div>`;
}

function hostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; }
}

function metaHtml(meta) {
  const show = (v, how) => {
    const list = Array.isArray(v) ? v : [v];
    if (how === 'type') return esc(TYPE_LABEL[v] || v);
    if (how === 'time') return `<time>${esc(v)}</time>`;
    // 任务编号等：显示成可点击复制的标签
    if (how === 'copy') return copyChip(v);
    // 外部链接显示站点名
    if (how === 'url') return list.map((x) => inline(`[${hostOf(x)}](${x})`)).join(' ');
    return list.map(esc).join(' · ');
  };
  const present = META_FIELDS
    .filter(([k]) => meta[k] !== undefined && meta[k] !== '' && !(Array.isArray(meta[k]) && !meta[k].length));
  const itemHtml = ([k, label, how]) =>
    `<span class="meta-item"><span class="meta-k">${label}</span>${show(meta[k], how)}</span>`;
  const key = present.filter((f) => f[3]).map(itemHtml).join('');
  const rest = present.filter((f) => !f[3]).map(itemHtml).join('');
  if (!key && !rest) return '';
  // 非关键信息默认收起，点"更多"展开
  const more = rest ? `<details class="meta-more"><summary>更多</summary><span class="meta-rest">${rest}</span></details>` : '';
  return `<div class="sub meta">${key}${more}</div>`;
}

// ---------- 路由 ----------
async function render() {
  const hash = decodeURI(location.hash || '#/');
  if (hash.startsWith('#/day/')) {
    state.view = { name: 'day', date: hash.slice(6) };
  } else if (hash.startsWith('#/file/')) {
    state.view = { name: 'file', path: hash.slice(7) };
  } else if (hash.startsWith('#/tasks')) {
    state.view = { name: 'tasks' };
  } else if (hash.startsWith('#/days')) {
    state.view = { name: 'days' };
  } else if (hash.startsWith('#/issues')) {
    state.view = { name: 'issues' };
  } else if (hash.startsWith('#/learning')) {
    state.view = { name: 'learning' };
  } else if (hash.startsWith('#/reports')) {
    state.view = { name: 'reports' };
  } else if (hash.startsWith('#/timeline')) {
    state.view = { name: 'timeline' };
  } else {
    state.view = { name: 'overview' };
  }
  renderNav();
  renderScopeBar();
  renderTagBar();
  document.body.classList.toggle('has-filter', isFiltering());
  document.body.classList.toggle('overview', state.view.name === 'overview');
  // 搜索和筛选只在看流水条目时显示：时间线、某天的流水页签；标题栏始终显示
  $('#topbar').classList.toggle('flow', showsFlow());

  const navigated = navPending;
  navPending = false;
  $('#content').classList.remove('enter');
  if (state.view.name === 'day') await renderDay(state.view.date);
  else if (state.view.name === 'file') await renderFile(state.view.path);
  else if (state.view.name === 'timeline') renderTimeline();
  else if (state.view.name === 'tasks') renderTasks();
  else if (state.view.name === 'days') renderDays();
  else if (state.view.name === 'issues') renderIssues();
  else if (state.view.name === 'learning') renderLearning();
  else if (state.view.name === 'reports') renderReports();
  else renderOverview();
  // 换页回到顶部并重播入场动画；筛选、轮询刷新保持原位
  if (navigated) {
    window.scrollTo({ top: 0, behavior: 'instant' });
    const c = $('#content');
    void c.offsetWidth;
    c.classList.add('enter');
  }
  document.title = `${pageTitle()} · 工作日志`;
  enhance();
}

let navPending = false;
const pageTitle = () => ($('#pagehead h1')?.textContent || '').trim() || '工作日志';

// 渲染后的增强：搜索词高亮、代码复制按钮、标题锚点与右侧目录
function enhance() {
  const root = $('#content');
  if (state.query && showsFlow()) {
    const q = state.query.toLowerCase();
    for (const el of root.querySelectorAll('.entry-text')) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      for (const n of nodes) {
        const i = n.nodeValue.toLowerCase().indexOf(q);
        if (i < 0) continue;
        const mid = n.splitText(i);
        mid.splitText(q.length);
        const m = document.createElement('mark');
        m.className = 'hit';
        mid.replaceWith(m);
        m.append(mid);
      }
    }
  }
  for (const pre of root.querySelectorAll('pre.code')) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'copy-code';
    b.textContent = '复制';
    b.addEventListener('click', () => copyText(pre.querySelector('code')?.textContent ?? pre.textContent, '已复制代码'));
    pre.append(b);
  }
  buildToc();
}

let tocSpy = null;
function buildToc() {
  const toc = $('#toc');
  const heads = [...document.querySelectorAll('#content .md :is(h2, h3)')].filter((h) => !h.closest('details.raw'));
  const body = document.body;
  if (tocSpy) { window.removeEventListener('scroll', tocSpy); tocSpy = null; }
  if (heads.length < 3 || ['overview', 'timeline'].includes(state.view.name)) {
    toc.hidden = true;
    body.classList.remove('has-toc');
    return;
  }
  heads.forEach((h, i) => {
    h.id = h.id || `sec-${i}`;
    const a = document.createElement('a');
    a.className = 'anchor';
    a.href = `#${h.id}`;
    a.setAttribute('aria-hidden', 'true');
    a.textContent = '#';
    a.addEventListener('click', (e) => { e.preventDefault(); h.scrollIntoView({ block: 'start' }); });
    h.prepend(a);
  });
  toc.innerHTML = `<h2>本页目录</h2>${heads.map((h) => `<a class="${h.tagName === 'H3' ? 'l3' : 'l2'}" href="#${h.id}" data-for="${h.id}">${esc(h.textContent.replace(/^#/, ''))}</a>`).join('')}`;
  toc.hidden = false;
  body.classList.add('has-toc');
  toc.onclick = (e) => {
    const a = e.target.closest('a[data-for]');
    if (!a) return;
    e.preventDefault();
    document.getElementById(a.dataset.for)?.scrollIntoView({ block: 'start' });
  };
  tocSpy = () => {
    const line = (parseInt(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h')) || 96) + 40;
    let cur = heads[0];
    for (const h of heads) if (h.getBoundingClientRect().top <= line) cur = h;
    for (const a of toc.querySelectorAll('a')) a.classList.toggle('on', a.dataset.for === cur.id);
  };
  window.addEventListener('scroll', tocSpy, { passive: true });
  tocSpy();
}

// ---------- 事件 ----------
// 可复制的小标签（任务编号）：写剪贴板 + 底部提示；放在链接里时只复制、不跳转
async function copyText(text, msg) {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.append(ta);
    ta.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
  }
  flashCopy(ok ? (msg || `已复制 ${text}`) : '复制失败，请手动选择');
}

let toastEl;
function flashCopy(msg) {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.className = 'toast';
    document.body.append(toastEl);
  }
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(flashCopy.timer);
  flashCopy.timer = setTimeout(() => toastEl.classList.remove('show'), 1500);
}

// ---------- 图片放大：笔记里的图点一下在原位置放大看，不新开标签页 ----------
const lightbox = $('#lightbox');
const lightboxImg = $('#lightbox-img');
let zoomTrigger = null;
function openLightbox(src, alt, trigger) {
  zoomTrigger = trigger || null;
  lightboxImg.src = src;
  lightboxImg.alt = alt || '';
  lightbox.hidden = false;
  document.body.classList.add('zoomed');
  lightbox.querySelector('.lightbox-close').focus();
}
function closeLightbox() {
  if (lightbox.hidden) return;
  lightbox.hidden = true;
  document.body.classList.remove('zoomed');
  lightboxImg.removeAttribute('src');
  zoomTrigger?.focus();
  zoomTrigger = null;
}
document.addEventListener('click', (e) => {
  const zoom = e.target.closest?.('[data-zoom]');
  if (zoom) {
    e.preventDefault();
    openLightbox(zoom.dataset.zoom, zoom.querySelector('img')?.alt, zoom);
    return;
  }
  if (e.target === lightbox || e.target === lightboxImg || e.target.closest?.('.lightbox-close')) closeLightbox();
});

// 复制标签用捕获阶段统一处理：先于各容器的链接跳转逻辑拦下，只复制不跳转；
// 这样侧栏、内容区、标题下的编号都能用一套逻辑
document.addEventListener('click', (e) => {
  const chip = e.target.closest?.('[data-copy]');
  if (!chip) return;
  e.preventDefault();
  e.stopPropagation();
  copyText(chip.dataset.copy);
}, true);

$('#nav').addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (!a) return;
  e.preventDefault();
  if (location.hash === a.getAttribute('href') || (a.getAttribute('href') === '#/' && !location.hash)) { navPending = true; render(); }
  else location.hash = a.getAttribute('href');
});

$('#scopes').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.scope = b.dataset.scope;
  render();
});

// 日志页：日历 / 列表切换，选择记在 localStorage
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-days-view]');
  if (!b) return;
  const v = b.dataset.daysView;
  if (v === state.daysView) return;
  state.daysView = v;
  try { localStorage.setItem('log-days-view', v); } catch {}
  renderDays();
});

// 日志页：按月切换，只能在本月与最早有记录的月份之间走
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-month-step]');
  if (!b || b.disabled) return;
  const today = todayKey();
  const todayMonth = today.slice(0, 7);
  const months = [...new Set([...state.tree.days.map((d) => d.date.slice(0, 7)), todayMonth])].sort();
  const first = months[0];
  const last = months[months.length - 1];
  let month = state.daysMonth || todayMonth;
  if (month < first) month = first;
  if (month > last) month = last;
  const step = Number(b.dataset.monthStep);
  const next = step === 0 ? todayMonth : shiftMonth(month, step);
  if (next === month || next < first || next > last) return;
  state.daysMonth = next;
  renderDays();
});

$('#tags').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.clear) state.selected.clear();
  else {
    const t = b.dataset.tag;
    state.selected.has(t) ? state.selected.delete(t) : state.selected.add(t);
  }
  render();
});

$('#content').addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (a && a.getAttribute('href')?.startsWith('#')) {
    e.preventDefault();
    location.hash = a.getAttribute('href');
  }
  const tabBtn = e.target.closest('[data-daytab]');
  if (tabBtn && !tabBtn.disabled) {
    state.dayTab = tabBtn.dataset.daytab;
    render();
    return;
  }
  const taskTabBtn = e.target.closest('[data-tasktab]');
  if (taskTabBtn) {
    state.taskTab = taskTabBtn.dataset.tasktab;
    render();
    return;
  }
  const tag = e.target.closest('.tag');
  if (tag && tag.dataset.tag) {
    state.selected = new Set([tag.dataset.tag]);
    state.query = '';
    $('#search').value = '';
    render();
  }
});

$('#search').addEventListener('input', (e) => {
  state.query = e.target.value.trim();
  scheduleRender();
});

document.addEventListener('keydown', (e) => {
  // 键盘也能复制（标签是 role=button）
  const chip = e.target.closest?.('[data-copy]');
  if (chip && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    copyText(chip.dataset.copy);
    return;
  }
  if (e.key === '/' && $('#topbar').classList.contains('flow') && document.activeElement !== $('#search')) {
    e.preventDefault();
    $('#search').focus();
  }
  if (e.key === 'Escape' && document.activeElement === $('#search')) {
    $('#search').value = '';
    state.query = '';
    $('#search').blur();
    render();
  }
});

$('#refresh').addEventListener('click', async () => {
  const b = $('#refresh');
  b.classList.add('spin');
  await load();
  await render();
  setTimeout(() => b.classList.remove('spin'), 700);
});

let timer;
function scheduleRender() {
  clearTimeout(timer);
  timer = setTimeout(render, 120);
}

window.addEventListener('hashchange', () => { navPending = true; closeNav(); render(); });

// 文件变化后自动刷新（写日志时页面不用手动刷）
async function poll() {
  if (document.hidden) return;
  try {
    const r = await fetch('/api/rev');
    const { rev } = await r.json();
    if (rev && rev !== state.rev) {
      const y = window.scrollY;
      await load();
      await render();
      window.scrollTo(0, y);
    }
  } catch { /* 服务没起来，忽略 */ }
}
setInterval(poll, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

// ---------- 外壳：图标、主题、抽屉、回到顶部 ----------
$('#refresh').innerHTML = icon('refresh');
$('#menu').innerHTML = icon('menu');
$('.pt-ico').outerHTML = icon('search');
$('#to-top').innerHTML = icon('up');

const effectiveTheme = () => document.documentElement.dataset.theme
  || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
function paintThemeBtn() {
  const dark = effectiveTheme() === 'dark';
  $('#theme').innerHTML = `${icon(dark ? 'sun' : 'moon')}<span>${dark ? '浅色' : '深色'}</span>`;
  $('#theme').title = dark ? '切换到浅色' : '切换到深色';
}
$('#theme').addEventListener('click', () => {
  const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('log-theme', next); } catch { /* 隐私模式忽略 */ }
  paintThemeBtn();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paintThemeBtn);
paintThemeBtn();

const closeNav = () => document.body.classList.remove('nav-open');
$('#menu').addEventListener('click', () => document.body.classList.add('nav-open'));
$('#scrim').addEventListener('click', closeNav);
$('#scrim').hidden = false;

const toTop = $('#to-top');
toTop.hidden = false;
toTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
function onScroll() {
  $('#topbar').classList.toggle('stuck', window.scrollY > 8);
  toTop.classList.toggle('show', window.scrollY > 600);
}
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

// ---------- 全局搜索 / 跳转（Ctrl+K） ----------
const palette = { open: false, items: [], sel: 0 };

function paletteIndex() {
  const { days, issues, learning, reports = [], tasks = [] } = state.tree;
  const pages = [
    ['overview', '概览', '#/'], ['timeline', '时间线', '#/timeline'], ['days', '日志', '#/days'],
    ['reports', '总结', '#/reports'],
    ['tasks', '任务', '#/tasks'], ['issues', '问题', '#/issues'], ['learning', '学习', '#/learning'],
  ];
  return [
    ...pages.map(([ic, title, href]) => ({ group: '页面', ic, title, href, hay: title })),
    ...tasks.map((t) => ({ group: '任务', ic: 'tasks', title: `${t.id ? `${t.id} ` : ''}${t.title}`, hint: t.status, href: linkToFile(t.path), hay: `${t.id || ''} ${t.title} ${t.project || ''}` })),
    ...issues.map((x) => ({ group: '问题', ic: 'issues', title: x.title, hint: x.status, href: linkToFile(x.path), hay: x.title })),
    ...learning.map((x) => ({ group: '学习', ic: 'learning', title: x.title, hint: x.group || '笔记', href: linkToFile(x.path), hay: x.title })),
    ...reports.map((x) => ({ group: '总结', ic: 'reports', title: x.title, hint: x.key, href: linkToFile(x.path), hay: `${x.title} ${x.key}` })),
    ...days.map((d) => ({ group: '日志', ic: 'days', title: `${d.date} ${d.weekday}`, hint: `${d.entries.length} 条`, href: `#/day/${d.date}`, hay: `${d.date} ${d.weekday} ${fmtDate(d.date)}` })),
  ];
}

function paletteSearch(q) {
  const query = q.trim().toLowerCase();
  const all = paletteIndex();
  if (!query) {
    const shortcuts = all.filter((i) => i.group === '页面');
    const recentDays = all.filter((i) => i.group === '日志').slice(0, 4);
    const activeTasks = all.filter((i) => i.group === '任务' && i.hint === '进行中').slice(0, 4);
    return [...shortcuts, ...activeTasks, ...recentDays];
  }
  const terms = query.split(/\s+/);
  const scored = [];
  for (const it of all) {
    const hay = it.hay.toLowerCase();
    if (!terms.every((t) => hay.includes(t))) continue;
    const title = it.title.toLowerCase();
    const score = (title.startsWith(terms[0]) ? 0 : title.includes(terms[0]) ? 1 : 2) + (it.group === '页面' ? -1 : 0);
    scored.push({ it, score });
  }
  scored.sort((a, b) => a.score - b.score);
  const out = scored.slice(0, 14).map((x) => x.it);
  // 流水内容：至少两个字符才搜，避免一个字母刷出一屏
  if (query.length >= 2) {
    let n = 0;
    for (const d of state.tree.days) {
      for (const e of d.entries) {
        if (!`${e.text}`.toLowerCase().includes(query)) continue;
        out.push({ group: '流水', ic: 'entry', title: stripTags(e.text).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') || e.text, hint: `${shortDate(d.date)} ${e.time || ''}`.trim(), href: `#/day/${d.date}` });
        if (++n >= 8) break;
      }
      if (n >= 8) break;
    }
  }
  return out;
}

function paintPalette() {
  const list = $('#palette-list');
  if (!palette.items.length) {
    list.innerHTML = '<li class="pl-empty">没有匹配的内容</li>';
    return;
  }
  let last = '';
  list.innerHTML = palette.items.map((it, i) => {
    const head = it.group !== last ? `<li class="pl-group" role="presentation">${esc(it.group)}</li>` : '';
    last = it.group;
    return `${head}<li class="pl-item${i === palette.sel ? ' sel' : ''}" role="option" data-i="${i}">${icon(it.ic)}<span class="pl-title">${esc(it.title)}</span>${it.hint ? `<span class="pl-hint">${esc(it.hint)}</span>` : ''}</li>`;
  }).join('');
  list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
}

function openPalette() {
  if (!state.tree) return;
  palette.open = true;
  $('#helpbox').hidden = true;
  $('#palette').hidden = false;
  $('#palette-input').value = '';
  palette.items = paletteSearch('');
  palette.sel = 0;
  paintPalette();
  $('#palette-input').focus();
}
function closePalette() {
  palette.open = false;
  $('#palette').hidden = true;
}
function goPalette(i) {
  const it = palette.items[i];
  if (!it) return;
  closePalette();
  if (location.hash === it.href) { navPending = true; render(); } else location.hash = it.href;
}

$('#open-palette').addEventListener('click', () => { closeNav(); openPalette(); });
$('#palette-input').addEventListener('input', (e) => {
  palette.items = paletteSearch(e.target.value);
  palette.sel = 0;
  paintPalette();
});
$('#palette-input').addEventListener('keydown', (e) => {
  const n = palette.items.length;
  if (e.key === 'ArrowDown') { e.preventDefault(); palette.sel = n ? (palette.sel + 1) % n : 0; paintPalette(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); palette.sel = n ? (palette.sel - 1 + n) % n : 0; paintPalette(); }
  else if (e.key === 'Enter') { e.preventDefault(); goPalette(palette.sel); }
});
$('#palette-list').addEventListener('click', (e) => {
  const li = e.target.closest('.pl-item');
  if (li) goPalette(Number(li.dataset.i));
});
$('#palette-list').addEventListener('mousemove', (e) => {
  const li = e.target.closest('.pl-item');
  if (li && Number(li.dataset.i) !== palette.sel) {
    palette.sel = Number(li.dataset.i);
    $('#palette-list').querySelector('.sel')?.classList.remove('sel');
    li.classList.add('sel');
  }
});
for (const id of ['palette', 'helpbox']) {
  $(`#${id}`).addEventListener('mousedown', (e) => { if (e.target.id === id) $(`#${id}`).hidden = true, palette.open = false; });
}
$('#help').addEventListener('click', () => { closeNav(); $('#helpbox').hidden = false; });

// ---------- 全局快捷键 ----------
const GO = { o: '#/', t: '#/timeline', d: '#/days', k: '#/tasks', i: '#/issues', l: '#/learning', r: '#/reports' };
let gPending = 0;
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    palette.open ? closePalette() : openPalette();
    return;
  }
  if (e.key === 'Escape') {
    if (!lightbox.hidden) { closeLightbox(); return; }
    if (palette.open) { closePalette(); return; }
    if (!$('#helpbox').hidden) { $('#helpbox').hidden = true; return; }
    if (document.body.classList.contains('nav-open')) { closeNav(); return; }
  }
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === '?') { $('#helpbox').hidden = false; return; }
  if (gPending && Date.now() - gPending < 1200 && GO[e.key]) {
    gPending = 0;
    location.hash = GO[e.key];
    return;
  }
  gPending = e.key === 'g' ? Date.now() : 0;
  if ((e.key === '[' || e.key === ']') && state.view.name === 'day') {
    const i = state.tree.days.findIndex((d) => d.date === state.view.date);
    const to = state.tree.days[e.key === '[' ? i + 1 : i - 1];
    if (to) location.hash = `#/day/${to.date}`;
  }
});

(async function start() {
  navPending = true;
  await load();
  await render();
})();

// 吸顶栏高度随标题/筛选行变化，同步给 CSS，供时间线日期头、锚点跳转让位
new ResizeObserver(([e]) => {
  document.documentElement.style.setProperty('--topbar-h', `${Math.ceil(e.borderBoxSize[0].blockSize)}px`);
}).observe($('#topbar'));
