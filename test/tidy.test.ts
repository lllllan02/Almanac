import assert from 'node:assert/strict';
import test from 'node:test';
import { tidyDay } from '../core/tidy.ts';

const HEAD = `# 2026-12-04 周五

## 工作整理

## 其他整理

## 流水
<!-- - HH:MM #归属 #类型 内容 -->
`;

test('tidy：按时间排序，子要点跟着走，注释和节尾空行不动', () => {
  const md = `${HEAD}- 10:00 #work #done 甲
    - 甲的子项
- 09:00 #work #done 乙
    - 乙的子项
- 09:30 #work #done 丙
`;
  const result = tidyDay(md);
  assert.equal(result.changed, true);
  assert.equal(result.moved, 3);
  assert.equal(
    result.text,
    `${HEAD}- 09:00 #work #done 乙
    - 乙的子项
- 09:30 #work #done 丙
- 10:00 #work #done 甲
    - 甲的子项
`,
  );
});

test('tidy：顺序已对时不动', () => {
  const md = `${HEAD}- 09:00 #work #done 甲
- 09:30 #work #done 乙
`;
  const result = tidyDay(md);
  assert.equal(result.changed, false);
  assert.equal(result.text, md);
});

test('tidy：有条目没写时间时跳过', () => {
  const md = `${HEAD}- 10:00 #work #done 甲
- #work #done 没写时间
`;
  const result = tidyDay(md);
  assert.equal(result.changed, false);
  assert.equal(result.text, md);
  assert.match(result.skipped ?? '', /没写时间/);
});

test('tidy：同一分钟保持原顺序', () => {
  const md = `${HEAD}- 10:00 #work #done 甲
- 10:00 #work #done 乙
- 09:00 #work #done 丙
`;
  const result = tidyDay(md);
  assert.equal(result.changed, true);
  assert.ok(result.text.indexOf('甲') < result.text.indexOf('乙'));
  assert.ok(result.text.indexOf('丙') < result.text.indexOf('甲'));
});
