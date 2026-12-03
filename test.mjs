import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

import { parseDay, safePath, extractTags, scanTree, ROOT, reportKindOf } from './lib/scan.mjs';
import { mdToHtml, inline, wikiTarget } from './public/md.js';
import { depthClass } from './public/entry.js';
import { splitFrontMatter, docTitle, stripLeadingTitle } from './public/meta.js';
import { summarize, recentEntries, activitySeries, learningOverview, heatmapWeeks, heatLevel, calendarMonth, monthSummaries, shiftMonth } from './public/dash.js';
import { parseSubtasks, openLeaves, taskStatus, sortTasks, isOverdue, sectionOf, parseNodes, deadlinesOf, taskTimeline, daysBetween, taskStart } from './public/task.js';
import { monthOf, monthLabel, groupByMonth, groupByStatus, groupByTopic } from './public/nav.js';
import { parseRoadmap, stepStates, roadmapProgress } from './public/roadmap.js';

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
  assert.deepEqual(missing, [], `这些条目缺少 #work/#study/#meta/#personal：\n${missing.join('\n')}`);
  assert.ok(t.domainCounts.work > 0);
});

test('总结按文件名分级别：周、月、其他', async () => {
  const t = await scanTree();
  for (const r of t.reports) {
    assert.ok(['weekly', 'monthly', 'other'].includes(r.kind), `${r.path} 的级别是 ${r.kind}`);
    assert.match(r.key, /^\d{4}(-W\d{2}|-\d{2})?$/);
  }
  assert.equal(reportKindOf('reports/2026-W48.md'), 'weekly');
  assert.equal(reportKindOf('reports/2026-11.md'), 'monthly');
  assert.equal(reportKindOf('reports/2026-Q4.md'), 'other');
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

test('Markdown 内嵌图片点击放大，附件链接仍可打开原图', () => {
  const url = '/attachments/flow.png';
  const html = mdToHtml('![流程 "图"](../../attachments/flow.png)');
  assert.ok(html.includes(`<button type="button" class="zoom" data-zoom="${url}" aria-label="放大查看：流程 &quot;图&quot;"`));
  assert.ok(html.includes(`<img src="${url}" alt="流程 &quot;图&quot;"`));
  // 不再新开标签页
  assert.doesNotMatch(html, /target="_blank"/);
  assert.doesNotMatch(html, /<a [^>]*href="\/attachments\/flow\.png"/);
  // 文字形式的附件链接保持原样，仍可打开原图
  assert.ok(inline('[原图](../attachments/flow.png)').includes(`href="${url}"`));
  assert.equal(inline('![流程图](https://example.com/flow.png)'), '流程图');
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

test('inline 任务编号：渲染成可复制标签，链接文字里也生效，不误伤 URL 和长串', () => {
  const chip = inline('T-001');
  assert.match(chip, /class="copy-chip task-id"/);
  assert.match(chip, /data-copy="T-001"/);
  assert.match(chip, /role="button"/);
  assert.match(chip, />T-001</);
  // 链接文字、正文里夹着编号都能复制，且不破坏链接
  assert.match(inline('[T-002 配置审计](tasks/audit-export.md)'), /href="#\/file\/tasks\/audit-export\.md"[\s\S]*data-copy="T-002"/);
  assert.match(inline('见 T-003 那步'), /data-copy="T-003"/);
  // URL、文件名、单词粘连、位数不够的不动
  assert.doesNotMatch(inline('https://example.com/T-001'), /data-copy/);
  assert.doesNotMatch(inline('XT-001'), /data-copy/);
  assert.doesNotMatch(inline('T-00'), /data-copy/);
  // 行内代码里保持原样
  assert.match(inline('`T-001`'), /<code>T-001<\/code>/);
  // 标题属性里的值也转义
  assert.match(inline('T-001<script>'), /data-copy="T-001"/);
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
  assert.equal(t.openTodos, undefined, '流水里不再记待办，概览不取');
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
    tasks: [
      { status: '进行中', progress: { done: 1, total: 3 }, next: [{ text: 'x' }, { text: 'y' }] },
      { status: '搁置', progress: { done: 0, total: 1 }, next: [{ text: 'z' }] },
    ],
    issues: [{ status: '进行中' }, { status: '已解决' }, { status: '进行中' }],
  };
  const s = summarize(tree);
  assert.equal(s.days, 2);
  assert.equal(s.entries, 5);
  assert.equal(s.openSubtasks, 2, '搁置的任务不算待做');
  assert.deepEqual([s.tasks, s.activeTasks, s.subDone, s.subTotal], [2, 1, 1, 4]);
  assert.equal(s.issues, 3);
  assert.equal(s.openIssues, 2);
  assert.deepEqual(s.domains, { work: 2, study: 2, meta: 1, personal: 0, other: 0 });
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
  assert.deepEqual(s[0].byDomain, { work: 2, study: 0, meta: 0, personal: 0, other: 0 });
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
  assert.deepEqual([0, 1, 9, 10, 29, 30, 69, 70, 200].map(heatLevel), [0, 1, 1, 2, 2, 3, 3, 4, 4]);
});

test('dash：月历按周一开始排，返回每天的条数与归属', () => {
  const days = [
    { date: '2026-02-01', weekday: '周日', entries: [{ domain: 'work' }, { domain: 'study' }] },
    { date: '2026-02-09', weekday: '周一', entries: [{ domain: 'meta' }] },
  ];
  const m = calendarMonth('2026-02', days, '2026-02-15');
  assert.equal(m.label, '2026 年 2 月');
  assert.equal(m.cells.length, 28, '2026 年 2 月 28 天');
  assert.equal(m.lead, 6, '2 月 1 日是周日，前面空 6 格');
  assert.equal(m.tail, 1, '28 天 + 6 格 = 34，补齐到 35');
  assert.equal(m.cells[0].date, '2026-02-01');
  assert.equal(m.cells[0].count, 2);
  assert.deepEqual(m.cells[0].by, { work: 1, study: 1, meta: 0, personal: 0, other: 0 });
  assert.equal(m.cells[0].future, false);
  assert.equal(m.cells[8].count, 1, '2 月 9 日一条');
  assert.equal(m.cells[9].count, 0);
  assert.equal(m.cells[9].future, false, '2 月 10 日早于 2 月 15 日');
  assert.equal(m.cells[15].future, true, '2 月 16 日晚于 2 月 15 日');
  assert.equal(m.days, 2);
  assert.equal(m.entries, 3);

  const other = calendarMonth('2028-02', [], '2028-03-01');
  assert.equal(other.cells.length, 29, '闰年 2 月 29 天');
  assert.equal(other.days, 0);
});

test('dash：月份总结按日历的周行挂周报，跨月时两边都能看到', () => {
  const reports = [
    { kind: 'weekly', key: '2026-W47', title: 'W47 周报', path: 'reports/2026-W47.md' },
    { kind: 'weekly', key: '2026-W48', title: 'W48 周报', path: 'reports/2026-W48.md' },
    { kind: 'monthly', key: '2026-11', title: '11 月月报', path: 'reports/2026-11.md' },
    { kind: 'monthly', key: '2026-10', title: '10 月月报', path: 'reports/2026-10.md' },
  ];
  const s = monthSummaries(reports, '2026-11');
  assert.equal(s.monthly.title, '11 月月报');
  assert.equal(s.weeks.length, 6, '11 月 1 日是周日，日历排 6 行');
  assert.equal(s.weeks[0].key, '2026-W44');
  assert.equal(s.weeks[0].start, '2026-10-26');
  assert.equal(s.weeks[0].end, '2026-11-01');
  assert.equal(s.weeks[3].report.title, 'W47 周报');
  assert.equal(s.weeks[4].key, '2026-W48');
  assert.equal(s.weeks[4].report.title, 'W48 周报');
  assert.equal(s.weeks[5].key, '2026-W49');
  assert.equal(s.weeks[5].report, null);

  const dec = monthSummaries(reports, '2026-12');
  assert.equal(dec.monthly, null);
  assert.equal(dec.weeks[0].key, '2026-W49', '12 月第一行从 11-30 开始');
  assert.equal(monthSummaries([], '2026-11').weeks.every((w) => w.report === null), true);

  assert.equal(shiftMonth('2026-11', 1), '2026-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
});

test('scanTree 给学习文档标记 TODO 进度（复选框已勾数 / 总数）', async () => {
  const t = await scanTree();
  // 学习路线按知识点计数（只数顶格复选框，不数缩进的资料复选框）
  const road = t.learning.find((x) => x.path === 'learning/roadmaps/cmdb.md');
  const roadMd = await readFile(path.join(ROOT, 'learning/roadmaps/cmdb.md'), 'utf8');
  const top = roadMd.split('## 附')[0].match(/^[-*]\s+\[[ xX-]\]/gm) || [];
  const topDone = roadMd.split('## 附')[0].match(/^[-*]\s+\[[xX-]\]/gm) || [];
  assert.deepEqual([road.progress.done, road.progress.total], [topDone.length, top.length], '路线按知识点计数');
  // 同时给出步骤进度：每步一段，数量 = 「## 第 N 步」的个数，不含资料
  const stepHeads = roadMd.match(/^##\s+第\s*\d+\s*步/gm) || [];
  assert.equal(road.progress.stepsTotal, stepHeads.length);
  assert.equal(road.progress.steps.length, stepHeads.length);
  for (const rel of ['learning/weekly/2026-W48.md']) {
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

test('task：子任务树按缩进嵌套，进度只数叶子，父项完成由子项推出', () => {
  const body = [
    '> 目标：导出',
    '- [ ] 子任务节之外的复选框不算',
    '',
    '## 子任务',
    '<!-- 说明 -->',
    '- [x] 调研',
    '- [ ] 接口',
    '    - [x] 列表',
    '    - [ ] 导出',
    '        - 备注：不带复选框的是说明',
    '        - [x] CSV',
    '        - [ ] Excel',
    '- [x] 父项勾了但子项没做完，以子项为准',
    '    - [ ] 子项',
    '```',
    '- [ ] 代码块里的不算',
    '```',
    '',
    '## 进展',
    '- [ ] 别的小节也不算',
  ].join('\n');
  const t = parseSubtasks(body);
  assert.deepEqual(t.nodes.map((n) => [n.text, n.done, n.total, n.complete]), [
    ['调研', 1, 1, true],
    ['接口', 2, 3, false],
    ['父项勾了但子项没做完，以子项为准', 0, 1, false],
  ]);
  assert.equal(t.done, 3);
  assert.equal(t.total, 5);
  const exportNode = t.nodes[1].children[1];
  assert.deepEqual(exportNode.notes, ['备注：不带复选框的是说明']);
  assert.deepEqual([exportNode.done, exportNode.total], [1, 2]);
  assert.equal(sectionOf(body, '进展').trim(), '- [ ] 别的小节也不算');
  assert.deepEqual(parseSubtasks('没有子任务节'), { nodes: [], done: 0, total: 0 });
  // 待做 = 没勾的叶子，带上一级名字；父项勾了但子项没做完，子项仍算待做
  assert.deepEqual(openLeaves(t.nodes), [
    { text: 'Excel', parent: '导出' },
    { text: '子项', parent: '父项勾了但子项没做完，以子项为准' },
  ]);
});

test('task：节点解析类型、日期，按时间排序，支持不写类型和备用标题', () => {
  const body = [
    '## 节点',
    '- 2026-12-03 截止：与坤鹏对齐',
    '- 2026-11-19 创建：接到任务',
    '- 2026-11-27 14:30 决定：改成两期交付',
    '- 2026-11-26 截止：原型图评审（原定 11-26）',
    '- 2026-11-25 对齐会',
    '',
    '## 子任务',
    '- [ ] 不算节点',
  ].join('\n');
  const nodes = parseNodes(body);
  assert.deepEqual(nodes.map((n) => [n.date, n.type, n.text]), [
    ['2026-11-19', '创建', '接到任务'],
    ['2026-11-25', '', '对齐会'],
    ['2026-11-26', '截止', '原型图评审（原定 11-26）'],
    ['2026-11-27', '决定', '改成两期交付'],
    ['2026-12-03', '截止', '与坤鹏对齐'],
  ]);
  assert.equal(nodes[3].time, '14:30');
  assert.deepEqual(deadlinesOf(nodes).map((n) => n.date), ['2026-11-26', '2026-12-03']);
  // 备用小节名；没有节点小节就是空
  assert.equal(parseNodes('## 时间节点\n- 2026-11-01 开始：动工\n').length, 1);
  assert.deepEqual(parseNodes('## 子任务\n- [ ] a\n'), []);
});

test('task：子任务行尾 @日期 解析成完成时间，说明行不动', () => {
  const body = [
    '## 子任务',
    '- [x] 调研 @2026-11-20',
    '- [ ] 接口',
    '    - [x] 列表 @2026-11-24 14:30',
    '    - [ ] 导出',
    '        - 备注：@2026-11-01 这种不算',
  ].join('\n');
  const t = parseSubtasks(body);
  const [a, b] = t.nodes;
  assert.deepEqual([a.text, a.doneAt], ['调研', '2026-11-20']);
  assert.deepEqual([b.children[0].text, b.children[0].doneAt], ['列表', '2026-11-24 14:30']);
  assert.equal(b.children[0].doneAt, '2026-11-24 14:30');
  assert.equal(b.children[1].doneAt, '');
  assert.equal(b.children[1].notes[0], '备注：@2026-11-01 这种不算');
  assert.deepEqual([t.done, t.total], [2, 3]);
});

test('task：时间线合并节点和子任务完成时间，按时间正序', () => {
  const body = [
    '## 节点',
    '- 2026-12-03 截止：交付',
    '- 2026-11-19 创建：接到任务',
    '',
    '## 子任务',
    '- [x] 调研 @2026-11-20',
    '- [ ] 接口',
    '    - [x] 列表接口 @2026-11-22',
  ].join('\n');
  const tl = taskTimeline(parseNodes(body), parseSubtasks(body).nodes);
  assert.deepEqual(tl.map((x) => [x.date, x.type, x.source, x.text]), [
    ['2026-11-19', '创建', 'node', '接到任务'],
    ['2026-11-20', '完成', 'subtask', '调研'],
    ['2026-11-22', '完成', 'subtask', '列表接口'],
    ['2026-12-03', '截止', 'node', '交付'],
  ]);
});

test('task：日期差按 UTC 算，开始时间取创建元数据和创建节点里最早的', () => {
  assert.equal(daysBetween('2026-11-24', '2026-12-31'), 37);
  assert.equal(daysBetween('2026-12-31', '2026-11-24'), -37);
  assert.equal(daysBetween('2026-11-24', '2026-11-24'), 0);
  assert.equal(daysBetween('bad', '2026-12-31'), null);
  assert.equal(daysBetween('2026-11-24 09:41:27', '2026-11-25'), 1);
  assert.equal(taskStart('2026-11-24 09:41:27', [{ date: '2026-11-19', type: '创建' }]), '2026-11-19');
  assert.equal(taskStart('2026-11-24 09:41:27', []), '2026-11-24');
  assert.equal(taskStart('', []), '');
});

test('task：状态以元数据为准，没写按进度推；排序和过期判断', () => {
  assert.equal(taskStatus({ status: '搁置' }, { done: 1, total: 2 }), '搁置');
  assert.equal(taskStatus({}, { done: 0, total: 2 }), '未开始');
  assert.equal(taskStatus({}, { done: 1, total: 2 }), '进行中');
  assert.equal(taskStatus({ status: '乱写' }, { done: 2, total: 2 }), '已完成');
  const list = sortTasks([
    { title: 'done', status: '已完成' },
    { title: 'b', status: '进行中', updated: '2026-11-02' },
    { title: 'a', status: '进行中', due: '2026-12-01' },
    { title: 'new', status: '未开始' },
    { title: 'c', status: '进行中', updated: '2026-11-05' },
  ]);
  assert.deepEqual(list.map((x) => x.title), ['a', 'c', 'b', 'new', 'done']);
  assert.equal(isOverdue({ due: '2026-11-01', status: '进行中' }, '2026-11-24'), true);
  assert.equal(isOverdue({ due: '2026-11-01', status: '已完成' }, '2026-11-24'), false);
  assert.equal(isOverdue({ due: '', status: '进行中' }, '2026-11-24'), false);
});

test('scanTree 读 tasks/：进度、状态，事件来自流水里链接到任务的条目', async (t) => {
  const os = await import('node:os');
  const fsp = await import('node:fs/promises');
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'logtask-'));
  t.after(() => fsp.rm(tmp, { recursive: true, force: true }));
  const files = {
    'daily/2026/2026-01-02.md': '# 2026-01-02 周五\n\n## 流水\n- 10:00 #work #done 建了 [导出功能](tasks/audit-export.md)\n- 11:00 #work #done 无关\n',
    'daily/2026/2026-01-05.md': '# 2026-01-05 周一\n\n## 流水\n- 09:00 #work #done 列表接口\n    - #work #done 见 [导出](tasks/audit-export)\n- 10:00 #work 别的任务 [x](tasks/audit-export-v2.md)\n',
    'tasks/audit-export.md': '---\ntitle: 配置审计导出\nid: T-001\ntype: task\nproject: 配置审计平台\ndue: 2026-01-20\ncreated: 2025-12-20 09:00:00\n---\n\n## 节点\n- 2026-01-10 截止：接口开发\n- 2025-12-20 创建：接到任务\n\n## 子任务\n- [x] 调研 @2026-01-03\n- [ ] 接口\n    - [x] 列表\n    - [ ] 导出\n',
    'tasks/audit-export-v2.md': '---\ntitle: 导出 v2\ntype: task\nstatus: 搁置\n---\n',
  };
  for (const [rel, body] of Object.entries(files)) {
    await fsp.mkdir(path.join(tmp, path.dirname(rel)), { recursive: true });
    await fsp.writeFile(path.join(tmp, rel), body);
  }
  const port = 9000 + Math.floor(Math.random() * 90);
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
  assert.deepEqual(tree.tasks.map((x) => [x.path, x.status]), [
    ['tasks/audit-export.md', '进行中'],
    ['tasks/audit-export-v2.md', '搁置'],
  ]);
  const task = tree.tasks[0];
  assert.equal(task.id, 'T-001');
  assert.equal(tree.tasks[1].id, '', '没写 id 的老任务返回空串，不编造');
  assert.equal(task.title, '配置审计导出');
  assert.equal(task.project, '配置审计平台');
  assert.equal(task.due, '2026-01-20');
  assert.deepEqual(task.progress, { done: 2, total: 3 });
  assert.deepEqual(task.subtasks.map((s) => [s.text, s.done, s.total]), [['调研', 1, 1], ['接口', 1, 2]]);
  assert.equal(task.subtasks[0].doneAt, '2026-01-03');
  assert.deepEqual(task.nodes.map((n) => [n.date, n.type]), [['2026-01-10', '截止'], ['2025-12-20', '创建']].sort());
  assert.deepEqual(task.deadlines.map((n) => n.date), ['2026-01-10']);
  assert.deepEqual(task.timeline.map((n) => [n.date, n.type, n.source]), [
    ['2025-12-20', '创建', 'node'],
    ['2026-01-03', '完成', 'subtask'],
    ['2026-01-10', '截止', 'node'],
  ]);
  // 事件新的在前；带不带 .md 都算，子项也算；audit-export-v2 不能误算成 audit-export
  assert.deepEqual(task.events.map((e) => [e.date, e.time]), [['2026-01-05', ''], ['2026-01-02', '10:00']]);
  assert.ok(task.events[1].tags.includes('done'));
  assert.equal(tree.tasks[1].events.length, 1);
  assert.equal(tree.tasks[1].events[0].time, '10:00');
  const s = summarize(tree);
  assert.deepEqual([s.tasks, s.activeTasks, s.subDone, s.subTotal], [2, 1, 2, 3]);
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

  const attachment = 'attachments/2026-11-25-configuration-audit-workflow.png';
  const image = await fetch(`${base}/${attachment}`);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), await readFile(path.join(ROOT, attachment)));
  assert.equal((await fetch(`${base}/attachments/README.md`)).status, 404);
  assert.equal((await fetch(`${base}/attachments/%2e%2e%2fwork%2fflow.png`)).status, 404);

  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  const homeHtml = await home.text();
  assert.match(homeHtml, /id="app"/);
  assert.match(homeHtml, /id="lightbox"/);
  assert.equal((await fetch(`${base}/..%2fserver.mjs`)).status, 403);
});

test('侧栏：日志按月份收拢，月份标签好读', () => {
  assert.equal(monthOf('2026-11-25'), '2026-11');
  assert.equal(monthLabel('2026-11'), '2026年11月');
  assert.equal(monthLabel('2026-01'), '2026年1月');

  const days = [
    { date: '2026-12-02' }, { date: '2026-12-01' },
    { date: '2026-11-30' }, { date: '2026-11-25' },
    { date: '2025-12-31' },
  ];
  const months = groupByMonth(days);
  assert.deepEqual(months.map((m) => m.key), ['2026-12', '2026-11', '2025-12']);
  assert.deepEqual(months.map((m) => m.days.length), [2, 2, 1]);
  assert.deepEqual(groupByMonth([]), []);
});

test('问题页：进行中排最前，其次搁置、已解决，未知状态归到其他', () => {
  const items = [
    { n: 1, status: '已解决' }, { n: 2, status: '进行中' }, { n: 3, status: '搁置' },
    { n: 4, status: '进行中' }, { n: 5, status: '待确认' },
  ];
  const groups = groupByStatus(items);
  assert.deepEqual(groups.map((g) => g.status), ['进行中', '搁置', '已解决', '其他']);
  assert.deepEqual(groups.map((g) => g.items.length), [2, 1, 1, 1]);
  // 组内保持原有顺序（按日期新到旧）
  assert.deepEqual(groups[0].items.map((x) => x.n), [2, 4]);
  // 空组不出现
  assert.deepEqual(groupByStatus([{ status: '进行中' }]).map((g) => g.status), ['进行中']);
  assert.deepEqual(groupByStatus([]), []);
});

test('学习页：笔记按主题分组，没主题的归到其他', () => {
  const notes = [
    { title: 'a', group: 'cmdb' }, { title: 'b', group: 'docker' },
    { title: 'c', group: 'cmdb' }, { title: 'd', group: '' },
  ];
  const groups = groupByTopic(notes);
  assert.deepEqual(groups.map((g) => g.topic), ['cmdb', 'docker', '其他']);
  assert.deepEqual(groups.map((g) => g.items.length), [2, 1, 1]);
  assert.deepEqual(groupByTopic([]), []);
});

// ---------- 学习路线：按步骤的路线图 ----------
test('parseRoadmap 切出步骤、节点、说明和附录', () => {
  const md = `> 目标：一句话

## 第 1 步 概念（约 1h）
- [x] 配置项、属性
- [ ] 唯一标识
- [-] 用不上的节点
    > 说明行

## 第 2 步 数据模型
- [ ] 模型与继承

## 附：命令速查
- [ ] 这一条不是节点`;
  const rm = parseRoadmap(md);
  assert.equal(rm.steps.length, 2);
  assert.deepEqual(rm.steps[0].nodes.map((n) => [n.text, n.done]), [['配置项、属性', true], ['唯一标识', false], ['用不上的节点', true]]);
  assert.equal(rm.steps[0].title, '概念（约 1h）');
  // 缩进 4 格以上的行挂在上面那个知识点下，不再算步骤说明
  assert.match(rm.steps[0].nodes[2].notes, /说明行/);
  assert.equal(rm.steps[0].notes.trim(), '');
  assert.equal(rm.extras.length, 1);
  assert.equal(rm.extras[0].title, '附：命令速查');
  assert.equal(rm.extras[0].lines.includes('- [ ] 这一条不是节点'), true);
  assert.match(rm.intro, /目标：一句话/);
});

test('stepStates 整步完成才解锁下一步，未展开的步骤标 unplanned', () => {
  const rm = parseRoadmap(`## 第 1 步 概念
- [x] a
- [x] b

## 第 2 步 数据模型
- [ ] c
- [ ] d

## 第 3 步 采集

## 第 4 步 判定`);
  const st = stepStates(rm.steps);
  assert.deepEqual(st.map((s) => s.state), ['done', 'current', 'locked', 'locked']);
  const pr = roadmapProgress(st);
  assert.deepEqual([pr.done, pr.total, pr.stepsDone, pr.stepsTotal], [2, 4, 1, 4]);
  assert.deepEqual(pr.steps.map((x) => x.state), ['done', 'current', 'locked', 'locked']);

  // 第 1 步没做完，后面全部锁定
  const half = stepStates(parseRoadmap(`## 第 1 步 概念
- [x] a
- [ ] b

## 第 2 步 数据模型
- [ ] c`).steps);
  assert.deepEqual(half.map((s) => s.state), ['current', 'locked']);

  // 上一步全部完成、这一步还没展开 → unplanned
  const next = stepStates(parseRoadmap(`## 第 1 步 概念
- [x] a

## 第 2 步 数据模型
> 范围：模型、继承`).steps);
  assert.deepEqual(next.map((s) => s.state), ['done', 'unplanned']);
  assert.match(next[1].notes, /模型、继承/);
});

test('三份学习路线都是「第 1 步展开、其余锁定」', async () => {
  for (const f of ['cmdb', 'docker', 'k8s']) {
    const rm = parseRoadmap(await readFile(path.join(ROOT, `learning/roadmaps/${f}.md`), 'utf8'));
    const st = stepStates(rm.steps);
    assert.ok(st.length >= 3, `${f} 至少要有 3 个大步骤`);
    assert.ok(st[0].total > 0, `${f} 第 1 步要展开成节点`);
    assert.ok(st.slice(1).every((s) => s.nodes.length === 0), `${f} 后面几步暂不展开`);
    assert.ok(st.slice(1).every((s) => s.state === 'locked' || s.state === 'unplanned'), `${f} 后面几步应是锁定或待展开`);
  }
});

test('知识点下缩进的复选框是资料，单独计数，不算知识点', () => {
  const rm = parseRoadmap(`## 第 1 步 概念
- [x] 入门
    一句话说明
    - [x] 资料 A
    - [ ] 资料 B
    - [-] 资料 C
- [ ] 边界
    - [ ] 资料 D`);
  const [a, b] = rm.steps[0].nodes;
  assert.equal(rm.steps[0].nodes.length, 2);
  assert.match(a.notes, /一句话说明/);
  assert.deepEqual(a.res.map((r) => [r.text, r.done, r.skipped]), [['资料 A', true, false], ['资料 B', false, false], ['资料 C', true, true]]);
  assert.equal(b.res.length, 1);
  const one = roadmapProgress(stepStates(rm.steps));
  assert.deepEqual([one.done, one.total, one.stepsDone, one.stepsTotal], [1, 2, 0, 1]);
});
