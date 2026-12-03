import assert from 'node:assert/strict';
import test from 'node:test';
import { intensityRangeLabel, intensityScale } from '../app/intensity.ts';

const counts = [1, 3, 37, 42, 49, 62, 64, 71, 75, 76, 89];

test('等级：按当前范围的条数分布切档，不用固定阈值', () => {
  const scale = intensityScale(counts);
  assert.deepEqual(
    scale.steps.map((s) => s.level),
    [1, 2, 3, 4],
  );
  assert.equal(scale.level(0), 0);
  assert.equal(scale.level(1), 1);
  assert.equal(scale.level(37), 1);
  assert.equal(scale.level(42), 2);
  assert.equal(scale.level(62), 2);
  assert.equal(scale.level(64), 3);
  assert.equal(scale.level(75), 4);
  assert.equal(scale.level(89), 4);
  // 固定阈值下这些天几乎全是最高档；动态分档后四档都有内容
  for (const step of scale.steps) {
    assert.ok(
      counts.some((n) => scale.level(n) === step.level),
      `第 ${step.level} 级没有内容`,
    );
  }
});

test('等级：条数越大颜色越深', () => {
  const scale = intensityScale(counts);
  const levels = counts.map((n) => scale.level(n));
  for (let i = 1; i < levels.length; i++) {
    assert.ok(levels[i] >= levels[i - 1]);
  }
});

test('等级：只有一个条数时全用最浅一档，不为凑档硬拆', () => {
  const scale = intensityScale([3, 3, 3]);
  assert.equal(scale.level(3), 1);
  assert.equal(scale.tone(3), 1);
  assert.deepEqual(scale.steps, [{ level: 1, tone: 1, min: 3, max: null }]);
});

test('等级：数据很少时只分到实际需要的档数', () => {
  const scale = intensityScale([2, 5]);
  assert.equal(scale.level(2), 1);
  assert.equal(scale.level(5), 2);
  assert.equal(scale.steps.length, 2);
});

test('等级：档数不足时颜色铺满色阶，最深一档仍是深色', () => {
  const two = intensityScale([2, 5]);
  assert.equal(two.tone(2), 1);
  assert.equal(two.tone(5), 4);
  const three = intensityScale([2, 5, 9]);
  assert.deepEqual(
    three.steps.map((s) => s.tone),
    [1, 3, 4],
  );
  const four = intensityScale([2, 5, 9, 20]);
  assert.deepEqual(
    four.steps.map((s) => s.tone),
    [1, 2, 3, 4],
  );
  assert.equal(two.tone(0), 0);
});

test('等级：没有内容时只有 0 级', () => {
  const scale = intensityScale([0, 0]);
  assert.equal(scale.level(0), 0);
  assert.equal(scale.steps.length, 1);
});

test('等级：图例文字写清每档的条数范围', () => {
  const scale = intensityScale([1, 3, 37, 42, 49, 62, 64, 71, 75, 76, 89]);
  assert.deepEqual(scale.steps.map(intensityRangeLabel), [
    '1–41 条',
    '42–63 条',
    '64–74 条',
    '75+ 条',
  ]);
});
