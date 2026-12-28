import assert from 'node:assert/strict';
import test from 'node:test';
import { hasReadMark, setReadMark } from '../core/read.ts';

test('read mark：添加、移除，保留其他字段和正文', () => {
  const md = '---\ntitle: 标题\nupdated: 2026-12-01 10:00:00\n---\n\n正文\n';
  const marked = setReadMark(md, true);
  assert.match(marked, /title: 标题\nupdated: 2026-12-01 10:00:00\nread: true\n---/);
  assert.ok(hasReadMark(marked));
  assert.equal(setReadMark(marked, true), marked);
  assert.equal(setReadMark(marked, false), md);
  assert.ok(!hasReadMark(md));
});

test('read mark：没有 frontmatter 时创建', () => {
  const out = setReadMark('# 标题\n正文\n', true);
  assert.equal(out, '---\nread: true\n---\n# 标题\n正文\n');
  assert.equal(setReadMark(out, false), '# 标题\n正文\n');
});
