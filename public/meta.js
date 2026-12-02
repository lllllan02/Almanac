// 文档元数据：开头的 YAML front matter（只支持用到的子集），浏览器和 node 共用。
//
//   ---
//   title: CMDB 与配置管理：学习路线
//   type: roadmap
//   tags: [cmdb, 配置审计]
//   ---
//
// 支持：key: value、[a, b] 行内数组、首尾引号、# 开头的注释行。不支持嵌套和多行值。

export function splitFrontMatter(md) {
  const text = String(md || '');
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  for (const raw of m[1].split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf(':');
    if (i <= 0) continue;
    meta[line.slice(0, i).trim()] = parseValue(line.slice(i + 1).trim());
  }
  return { meta, body: text.slice(m[0].length) };
}

function unquote(s) {
  return /^(['"]).*\1$/.test(s) ? s.slice(1, -1) : s;
}

function parseValue(v) {
  if (v.startsWith('[') && v.endsWith(']')) {
    return v.slice(1, -1).split(',').map((x) => unquote(x.trim())).filter(Boolean);
  }
  return unquote(v);
}

// 标题优先取元数据 title，其次正文第一个一级标题，最后才用文件名
export function docTitle(meta, body, fallback = '') {
  if (meta && meta.title) return String(meta.title).trim();
  const h1 = String(body || '').match(/^#\s+(.+)$/m);
  return (h1 ? h1[1] : fallback.replace(/\.md$/, '')).trim();
}

// 正文开头如果还有和标题相同的一级标题，渲染时去掉，避免页面上标题出现两次
export function stripLeadingTitle(body, title) {
  const m = String(body || '').match(/^\s*#\s+(.+)\r?\n?/);
  return m && m[1].trim() === title ? body.slice(m[0].length) : body;
}

export const TYPE_LABEL = {
  plan: '学习主线', weekly: '周计划', roadmap: '学习路线', note: '学习笔记', issue: '问题', report: '总结', task: '工作任务',
};

// 页头展示哪些字段：[字段, 名称, 展示方式, 是否关键]
// 关键字段直接显示在标题下方；其余收进"更多"，默认折叠
// 展示方式：type=类型中文名，url=外部链接（显示站点名），time=日期时间，copy=可复制的小标签
export const META_FIELDS = [
  ['id', '编号', 'copy', true],
  ['type', '类型', 'type', true],
  ['status', '状态', '', true],
  ['project', '项目', '', true],
  ['due', '截止', 'time', true],
  ['updated', '更新', 'time', true],
  ['source', '来源', 'url', true],
  ['author', '作者', '', false],
  ['created', '创建', 'time', false],
  ['tags', '标签', '', false],
];
