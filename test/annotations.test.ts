import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AnnotationError,
  addAnnotation,
  listAnnotations,
  removeAnnotation,
  updateAnnotation,
} from '../core/annotations.ts';

const BASE = `---\ntitle: 笔记\nupdated: 2026-12-07 13:00:00\n---\n\n第一段提到 docker 层。\n第二段也提到 docker 层，还有 \`node:22\`。\n`;

test('批注：按前后文选中第二次出现的同一句话', () => {
  const out = addAnnotation(BASE, {
    quote: 'docker 层',
    note: '哪一层？',
    before: '第二段也提到 ',
    after: '，还有',
    now: '2026-12-07 14:10:00',
  });
  assert.equal(out.id, '1');
  assert.match(out.text, /第一段提到 docker 层。/);
  assert.match(out.text, /第二段也提到 ==docker 层==\[\^1\]，还有/);
  assert.match(out.text, /updated: 2026-12-07 14:10:00/);
  assert.match(out.text, /\[\^1\]: 哪一层？/);
});

test('批注：整段行内代码一起高亮，编号从已有最大值往后排', () => {
  const first = addAnnotation(BASE, { quote: '第一段', note: '一' });
  const second = addAnnotation(first.text, {
    quote: 'node:22',
    note: '镜像名',
    before: '还有 ',
    after: '。',
  });
  assert.equal(second.id, '2');
  assert.match(second.text, /==`node:22`==\[\^2\]/);
});

test('批注：围栏代码里的文字拒绝批注', () => {
  const md = `${BASE}\n\`\`\`console\n$ docker pull node:22\n\`\`\`\n`;
  assert.throws(
    () => addAnnotation(md, { quote: 'docker pull', note: 'x' }),
    (err: unknown) => err instanceof AnnotationError,
  );
});

test('批注：找不到原文时给出可读错误', () => {
  assert.throws(() => addAnnotation(BASE, { quote: '不存在的句子', note: 'x' }), /找不到这段文字/);
});

test('批注：更新和删除都只动这一条', () => {
  const one = addAnnotation(BASE, { quote: '第一段', note: '旧内容' });
  const two = addAnnotation(one.text, {
    quote: 'node:22',
    note: '第二条',
    before: '还有 ',
    after: '。',
  });
  const updated = updateAnnotation(two.text, '1', '新内容\n第二行');
  assert.match(updated, /\[\^1\]: 新内容\n {4}第二行/);
  assert.match(updated, /\[\^2\]: 第二条/);

  const removed = removeAnnotation(updated, '1');
  assert.doesNotMatch(removed, /\[\^1\]/);
  assert.match(removed, /第一段提到 docker 层。/);
  assert.match(removed, /==`node:22`==\[\^2\]/);
  assert.deepEqual(listAnnotations(removed), [{ id: '2', note: '第二条' }]);
});

test('批注：删除后多余空行收掉', () => {
  const one = addAnnotation(BASE, { quote: '第一段', note: 'x' });
  const removed = removeAnnotation(one.text, '1');
  assert.doesNotMatch(removed, /\n{3,}/);
});

test('批注：已经高亮的句子不再套一层', () => {
  const one = addAnnotation(BASE, { quote: '第一段', note: 'x' });
  assert.throws(() => addAnnotation(one.text, { quote: '第一段', note: 'y' }), /已经有批注/);
});

test('批注：两条批注之间的正常文字还能批注', () => {
  const one = addAnnotation(BASE, { quote: '第一段', note: 'x' });
  const two = addAnnotation(one.text, { quote: '第二段', note: 'y' });
  const three = addAnnotation(two.text, {
    quote: '还有 ',
    note: 'z',
    before: '层，',
    after: '`node',
  });
  assert.match(three.text, /==还有==\[\^3\]/);
});

test('批注：选区里夹着行内代码时也能定位，并扩成整个代码段', () => {
  const md = `${BASE}\n还有 \`node:22\` 那几层。\n`;
  const out = addAnnotation(md, {
    quote: '还有 node:22 那几层',
    note: '共享层',
    before: '层，',
    after: '。',
  });
  assert.match(out.text, /==还有 `node:22` 那几层==\[\^1\]/);
});

test('批注：只选中加粗文字时扩到整组标记', () => {
  const md = `${BASE}\n这是 **重点** 内容。\n`;
  const out = addAnnotation(md, { quote: '重点', note: '标一下', before: '这是 ', after: ' 内容' });
  assert.match(out.text, /==\*\*重点\*\*==\[\^1\]/);
});

test('批注：选区跨过已有批注时提示先删旧的', () => {
  const one = addAnnotation(BASE, { quote: '第一段', note: 'x' });
  assert.throws(
    () => addAnnotation(one.text, { quote: '第一段提到 docker 层。', note: 'y' }),
    /已经存在的批注/,
  );
});

test('批注：紧挨着已有批注后面的句子仍可批注', () => {
  const one = addAnnotation(BASE, { quote: 'docker 层', note: 'x', before: '第一段提到 ' });
  const two = addAnnotation(one.text, { quote: '第二段也提到', note: 'y' });
  assert.match(two.text, /==第二段也提到==\[\^2\]/);
});
