import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

import { parseDay, safePath, extractTags, scanTree, ROOT } from './lib/scan.mjs';
import { mdToHtml, inline, wikiTarget } from './public/md.js';
import { depthClass } from './public/entry.js';
import { splitFrontMatter, docTitle, stripLeadingTitle } from './public/meta.js';
import { summarize, recentEntries, activitySeries, learningOverview, heatmapWeeks, heatLevel } from './public/dash.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DAY = path.join(ROOT, 'daily/2026/2026-11-23.md');

test('parseDay 解析标题、时间、标签', async () => {
  const md = await readFile(DAY, 'utf8');
  const d = parseDay(md, 'daily/2026/2026-11-23.md');
  assert.equal(d.date, '2026-11-23');
  assert.equal(d.weekday, '周一');
  assert.ok(d.entries.length > 0, '当天应有条目');

  const first = d.entries[0];
  assert.equal(first.time, '09:41');
  assert.ok(first.tags.includes('done'));
  assert.equal(first.domain, 'meta');
  assert.match(first.text, /配置了 SSH$/);

  // 没有时间的条目也要解析
  const e1120 = parseDay(await readFile(path.join(ROOT, 'daily/2026/2026-11-20.md'), 'utf8'), 'daily/2026/2026-11-20.md');
  assert.ok(e1120.entries[0].tags.includes('done'));
  assert.equal(e1120.entries[0].time, '');
  assert.match(e1120.entries[0].text, /搭建工作日志仓库/);
});

test('parseDay 整理节留作 summary，空节不要，不混进流水条目', () => {
  const md = (work) => [
    '# 2026-01-01 周四',
    '',
    '## 工作整理',
    '<!-- 说明 -->',
    ...work,
    '',
    '## 其他整理',
    '<!-- 说明 -->',
    '',
    '## 流水',
    '<!-- 说明 -->',
    '- 09:00 #work #decision 用内部 CMDB',
    '- 10:00 #meta #done 改查看器',
  ].join('\n');
  const d = parseDay(md(['> 整理到 10:00', '', '### 配置审计平台', '- 决定：用内部 CMDB #work（09:00）']), 'daily/2026/2026-01-01.md');
  assert.equal(d.entries.length, 2, '整理里的列表项不算条目');
  assert.equal(d.summary, '## 工作整理\n\n> 整理到 10:00\n\n### 配置审计平台\n- 决定：用内部 CMDB #work（09:00）');
  assert.equal(d.counts.work, 1, '整理里的标签不计数');
  assert.equal(parseDay(md([])).summary, '', '没整理过就是空串');
});

test('parseDay 子项归属父条目、4 空格算一级', () => {
  const md = [
    '# 2026-01-01 周四',
    '',
    '## 流水',
    '- 09:00 #meeting 开会',
    '    - #decision 定了 A 方案',
    '    - [ ] #todo 跟进',
    '        - #idea 更细的想法',
    '- 10:00 #done 收尾',
    '',
    '## 收尾',
    '- 完成：x',
  ].join('\n');
  const d = parseDay(md, 'daily/2026/2026-01-01.md');
  const meeting = d.entries.find((e) => e.time === '09:00');
  assert.equal(meeting.children?.length ?? 0, 0, '拍平后不再带 children');
  const nested = d.entries.filter((e) => e.depth > 0);
  assert.equal(nested.length, 3);
  assert.deepEqual(nested.map((e) => e.indent), [2, 2, 4]);
  assert.deepEqual(nested.map((e) => e.depth), [1, 1, 2]);
  assert.equal(d.counts.meeting, 1);
  assert.equal(d.counts.todo, 1);
  assert.equal(d.openTodos.length, 1);
  assert.equal(d.entries.at(-1).time, '10:00');
});

test('时间线条目按逻辑层级缩进，最多 3 级', () => {
  // 4 空格缩进算一级：类名用 depth，不用原始空格数（indent）
  const d = parseDay([
    '# 2026-01-01 周四',
    '',
    '## 流水',
    '- 09:00 #work #meeting 开会',
    '    - #work #todo 跟进',
    '        - #work #todo 再跟进',
  ].join('\n'));
  const [parent, child, grandchild] = d.entries;
  assert.equal(depthClass(parent.depth), 'entry depth-0');
  assert.equal(depthClass(child.depth), 'entry depth-1');
  assert.equal(depthClass(grandchild.depth), 'entry depth-2');
  // 原始 indent 是空格数/2，不能直接当层级用
  assert.equal(child.indent, 2);
  assert.equal(depthClass(4), 'entry depth-3', '超过 3 级封顶');
  assert.equal(depthClass(undefined), 'entry depth-0');
  assert.equal(depthClass(-1), 'entry depth-0');
});

test('归属标签决定 domain，没写归属算 other', () => {
  const d = parseDay([
    '# 2026-01-01 周四',
    '',
    '## 流水',
    '- 09:00 #work #done 修好了采集任务',
    '- 10:00 #study #learn 看了 SSH 资料',
    '    - #meta #todo 顺手改一下脚本',
    '- 11:00 #done 忘了写归属',
  ].join('\n'), 'daily/2026/2026-01-01.md');
  assert.deepEqual(d.entries.map((e) => e.domain), ['work', 'study', 'meta', 'other']);
  // 归属标签也是普通标签，会出现在 tags 里
  assert.ok(d.entries[0].tags.includes('work'));
});

test('现有日志的每条都有归属标签', async () => {
  const t = await scanTree();
  const missing = t.untagged.map((e) => `${e.date} ${e.text}`);
  assert.deepEqual(missing, [], `这些条目缺少 #work/#study/#meta：\n${missing.join('\n')}`);
  assert.ok(t.domainCounts.work > 0);
});

test('未知标签不报错，代码块里的 # 不算标签', () => {
  const d = parseDay('# 2026-01-01 周四\n\n## 流水\n- 10:00 #research 探索方案\n- 11:00 普通一行\n');
  assert.deepEqual(d.entries[0].tags, ['research']);
  assert.deepEqual(d.entries[1].tags, []);
  assert.deepEqual(extractTags('看 https://x/#/a 和 #done'), ['done']);
});

test('parseDay 忽略注释和收尾小节', () => {
  const d = parseDay('# 2026-01-01 周四\n\n## 流水\n<!-- 格式 -->\n- 09:00 #done a\n\n## 收尾\n- 完成：b\n');
  assert.equal(d.entries.length, 1);
});

test('safePath 只允许仓库内的 .md', () => {
  assert.ok(safePath('daily/2026/2026-11-23.md').endsWith('daily/2026/2026-11-23.md'));
  assert.throws(() => safePath('../../etc/passwd'));
  assert.throws(() => safePath('/etc/passwd'));
  assert.throws(() => safePath('web/public/app.js'));
  assert.throws(() => safePath(''));
  assert.throws(() => safePath(null));
  assert.throws(() => safePath('.git/config.md'));
});

test('mdToHtml 渲染标题、任务、代码块、标签、wikilink', () => {
  const html = mdToHtml('# 标题\n\n- [ ] **CMDB** 阶段 1 #todo\n  - 子项\n- [x] 已完成 #done\n\n```go\nfmt.Println("#notatag")\n```\n\n见 [[learning/plan]]\n');
  assert.match(html, /<h1[^>]*>标题<\/h1>/);
  assert.match(html, /<li class="task"><input type="checkbox" disabled> <strong>CMDB<\/strong>/);
  assert.match(html, /<input type="checkbox" disabled checked>/);
  assert.match(html, /<pre class="code lang-go"><code>fmt\.Println\(&quot;#notatag&quot;\)<\/code><\/pre>/);
  assert.match(html, /href="#\/file\/learning\/plan\.md"/);
  assert.match(html, /<span class="tag" data-tag="#todo">/);
  assert.match(html, /阶段 1 <span class="tag" data-tag="#todo">#todo<\/span><ul class=""><li class="">子项<\/li><\/ul><\/li>/);
  // 代码块里的 # 不会被当成标签
  assert.doesNotMatch(html, /data-tag="#notatag"/);
});

test('mdToHtml 渲染表格', () => {
  const html = mdToHtml([
    '| 内容 | 位置 |',
    '|---|---|',
    '| 每日流水 | `daily/a.md` |',
    '| 汇报 | reports/ |',
    '',
    '表格后面的段落',
  ].join('\n'));
  assert.match(html, /<table><thead><tr><th>内容<\/th><th>位置<\/th><\/tr><\/thead>/);
  assert.match(html, /<tbody><tr><td>每日流水<\/td><td><code>daily\/a\.md<\/code><\/td><\/tr>/);
  assert.match(html, /<tr><td>汇报<\/td><td>reports\/<\/td><\/tr><\/tbody><\/table>/);
  assert.doesNotMatch(html, /\| 内容 \|/);
  assert.match(html, /<p>表格后面的段落<\/p>/);
});

test('mdToHtml 表格：对齐、缺省管道、转义管道、短行补齐', () => {
  const aligned = mdToHtml('| 左 | 中 | 右 |\n|:---|:---:|---:|\n| a | b | c |\n');
  assert.match(aligned, /<th style="text-align:left">左<\/th><th style="text-align:center">中<\/th><th style="text-align:right">右<\/th>/);
  assert.match(aligned, /<td style="text-align:center">b<\/td>/);

  // 首尾不写管道也可以
  const bare = mdToHtml('内容 | 位置\n--- | ---\n甲 | 乙\n');
  assert.match(bare, /<th>内容<\/th><th>位置<\/th>/);
  assert.match(bare, /<td>甲<\/td><td>乙<\/td>/);

  // 单元格里的转义管道和行内代码里的管道
  const pipes = mdToHtml('| 列 |\n|---|\n| a \\| b |\n| `x|y` |\n');
  assert.match(pipes, /<td>a \| b<\/td>/);
  assert.match(pipes, /<td><code>x\|y<\/code><\/td>/);

  // 行比表头短时补空单元格
  const short = mdToHtml('| a | b |\n|---|---|\n| 1 |\n');
  assert.match(short, /<tr><td>1<\/td><td><\/td><\/tr>/);
});

test('mdToHtml 表格：正文后面的表格不会被吞进段落，单独 --- 仍是分隔线', () => {
  const html = mdToHtml('表格前的文字\n| a | b |\n|---|---|\n| 1 | 2 |\n');
  assert.match(html, /<p>表格前的文字<\/p>/);
  assert.match(html, /<table>/);

  const hr = mdToHtml('上\n\n---\n\n下\n');
  assert.match(hr, /<hr>/);
  assert.doesNotMatch(hr, /<table>/);
});

test('链接：[]() 内部跳转、外部新窗口、裸链接自动可点', () => {
  // 内部文件：相对仓库根的路径，补 .md 后走查看器路由
  assert.equal(
    inline('[W48 周计划](learning/weekly/2026-W48.md)'),
    '<a class="md-link wikilink" href="#/file/learning/weekly/2026-W48.md" title="learning/weekly/2026-W48.md">W48 周计划<span class="lk-ico" aria-hidden="true">→</span></a>',
  );
  assert.match(inline('[计划](learning/plan)'), /href="#\/file\/learning\/plan\.md"/);
  assert.match(inline('[问题](issues/2026-11-20-a.md#h-x)'), /href="#\/file\/issues\/2026-11-20-a\.md"/);

  // 外部网址：新窗口打开，地址放在 title 里
  const ext = inline('[NetBox](https://github.com/netbox-community/netbox)');
  assert.match(ext, /<a class="md-link ext" href="https:\/\/github\.com\/netbox-community\/netbox" target="_blank" rel="noreferrer" title="https:\/\/github\.com\/netbox-community\/netbox">NetBox<span class="lk-ico"/);

  // 裸链接也点得动，显示时去掉协议头
  assert.match(inline('见 https://veops.cn/docs/ 这里'), /<a class="md-link ext" href="https:\/\/veops\.cn\/docs\/"[^>]*>veops\.cn\/docs<span class="lk-ico"/);
  // 中文标点和括号不算进链接
  assert.match(inline('（https://github.com/Combodo/iTop ），文档'), /href="https:\/\/github\.com\/Combodo\/iTop"/);

  // 标签里的加粗和代码照常渲染
  assert.match(inline('[**重点** `code`](learning/plan.md)'), /<strong>重点<\/strong> <code>code<\/code><span class="lk-ico"/);

  // 非 http 的地址不会变成可执行链接
  assert.doesNotMatch(inline('[x](javascript:alert(1))'), /href="javascript/);

  // [[wikilink]] 旧写法继续可用
  assert.match(inline('[[learning/plan|计划]]'), /<a class="md-link wikilink" href="#\/file\/learning\/plan\.md"/);
  assert.doesNotMatch(inline('一家[公司](https://x.cn/#work)的门户'), /data-tag="#work"/);
});

test('inline 转义 HTML 防注入', () => {
  assert.equal(inline('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(wikiTarget('learning/plan'), 'learning/plan.md');
  assert.equal(wikiTarget('issues/a.md'), 'issues/a.md');
});

test('splitFrontMatter 解析元数据', () => {
  const { meta, body } = splitFrontMatter(
    '---\ntitle: "CMDB：路线"\ntype: roadmap\n# 注释\ncreated: 2026-11-23 14:28:34\ntags: [cmdb, 配置审计]\nempty:\nsource: https://a.b/c?x=1#y\n---\n\n正文\n');
  assert.deepEqual(meta, {
    title: 'CMDB：路线', type: 'roadmap', created: '2026-11-23 14:28:34', tags: ['cmdb', '配置审计'], empty: '', source: 'https://a.b/c?x=1#y',
  });
  assert.equal(body, '\n正文\n');
  // 没有元数据、或者 --- 不在开头，原样返回
  assert.deepEqual(splitFrontMatter('# 标题\n---\na: 1\n---\n'), { meta: {}, body: '# 标题\n---\na: 1\n---\n' });
});

test('docTitle 优先元数据，其次一级标题，最后文件名', () => {
  assert.equal(docTitle({ title: '元数据标题' }, '# 正文标题\n', 'a.md'), '元数据标题');
  assert.equal(docTitle({}, '前言\n# 正文标题\n', 'a.md'), '正文标题');
  assert.equal(docTitle({}, '没有标题', 'cmdb-x.md'), 'cmdb-x');
  assert.equal(stripLeadingTitle('\n# 标题\n正文', '标题'), '正文');
  assert.equal(stripLeadingTitle('# 别的\n正文', '标题'), '# 别的\n正文');
});

test('scanTree 返回按日期倒序的流水/学习/问题', async () => {
  const t = await scanTree();
  assert.ok(t.days.length >= 2);
  assert.ok(t.days[0].date >= t.days[1].date);
  assert.ok(t.learning.some((x) => x.path === 'learning/plan.md'));
  assert.ok(t.tagCounts.done >= 2);
  assert.ok(Array.isArray(t.openTodos));
});

test('--dir 指向其他日志目录也能用', async (t) => {
  const os = await import('node:os');
  const fsp = await import('node:fs/promises');
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'logdir-'));
  await fsp.mkdir(path.join(tmp, 'daily/2026'), { recursive: true });
  await fsp.writeFile(
    path.join(tmp, 'daily/2026/2026-01-02.md'),
    '# 2026-01-02 周五\n\n## 流水\n- 10:00 #done 别的仓库的一条记录\n',
  );
  const learnFiles = {
    'learning/plan.md': '---\ntitle: 学习计划\ntype: plan\n---\n',
    'learning/weekly/2026-W01.md': '# W01\n',
    'learning/weekly/2026-W02.md': '# W02\n',
    'learning/roadmaps/cmdb.md': '---\ntitle: CMDB 路线\ntype: roadmap\ncreated: 2026-01-02 10:00:00\n---\n\n正文\n',
    'learning/notes/cmdb-why-cmdb-fails.md': '---\ntitle: 读书笔记\ntype: note\n---\n',
    'learning/notes/k8s-pods.md': '# 旧格式：只有一级标题\n',
    'learning/notes/随手记.md': '',
  };
  for (const [rel, body] of Object.entries(learnFiles)) {
    await fsp.mkdir(path.join(tmp, path.dirname(rel)), { recursive: true });
    await fsp.writeFile(path.join(tmp, rel), body);
  }
  t.after(() => fsp.rm(tmp, { recursive: true, force: true }));

  const port = 8900 + Math.floor(Math.random() * 90);
  const child = spawn(process.execPath, [path.join(HERE, 'server.mjs'), '--dir', tmp], {
    env: { ...process.env, PORT: String(port), LOG_ROOT: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (b) => { if (String(b).includes('http')) resolve(); });
    child.on('exit', (c) => reject(new Error(`server 退出 ${c}`)));
    setTimeout(() => reject(new Error('启动超时')), 5000);
  });

  const tree = await (await fetch(`http://127.0.0.1:${port}/api/tree`)).json();
  assert.equal(tree.days.length, 1);
  assert.equal(tree.days[0].date, '2026-01-02');
  assert.deepEqual(tree.days[0].entries[0].tags, ['done']);

  // 学习分两类：计划（主线 → 周计划新的在前 → 路线）和笔记；标题取元数据 title，没有就退回一级标题；笔记 group 取文件名前缀
  assert.deepEqual(tree.learning.map((x) => [x.kind, x.group, x.title]), [
    ['plan', '主线', '学习计划'],
    ['plan', '周计划', 'W02'],
    ['plan', '周计划', 'W01'],
    ['plan', '路线', 'CMDB 路线'],
    ['note', 'cmdb', '读书笔记'],
    ['note', 'k8s', '旧格式：只有一级标题'],
    ['note', '其他', '随手记'],
  ]);

  // 只能看到 --dir 内的文件
  const outside = await fetch(`http://127.0.0.1:${port}/api/file?path=daily/2026/2026-11-23.md`);
  assert.equal(outside.status, 404);
});

test('dash：汇总天数、条目、待办、问题', () => {
  const tree = {
    days: [
      {
        date: '2026-02-02', weekday: '周一', path: 'daily/2026/2026-02-02.md',
        entries: [
          { time: '09:00', text: 'b1', tags: ['work', 'done'], domain: 'work', checkbox: null, depth: 0 },
          { time: '10:00', text: 'b2', tags: ['study', 'todo'], domain: 'study', checkbox: false, depth: 0 },
          { time: '', text: 'b2.1', tags: ['study'], domain: 'study', checkbox: null, depth: 1 },
        ],
      },
      {
        date: '2026-02-01', weekday: '周日', path: 'daily/2026/2026-02-01.md',
        entries: [
          { time: '08:00', text: 'a1', tags: ['work'], domain: 'work', checkbox: null, depth: 0 },
          { time: '09:00', text: 'a2', tags: ['meta', 'todo'], domain: 'meta', checkbox: true, depth: 0 },
        ],
      },
    ],
    openTodos: [{ text: 'b2' }],
    issues: [{ status: '进行中' }, { status: '已解决' }, { status: '进行中' }],
  };
  const s = summarize(tree);
  assert.equal(s.days, 2);
  assert.equal(s.entries, 5);
  assert.equal(s.openTodos, 1);
  assert.equal(s.issues, 3);
  assert.equal(s.openIssues, 2);
  assert.deepEqual(s.domains, { work: 2, study: 2, meta: 1, other: 0 });
  assert.equal(s.untagged, 0);
  assert.equal(s.latest, '2026-02-02');
});

test('dash：最近记录按日期倒序、当天从后往前取，最多 limit 条', () => {
  const days = [
    { date: '2026-02-02', weekday: '周一', path: 'daily/2026/2026-02-02.md', entries: [
      { text: 'b1' }, { text: 'b2' }, { text: 'b3' },
    ] },
    { date: '2026-02-01', weekday: '周日', path: 'daily/2026/2026-02-01.md', entries: [
      { text: 'a1' }, { text: 'a2' },
    ] },
  ];
  assert.deepEqual(recentEntries(days, 3).map((e) => e.text), ['b3', 'b2', 'b1']);
  assert.deepEqual(recentEntries(days, 4).map((e) => e.text), ['b3', 'b2', 'b1', 'a2']);
  assert.deepEqual(recentEntries(days, 10).map((e) => e.text), ['b3', 'b2', 'b1', 'a2', 'a1']);
  assert.equal(recentEntries(days, 3)[0].date, '2026-02-02');
  assert.equal(recentEntries(days, 3)[0].path, 'daily/2026/2026-02-02.md');
});

test('dash：活跃度按时间正序，取最近 limit 个记录日，并统计归属', () => {
  const days = [
    { date: '2026-02-03', weekday: '周二', entries: [{ domain: 'work' }] },
    { date: '2026-02-02', weekday: '周一', entries: [{ domain: 'work' }, { domain: 'work' }] },
    { date: '2026-02-01', weekday: '周日', entries: [{ domain: 'study' }] },
  ];
  const s = activitySeries(days, 2);
  assert.deepEqual(s.map((x) => x.date), ['2026-02-02', '2026-02-03']);
  assert.deepEqual(s.map((x) => x.count), [2, 1]);
  assert.deepEqual(s[0].byDomain, { work: 2, study: 0, meta: 0, other: 0 });
  assert.deepEqual(activitySeries(days, 99).map((x) => x.date), ['2026-02-01', '2026-02-02', '2026-02-03']);
});

test('dash：学习概览取最近一份周计划、全部路线和笔记', () => {
  const learning = [
    { path: 'learning/weekly/2026-W48.md', title: 'W48', kind: 'plan', group: '周计划' },
    { path: 'learning/weekly/2026-W47.md', title: 'W47', kind: 'plan', group: '周计划' },
    { path: 'learning/plan.md', title: '主线', kind: 'plan', group: '主线' },
    { path: 'learning/roadmaps/cmdb.md', title: 'CMDB', kind: 'plan', group: '路线' },
    { path: 'learning/notes/cmdb-a.md', title: '笔记', kind: 'note', group: 'cmdb' },
  ];
  const o = learningOverview(learning);
  assert.equal(o.weekly.title, 'W48');
  assert.deepEqual(o.roadmaps.map((x) => x.title), ['CMDB']);
  assert.deepEqual(o.notes.map((x) => x.title), ['笔记']);
  assert.equal(learningOverview([]).weekly, null);
});

test('dash：热力图按周排列，含未来空格和月份标记', () => {
  const days = [
    { date: '2026-09-07', entries: [{}, {}, {}] },
    { date: '2026-11-23', entries: Array.from({ length: 64 }, () => ({})) },
  ];
  const today = new Date(2026, 10, 23); // 本地时间 11-23 周一
  const h = heatmapWeeks(days, 12, today);
  assert.equal(h.weeks.length, 12);
  assert.equal(h.weeks.flat().length, 84, '12 周 × 7 天');
  assert.equal(h.weeks[0][0].date, '2026-09-07', '第一列从周一开始');
  assert.equal(h.weeks[0][0].count, 3);
  assert.equal(h.weeks[0][0].weekday, '周一');
  assert.equal(h.weeks.at(-1)[0].date, '2026-11-23');
  assert.equal(h.weeks.at(-1)[0].count, 64);
  assert.equal(h.weeks.at(-1)[1].future, true, '今天之后是未来格子');
  assert.equal(h.weeks.at(-1)[1].count, 0);
  assert.ok(h.months.length >= 3, '12 周至少跨 3 个月');
  assert.equal(h.months[0].col, 0);
  assert.equal(h.months[0].label, '9月');

  // 分档：0 / 少量 / 中 / 多 / 很多
  assert.deepEqual([0, 1, 4, 5, 14, 15, 29, 30, 100].map(heatLevel), [0, 1, 1, 2, 2, 3, 3, 4, 4]);
});

test('scanTree 给学习文档标记 TODO 进度（复选框已勾数 / 总数）', async () => {
  const t = await scanTree();
  for (const rel of ['learning/roadmaps/cmdb.md', 'learning/weekly/2026-W48.md']) {
    const item = t.learning.find((x) => x.path === rel);
    assert.ok(item, `找不到 ${rel}`);
    const md = await readFile(path.join(ROOT, rel), 'utf8');
    const total = (md.match(/^\s*[-*]\s+\[[ xX]\]/gm) || []).length;
    const done = (md.match(/^\s*[-*]\s+\[[xX]\]/gm) || []).length;
    assert.deepEqual(item.progress, { done, total }, `${rel} 的进度`);
    assert.ok(item.progress.total > 0, `${rel} 应该有 TODO`);
    assert.ok(item.updated, `${rel} 应该有 updated`);
  }
});

test('HTTP 接口', async (t) => {
  const port = 8700 + Math.floor(Math.random() * 200);
  const child = spawn(process.execPath, [path.join(HERE, 'server.mjs')], {
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (b) => { if (String(b).includes('http')) resolve(); });
    child.on('exit', (c) => reject(new Error(`server 退出 ${c}`)));
    setTimeout(() => reject(new Error('启动超时')), 5000);
  });
  const base = `http://127.0.0.1:${port}`;

  const tree = await (await fetch(`${base}/api/tree`)).json();
  assert.ok(tree.rev);
  assert.ok(tree.days.length >= 2);

  const file = await (await fetch(`${base}/api/file?path=${encodeURIComponent('daily/2026/2026-11-23.md')}`)).json();
  assert.match(file.markdown, /配置了 SSH/);

  assert.equal((await fetch(`${base}/api/file?path=${encodeURIComponent('../../etc/passwd')}`)).status, 403);
  assert.equal((await fetch(`${base}/api/file?path=${encodeURIComponent('nope/x.md')}`)).status, 404);

  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /id="app"/);
  assert.equal((await fetch(`${base}/..%2fserver.mjs`)).status, 403);
});
