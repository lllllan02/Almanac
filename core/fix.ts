import { sectionsOf } from './markdown/sections.ts';

/** 和 lint 的 `entry-long` 保持一致 */
export const TITLE_LIMIT = 120;

export interface FixResult {
  text: string;
  /** 拆开了几条 */
  split: number;
  /** 行号（1 基）→ 找不到可切的标点 */
  stuck: number[];
}

const ROOT_ITEM_RE = /^([-*])\s+/;
const PUNCT = new Set(['，', '；', '。']);

/** 行内代码、链接、加粗、HTML 标签里的标点不能当切分点 */
function unsafe(title: string): boolean[] {
  const mask = new Array<boolean>(title.length).fill(false);
  const mark = (from: number, to: number) => {
    for (let i = Math.max(0, from); i < Math.min(title.length, to); i++) mask[i] = true;
  };
  for (let i = 0; i < title.length; i++) {
    if (title[i] === '`') {
      let run = 1;
      while (title[i + run] === '`') run++;
      const close = title.indexOf('`'.repeat(run), i + run);
      if (close > -1) {
        mark(i, close + run);
        i = close + run - 1;
      }
    } else if (title[i] === '[') {
      const close = title.indexOf('](', i);
      if (close > -1) {
        const end = title.indexOf(')', close + 2);
        if (end > -1) {
          mark(i, end + 1);
          i = end;
        }
      }
    } else if (title.startsWith('**', i)) {
      const close = title.indexOf('**', i + 2);
      if (close > -1) {
        mark(i, close + 2);
        i = close + 1;
      }
    } else if (title[i] === '<') {
      const close = title.indexOf('>', i + 1);
      if (close > -1) {
        mark(i, close + 1);
        i = close;
      }
    }
  }
  return mask;
}

/** 标题里元数据（时间、标签、任务链接）到正文的分界 */
function contentStart(title: string): number {
  let i = 0;
  const time = title.match(/^\d{1,2}:\d{2}\s+/);
  if (time) i += time[0].length;
  for (;;) {
    const rest = title.slice(i);
    const tag = rest.match(/^#[\p{L}\p{N}_-]+\s+/u);
    if (tag) {
      i += tag[0].length;
      continue;
    }
    const link = rest.match(/^\[[^\]]*\]\([^)]*\)\s+/u);
    if (link) {
      i += link[0].length;
      continue;
    }
    break;
  }
  return i;
}

/** 在标题里找最后一个可切分的标点，切完第一段不超过 120 字，且正文至少留 12 字 */
function cutAt(title: string): number {
  const mask = unsafe(title);
  const start = contentStart(title);
  let best = -1;
  for (let i = 0; i < title.length && i + 1 <= TITLE_LIMIT; i++) {
    if (PUNCT.has(title[i]) && !mask[i] && i + 1 - start >= 12) best = i + 1;
  }
  return best;
}

/**
 * 把流水里超过 120 字的根条目按标点拆成「标题 + 子要点」。
 * 只挪位置、不删字；子要点缩进 4 个空格，放在原条目下面一行。
 */
export function fixDay(md: string): FixResult {
  const text = String(md ?? '');
  const lines = text.split('\n');
  const flow = sectionsOf(text).find((s) => s.name.includes('流水'));
  if (!flow) return { text, split: 0, stuck: [] };

  // sectionsOf 的 line 是标题的 1 基行号，正文第一行是 lines[line]
  const start = flow.line;
  const end = start + flow.lines.length;
  const out: string[] = lines.slice(0, start);
  let split = 0;
  const stuck: number[] = [];

  for (let i = start; i < end; i++) {
    const line = lines[i];
    const head = line.match(ROOT_ITEM_RE);
    if (!head) {
      out.push(line);
      continue;
    }
    const afterBullet = line.slice(head[0].length);
    const time = afterBullet.match(/^\d{1,2}:\d{2}\s+/);
    const offset = head[0].length + (time ? time[0].length : 0);
    const title = line.slice(offset);
    if (title.length <= TITLE_LIMIT) {
      out.push(line);
      continue;
    }
    const cut = cutAt(title);
    if (cut < 0) {
      stuck.push(i + 1);
      out.push(line);
      continue;
    }
    out.push(line.slice(0, offset + cut).replace(/\s+$/, ''));
    out.push(`    - ${title.slice(cut).trim()}`);
    split++;
  }

  out.push(...lines.slice(end));
  return { text: out.join('\n'), split, stuck };
}
