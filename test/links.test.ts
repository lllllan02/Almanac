import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseConfig } from '../core/config.ts';
import { classifyLink, linkExists, linksOf } from '../core/links.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/repo');
const config = parseConfig(await readFile(path.join(ROOT, 'log.config.yaml'), 'utf8'));

test('链接：归类', () => {
  assert.equal(classifyLink('learning/notes/cmdb-boundary.md', config).kind, 'local');
  assert.equal(classifyLink('audit-platform:docs/x.md', config).kind, 'repo');
  assert.equal(classifyLink('https://example.com/a?b=1', config).kind, 'external');
  assert.equal(classifyLink('attachments/a.png', config).kind, 'attachment');
  assert.equal(classifyLink('#/doc/x', config).kind, 'anchor');
});

test('链接：旧绝对路径识别成跨仓库并打标', () => {
  const link = classifyLink('/home/sutongbo/hik/audit-platform/docs/x.md', config);
  assert.equal(link.kind, 'repo');
  assert.equal(link.repo, 'audit-platform');
  assert.equal(link.path, 'docs/x.md');
  assert.equal(link.absolute, true);
});

test('链接：存在性', async () => {
  assert.equal(
    await linkExists(classifyLink('learning/notes/cmdb-boundary', config), ROOT, config),
    true,
  );
  assert.equal(
    await linkExists(classifyLink('learning/notes/nope.md', config), ROOT, config),
    false,
  );
});

test('链接：从文档里全部取出', async () => {
  const md = await readFile(path.join(ROOT, 'docs/links.md'), 'utf8');
  const links = linksOf(md, config);
  assert.equal(links.length, 6);
  assert.equal(links.filter((l) => l.absolute).length, 1);
});
