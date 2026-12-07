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
