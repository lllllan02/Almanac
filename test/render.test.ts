import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseConfig } from '../core/config.ts';
import { renderMarkdown } from '../core/markdown/render.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/repo');
const config = parseConfig(await readFile(path.join(ROOT, 'log.config.yaml'), 'utf8'));

test('渲染：标签变成可点击的 span，行内代码不算', () => {
  const html = renderMarkdown('今天 #work #done，色值 `#3f51c7`', { config });
  assert.match(html, /class="tag" data-tag="#work"/);
  assert.match(html, /<code>#3f51c7<\/code>/);
  assert.doesNotMatch(html.split('<code>')[0], /3f51c7/);
});

test('渲染：任务编号变成可复制标签', () => {
  const html = renderMarkdown('完成 T-001 的接口', { config });
  assert.match(html, /class="copy-chip task-id" data-copy="T-001"/);
});

test('渲染：跨仓库链接指向 #/doc/仓库:路径', () => {
  const html = renderMarkdown('[设计](audit-platform:docs/x.md)', { config });
  assert.match(html, /href="#\/doc\/audit-platform%3Adocs%2Fx\.md"/);
});

test('渲染：站内链接标 text-link，站外链接额外标 ext 并新开标签页', () => {
  const html = renderMarkdown(
    '[内](tasks/audit-collection.md) [外](https://example.com/a) [信](mailto:a@b.c)',
    { config },
  );
  assert.match(
    html,
    /href="#\/doc\/tasks%2Faudit-collection\.md" class="md-link text-link wikilink"/,
  );
  assert.doesNotMatch(html, /wikilink[^>]*target="_blank"/);
  assert.match(html, /class="md-link text-link ext" target="_blank" rel="noopener"/);
  assert.match(html, /href="mailto:a@b\.c" class="md-link text-link ext"/);
});

test('渲染：附件图片走 /attachments 并带灯箱标记', () => {
  const html = renderMarkdown('![图](attachments/2026-11-25-flow.png)', { config });
  assert.match(html, /src="\/attachments\/2026-11-25-flow.png"/);
  assert.match(html, /data-zoom=/);
});

test('渲染：勾选的任务项带 done，未勾选和不影响子任务', () => {
  const html = renderMarkdown('- [x] 已完成\n- [ ] 未完成\n- [x] 父项\n  - [ ] 子项', {
    config,
  });
  assert.match(
    html,
    /<li class="task-list-item done"><input type="checkbox" checked disabled> 已完成/,
  );
  assert.match(html, /<li class="task-list-item"><input type="checkbox" disabled> 未完成/);
  assert.match(
    html,
    /<li class="task-list-item done"><input type="checkbox" checked disabled> 父项/,
  );
  assert.match(html, /<li class="task-list-item"><input type="checkbox" disabled> 子项/);
});

test('渲染：脚本和危险属性被过滤', () => {
  const html = renderMarkdown('<script>alert(1)</script>\n\n[x](javascript:alert(1))', { config });
  assert.doesNotMatch(html, /<script/);
  assert.doesNotMatch(html, /javascript:/);
});

test('渲染：正文开头和标题相同的一级标题去掉', () => {
  const html = renderMarkdown('# 标题\n\n正文', { config, stripTitle: '标题' });
  assert.doesNotMatch(html, /<h1/);
  assert.match(html, /正文/);
});

test('渲染：console 命令后面的 output 折成「执行结果」', () => {
  const html = renderMarkdown(
    '```console\n$ docker build -t app .\n```\n\n```output\n[+] Building 0.1s\n```',
    { config },
  );
  assert.match(
    html,
    /<pre><code class="language-console hljs">\$ docker build -t app \.\n<\/code><\/pre>/,
  );
  assert.match(
    html,
    /<details class="term-out"><summary>执行结果<\/summary><pre><code class="language-output">\[\+\] Building 0\.1s<\/code><\/pre><\/details>/,
  );
});

test('渲染：输出里的 HTML 被转义，不会注入', () => {
  const html = renderMarkdown(
    '```console\n$ cat x\n```\n\n```output\n<img src=x onerror=alert(1)>\n```',
    { config },
  );
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /(?:&#x3C;|&lt;)img src=x onerror=alert\(1\)>/);
});

test('渲染：代码块按语言高亮，控制台块按 shell 着色', () => {
  const yaml = renderMarkdown('```yaml\nname: almanac\n# 注释\n```', { config });
  assert.match(yaml, /<code class="language-yaml hljs">/);
  assert.match(yaml, /<span class="hljs-attr">name:<\/span>/);
  assert.match(yaml, /<span class="hljs-string">almanac<\/span>/);
  assert.match(yaml, /<span class="hljs-comment"># 注释<\/span>/);

  const ts = renderMarkdown('```ts\nconst n: number = 1;\n```', { config });
  assert.match(ts, /<span class="hljs-keyword">const<\/span>/);
  assert.match(ts, /<span class="hljs-number">1<\/span>/);

  const go = renderMarkdown('```go\npackage main\nfunc main() { fmt.Println("hi") }\n```', {
    config,
  });
  assert.match(go, /<span class="hljs-keyword">package<\/span>/);
  assert.match(go, /<span class="hljs-title">main<\/span>/);
  assert.match(go, /<span class="hljs-string">"hi"<\/span>/);

  const cmd = renderMarkdown('```console\n$ npm test\n# 注释\n```', { config });
  assert.match(cmd, /<code class="language-console hljs">/);
  assert.match(cmd, /<span class="hljs-built_in">test<\/span>/);
  assert.match(cmd, /<span class="hljs-comment"># 注释<\/span>/);
});

test('渲染：未知语言、纯文本和命令输出不猜语言', () => {
  const unknown = renderMarkdown('```mermaid\ngraph TD\nA --> B\n```', { config });
  assert.match(unknown, /<code class="language-mermaid">graph TD\nA --> B\n<\/code>/);
  assert.doesNotMatch(unknown, /hljs|mermaid-/);

  for (const lang of ['text', 'output']) {
    const html = renderMarkdown(`\`\`\`${lang}\n普通文本\n\`\`\``, { config });
    assert.match(html, new RegExp(`<code class="language-${lang}">普通文本`));
    assert.doesNotMatch(html, /hljs/);
  }
});

test('渲染：output 前面不是命令块时保持为普通代码块', () => {
  const html = renderMarkdown('```output\n单独的输出\n```', { config });
  assert.doesNotMatch(html, /<details/);
  assert.match(html, /<code class="language-output">单独的输出/);
});

test('渲染：命令块后面不是 output 时不折叠', () => {
  const html = renderMarkdown('```console\n$ ls\n```\n\n```text\n普通文本\n```', { config });
  assert.doesNotMatch(html, /<details/);
  assert.match(html, /<code class="language-text">普通文本/);
});

test('渲染：==高亮==[^1] 变成旁注数字，脚注正文挪进隐藏区', () => {
  const html = renderMarkdown('内容按 ==digest==[^1] 存储。\n\n[^1]: 想问 **digest** 是什么。', {
    config,
  });
  assert.match(html, /<mark class="annot-mark" data-note="1">digest<button/);
  assert.match(html, /class="annot-ref" data-note="1"/);
  assert.match(html, /aria-label="查看批注 1"/);
  assert.doesNotMatch(html, /<section data-footnotes/);
  assert.doesNotMatch(html, /data-footnote-backref/);
  assert.match(html, /class="annot-store" hidden/);
  assert.match(html, /data-note="1"><\/?|<div class="annot-note" data-note="1">/);
  assert.match(html, /想问 <strong>digest<\/strong> 是什么/);
});

test('渲染：高亮可以包住行内代码', () => {
  const html = renderMarkdown('复用 ==`node:22` 那几层==[^2]。\n\n[^2]: 说明', { config });
  assert.match(html, /<mark class="annot-mark" data-note="2"><code>node:22<\/code>/);
});

test('渲染：落单的 == 原样保留', () => {
  const html = renderMarkdown('这里只有一个 == 符号。', { config });
  assert.match(html, /这里只有一个 == 符号。/);
  assert.doesNotMatch(html, /annot-mark/);
});

test('渲染：没有高亮的脚注也显示数字，正文不被脚注占用', () => {
  const html = renderMarkdown('一句话[^a]。\n\n[^a]: 备注', { config });
  assert.match(html, /<button type="button" class="annot-ref" data-note="a"/);
  assert.doesNotMatch(html, /class="footnotes"/);
});

test('渲染：周计划把计划项拆成标题、说明、资料三层', () => {
  const md = [
    '## 计划',
    '- [ ] **第一项**（约 1h）',
    '    - 看懂一件事',
    '    - [ ] [资料](https://example.com/a)：看第一节（约 20min）',
    '    - [-] [手册](https://example.com/b)：按需查',
    '',
    '## 小结',
    '- 普通列表保持原样',
  ].join('\n');
  const html = renderMarkdown(md, { config, kind: 'weekly' });
  assert.match(html, /<ul class="week-plan">/);
  assert.match(html, /<li class="task-list-item week-item">/);
  assert.match(
    html,
    /<p class="week-head"><input type="checkbox" disabled> <strong>第一项<\/strong><span class="wk-dur">1h<\/span><\/p>/,
  );
  assert.match(
    html,
    /<div class="wk-label wk-label-block">说明<\/div><ul class="week-notes"><li class="week-note">看懂一件事<\/li><\/ul>/,
  );
  assert.match(
    html,
    /<details class="week-res" open><summary><span class="wk-label">资料<\/span><span class="wk-count">1\/2<\/span><\/summary>/,
  );
  assert.match(
    html,
    /<span class="wk-mat-title"><a [^>]*>资料<\/a><span class="wk-dur">20min<\/span><\/span><span class="wk-mat-hint">看第一节<\/span>/,
  );
  assert.match(
    html,
    /<li class="week-skip week-material"><span class="wk-mat-body"><span class="wk-mat-title"><span class="wk-chip">跳过<\/span> <a [^>]*>手册<\/a><\/span><span class="wk-mat-hint">按需查<\/span>/,
  );
  assert.match(html, /<h2[^>]*>小结<\/h2>\n<ul>\n<li>普通列表保持原样<\/li>/);
});

test('渲染：紧凑列表里的周计划项也有标题行', () => {
  const html = renderMarkdown('## 计划\n- [ ] **一项**（约 1h）\n    - 说明文字', {
    config,
    kind: 'weekly',
  });
  assert.match(
    html,
    /<p class="week-head"><input[^>]*> <strong>一项<\/strong><span class="wk-dur">1h<\/span><\/p>/,
  );
  assert.match(html, /<li class="week-note">说明文字<\/li>/);
});

test('渲染：不是周计划时计划列表保持普通 Markdown', () => {
  const html = renderMarkdown('## 计划\n- [ ] 一件事\n    - 说明', { config });
  assert.doesNotMatch(html, /week-plan|week-item|wk-meter/);
});
