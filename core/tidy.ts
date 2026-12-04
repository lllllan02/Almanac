import { sectionsOf } from './markdown/sections.ts';

/** 流水里的一条根条目：从行首 `- ` 开始，连同后面缩进的子要点 */
interface Block {
  lines: string[];
  /** 当天分钟数，没写时间时为 null */
  time: number | null;
}

export interface TidyResult {
  text: string;
  changed: boolean;
  /** 排不了的原因，比如有条目没写时间 */
  skipped?: string;
  /** 位置变了的条目数 */
  moved: number;
}

const ROOT_ITEM_RE = /^[-*]\s/;
const TIME_RE = /^[-*]\s+(\d{1,2}):(\d{2})\s/;

function timeOf(line: string): number | null {
  const m = line.match(TIME_RE);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * 把 `## 流水` 里的根条目按时间稳定排序，子要点跟着走。
 * 有条目没写时间时不动，返回 skipped；正文其它节和注释原样保留。
 */
export function tidyDay(md: string): TidyResult {
  const text = String(md ?? '');
  const lines = text.split('\n');
  const flow = sectionsOf(text).find((s) => s.name.includes('流水'));
  if (!flow) return { text, changed: false, moved: 0 };

  // sectionsOf 的 line 是标题的 1 基行号，正文第一行是 lines[line]
  const start = flow.line;
  const end = start + flow.lines.length;
  const body = lines.slice(start, end);
  // 节尾空行不跟条目走，留在最后
  const tail: string[] = [];
  while (body.length && body[body.length - 1].trim() === '') tail.unshift(body.pop() as string);

  const prologue: string[] = [];
  const blocks: Block[] = [];
  let cur: Block | null = null;
  for (const line of body) {
    if (ROOT_ITEM_RE.test(line)) {
      cur = { lines: [line], time: timeOf(line) };
      blocks.push(cur);
    } else if (cur) {
      cur.lines.push(line);
    } else {
      prologue.push(line);
    }
  }

  if (blocks.some((b) => b.time === null)) {
    return { text, changed: false, moved: 0, skipped: '有条目没写时间，先补时间再排' };
  }
  if (blocks.length < 2) return { text, changed: false, moved: 0 };

  const sorted = [...blocks].sort((a, b) => (a.time as number) - (b.time as number));
  const moved = sorted.filter((b, i) => b !== blocks[i]).length;
  if (!moved) return { text, changed: false, moved: 0 };

  const next = [
    ...lines.slice(0, start),
    ...prologue,
    ...sorted.flatMap((b) => b.lines),
    ...tail,
    ...lines.slice(end),
  ];
  return { text: next.join('\n'), changed: true, moved };
}
