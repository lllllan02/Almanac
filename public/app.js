import { mdToHtml, inline, esc } from '/md.js';
import { depthClass } from '/entry.js';
import { splitFrontMatter, docTitle, stripLeadingTitle, META_FIELDS, TYPE_LABEL } from '/meta.js';

const TAG_LABEL = {
  done: '完成', bug: '问题', decision: '决定', meeting: '沟通', learn: '学习',
  todo: '待办', help: '互助', risk: '风险', idea: '想法', misc: '其他', research: '调研',
};
const KNOWN = Object.keys(TAG_LABEL);

// 归属：work 工作 / study 学习 / meta 本项目 / other 未分类（不进汇报）
const SCOPES = [
  { key: 'all', label: '全部' },
  { key: 'work', label: '工作' },
  { key: 'study', label: '学习' },
  { key: 'meta', label: '本项目' },
  { key: 'other', label: '未分类' },
];
const SCOPE_TAGS = ['work', 'study', 'meta'];
const DOM_NAME = { work: '工作', study: '学习', meta: '本项目', other: '未分类' };

const $ = (s) => document.querySelector(s);
const state = { tree: null, rev: '', selected: new Set(), query: '', scope: 'all', view: { name: 'timeline' }, dayTab: 'summary' };

const tagClass = (t) => (KNOWN.includes(t) ? `t-${t}` : 't-other');
const tagChip = (t) => `<span class="tag ${tagClass(t)}">${TAG_LABEL[t] || t}</span>`;

const fmtDate = (d) => {
  const [, m, day] = d.split('-');
  return `${Number(m)}月${Number(day)}日`;
};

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
function renderNav() {
  const { days, issues, learning, reports } = state.tree;
  const cur = state.view;
  const item = (label, href, meta = '', active = false) =>
    `<a class="nav-item${active ? ' active' : ''}" href="${href}"><span class="nav-label">${esc(label)}</span><span class="nav-meta">${esc(meta)}</span></a>`;

  let html = item('时间线', '#/', `${days.length} 天`, cur.name === 'timeline');
  html += `<div class="nav-group">日志</div>`;
  html += days.map((d) => item(`${fmtDate(d.date)} ${d.weekday}`, `#/day/${d.date}`, `${d.entries.length}`, cur.name === 'day' && cur.date === d.date)).join('')
    || '<div class="empty">还没有记录</div>';

  if (issues.length) {
    html += `<div class="nav-group">问题</div>`;
    html += issues.map((x) => item(x.title, linkToFile(x.path), x.status, cur.name === 'file' && cur.path === x.path)).join('');
  }
  // 学习分两类：计划（主线 / 周计划 / 路线）和笔记（按主题）
  for (const [kind, label] of [['plan', '学习计划'], ['note', '学习笔记']]) {
    const list = learning.filter((x) => x.kind === kind);
    if (!list.length) continue;
    html += `<div class="nav-group">${label}</div>`;
    html += list.map((x) => item(x.title, linkToFile(x.path), x.group, cur.name === 'file' && cur.path === x.path)).join('');
  }
  if (reports.length) {
    html += `<div class="nav-group">汇报</div>`;
    html += reports.map((x) => item(x.title, linkToFile(x.path), '', cur.name === 'file' && cur.path === x.path)).join('');
  }
  $('#nav').innerHTML = html;
}

function renderTagBar() {
  const counts = state.tree.tagCounts;
  const tags = [...new Set([...Object.keys(counts), ...state.selected])]
    .filter((t) => !SCOPE_TAGS.includes(t))
    .sort((a, b) => (counts[b] || 0) - (counts[a] || 0));
  const chip = (t) => {
    const on = state.selected.has(t);
    return `<button class="chip ${tagClass(t)}${on ? ' on' : ''}" data-tag="${esc(t)}">${TAG_LABEL[t] || t}<b>${counts[t] || 0}</b></button>`;
  };
  const extra = [
    counts.todo ? `<button class="chip t-todo${state.selected.has('__open') ? ' on' : ''}" data-tag="__open">未完成待办<b>${state.tree.openTodos.length}</b></button>` : '',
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
  const counts = state.tree.domainCounts || {};
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  $('#scopes').innerHTML = SCOPES.map((s) => {
    const n = s.key === 'all' ? total : (counts[s.key] || 0);
    return `<button class="chip scope${state.scope === s.key ? ' on' : ''}" data-scope="${s.key}">${s.label}<b>${n}</b></button>`;
  }).join('');
}

function matches(e, date) {
  if (state.scope !== 'all' && e.domain !== state.scope) return false;
  if (state.selected.has('__open')) {
    if (!(e.tags.includes('todo') && e.checkbox !== true)) return false;
  }
  const sel = [...state.selected].filter((t) => t !== '__open');
  if (sel.length && !sel.some((t) => e.tags.includes(t))) return false;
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
      <div class="day-head"><a href="#/day/${d.date}">${d.date} ${d.weekday}</a><span>${rows.length} 条</span></div>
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
    <a href="#/" class="to-timeline">时间线</a>
    ${prev ? `<a href="#/day/${prev.date}">${fmtDate(prev.date)} →</a>` : '<span></span>'}</div>`;

  if (!day) {
    setHead(`<h1>${esc(date)}</h1>`);
    $('#content').innerHTML = nav + `<div class="empty">没有 ${esc(date)} 的记录</div>`;
    return;
  }
  const data = await fileView(day.path);
  const rows = day.entries.filter((e) => matches(e, day.date));
  const filtering = isFiltering();
  // 整理：用户要求时才写的工作/其他整理；流水：按时间的原始记录。筛选只作用于流水，筛选时直接看流水
  const tab = dayTabOf(day);
  const tabs = `<div class="daytabs">
    <button data-daytab="summary" class="${tab === 'summary' ? 'on' : ''}"${day.summary ? '' : ' disabled title="当天还没有整理"'}>整理</button>
    <button data-daytab="flow" class="${tab === 'flow' ? 'on' : ''}">流水 <b>${rows.length}</b></button></div>`;

  setHead(`<h1>${day.date} <span class="weekday">${esc(day.weekday)}</span></h1>
    <p class="sub">${day.entries.length} 条记录${filtering ? ` · 筛出 ${rows.length} 条` : ''}</p>`);
  $('#content').innerHTML = nav + `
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
  setHead(`<h1>${esc(title)}</h1>${metaHtml(meta)}`);
  $('#content').innerHTML = `
    <article class="md">${mdToHtml(stripLeadingTitle(body, title))}</article>`;
}

function hostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; }
}

function metaHtml(meta) {
  const show = (v, how) => {
    const list = Array.isArray(v) ? v : [v];
    if (how === 'type') return esc(TYPE_LABEL[v] || v);
    if (how === 'time') return `<time>${esc(v)}</time>`;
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
  } else {
    state.view = { name: 'timeline' };
  }
  renderNav();
  renderScopeBar();
  renderTagBar();
  document.body.classList.toggle('has-filter', isFiltering());
  // 搜索和筛选只在看流水条目时显示：时间线、某天的流水页签；标题栏始终显示
  $('#topbar').classList.toggle('flow', showsFlow());

  if (state.view.name === 'day') await renderDay(state.view.date);
  else if (state.view.name === 'file') await renderFile(state.view.path);
  else renderTimeline();
}

// ---------- 事件 ----------
$('#nav').addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (a) { e.preventDefault(); location.hash = a.getAttribute('href'); }
});

$('#scopes').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.scope = b.dataset.scope;
  render();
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
  await load();
  await render();
});

let timer;
function scheduleRender() {
  clearTimeout(timer);
  timer = setTimeout(render, 120);
}

window.addEventListener('hashchange', render);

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

(async function start() {
  await load();
  await render();
})();

// 吸顶栏高度随标题/筛选行变化，同步给 CSS，供时间线日期头、锚点跳转让位
new ResizeObserver(([e]) => {
  document.documentElement.style.setProperty('--topbar-h', `${Math.ceil(e.borderBoxSize[0].blockSize)}px`);
}).observe($('#topbar'));
