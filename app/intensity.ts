/**
 * 颜色等级：按当前范围里出现过的条数动态切档，替代固定的
 * `<2 / <4 / <7` 阈值，避免大部分日子都落在同一档、看不出深浅。
 *
 * 0 条固定为 0 级（没有内容）；1–maxLevel 级把范围内出现过的
 * 条数从少到多平分，分界只落在真实出现过的条数上：
 * - 同一个条数颜色一致，不会为了凑档把同一条数拆开；
 * - 只要范围内有两种以上的条数，就至少会用到两种颜色；
 * - 用到的每一级都至少有一天。
 *
 * 实际档数不足 maxLevel（如一个月只有两天）时，颜色按档位在整条
 * 色阶上铺开，最深一档仍然用最深的颜色，不会全都停在浅色。
 */

export type IntensityStep = {
  level: number;
  /** 颜色深浅 1–maxLevel；档数不足时按比例铺开 */
  tone: number;
  /** 这一级包含的最小条数 */
  min: number;
  /** 这一级包含的最大条数；null 表示没有上限 */
  max: number | null;
};

export type IntensityScale = {
  level: (count: number) => number;
  /** 颜色深浅 0（无内容）或 1–maxLevel */
  tone: (count: number) => number;
  /** 实际用到的等级，用于画图例 */
  steps: IntensityStep[];
};

export const intensityRangeLabel = (step: IntensityStep): string =>
  step.max === null ? `${step.min}+ 条` : `${step.min}–${step.max} 条`;

export function intensityScale(counts: number[], maxLevel = 4): IntensityScale {
  const values = counts.filter((n) => n > 0).sort((a, b) => a - b);
  const distinct = [...new Set(values)];

  // 每级的起点条数：把不同条数按档位等分，最多分 maxLevel 级
  const boundaries = Math.min(maxLevel - 1, distinct.length - 1);
  const starts: number[] = [];
  for (let i = 1; i <= boundaries; i++) {
    const index = Math.min(distinct.length - 1, Math.round((i * distinct.length) / maxLevel));
    const value = distinct[index];
    if (!starts.length || value > starts[starts.length - 1]) starts.push(value);
  }

  const level = (n: number): number => {
    if (!(n > 0)) return 0;
    let result = 1;
    for (const start of starts) if (n >= start) result++;
    return result;
  };

  const steps: IntensityStep[] = [];
  for (let i = 1; i <= starts.length + 1; i++) {
    steps.push({
      level: i,
      tone: 0,
      min: i === 1 ? (values[0] ?? 1) : starts[i - 2],
      max: i <= starts.length ? starts[i - 1] - 1 : null,
    });
  }
  // 档数不足时把颜色铺满整条色阶，保证最深一档还是深色
  for (const [i, step] of steps.entries()) {
    step.tone = steps.length === 1 ? 1 : 1 + Math.round((i / (steps.length - 1)) * (maxLevel - 1));
  }

  const tone = (n: number): number => {
    const lv = level(n);
    return lv === 0 ? 0 : steps[lv - 1].tone;
  };

  return { level, tone, steps };
}
