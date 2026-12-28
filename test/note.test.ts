import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNote } from '../core/parse/note.ts';

const config = { repos: {}, status: {}, domains: {}, types: {} } as never;

test('note：pinned 只在显式为 true 时生效', () => {
  const md = '---\ntitle: 资料\ntype: note\npinned: true\n---\n\n正文\n';
  assert.equal(parseNote(md, 'learning/notes/a.md', config).pinned, true);
  const plain = '---\ntitle: 笔记\ntype: note\n---\n\n正文\n';
  assert.equal(parseNote(plain, 'learning/notes/b.md', config).pinned, false);
  const str = '---\ntitle: 笔记\ntype: note\npinned: "true"\n---\n\n正文\n';
  assert.equal(parseNote(str, 'learning/notes/c.md', config).pinned, false);
});
