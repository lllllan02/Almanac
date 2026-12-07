import { parseFrontMatter } from './frontmatter.ts';

/**
 * 批注的源文件操作：`==高亮==[^1]` 加文末 `[^1]: 内容`。
 *
 * 只做字符串层面的插入 / 替换 / 删除，不碰其他内容；调用方负责读写文件。
 * 锚点用「选中的文字 + 前后文」定位，避免同名文字插错位置。
 */

const DEF_RE = /^\[\^([A-Za-z0-9_-]+)\]:[ \t]*(.*)$/;
const REF_RE = /\[\^([A-Za-z0-9_-]+)\]/g;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;

export interface AnnotationInput {
  /** 页面上选中的文字 */
  quote: string;
  /** 批注内容，可以多行 */
  note: string;
  /** 选区前后的文字，用来区分同一句话出现的多次 */
  before?: string;
  after?: string;
  /** 写进 frontmatter 的 updated */
  now?: string;
}

export interface Annotation {
  id: string;
  note: string;
}

export class AnnotationError extends Error {}

export function listAnnotations(md: string): Annotation[] {
  const { body } = split(md);
  return definitions(body).map(({ id, note }) => ({ id, note }));
}

/** 新增：把选中文字包成 `==…==[^n]`，在文末补定义 */
export function addAnnotation(md: string, input: AnnotationInput): { text: string; id: string } {
  const quote = input.quote.trim();
  const note = input.note.trim();
  if (!quote) throw new AnnotationError('没有选中文字');
  if (!note) throw new AnnotationError('批注内容是空的');
  if (quote.includes('\n')) throw new AnnotationError('一次批注一句话，不要跨行选');

  const { head, body } = split(md);
  const hit = locate(body, quote, input.before ?? '', input.after ?? '');
  const id = String(nextId(body));
  const wrapped = `==${body.slice(hit.start, hit.end)}==[^${id}]`;
  const next = `${body.slice(0, hit.start)}${wrapped}${body.slice(hit.end)}`;
  const text = withUpdated(head + appendDefinition(next, id, note), input.now);
  return { text, id };
}

export function updateAnnotation(md: string, id: string, note: string, now?: string): string {
  const value = note.trim();
  if (!value) throw new AnnotationError('批注内容是空的');
  const { head, body } = split(md);
  const def = definitions(body).find((d) => d.id === id);
  if (!def) throw new AnnotationError('批注不存在');
  const next = `${body.slice(0, def.start)}${formatDefinition(id, value)}${body.slice(def.end)}`;
  return withUpdated(head + next, now);
}

export function removeAnnotation(md: string, id: string, now?: string): string {
  const { head, body } = split(md);
  if (!definitions(body).some((d) => d.id === id)) throw new AnnotationError('批注不存在');

  const ref = new RegExp(`\\[\\^${escapeRegExp(id)}\\]`, 'g');
  let next = body;
  const defs = definitions(body);
  const refs = [...next.matchAll(ref)]
    .map((m) => m.index ?? -1)
    .filter((i) => i >= 0 && !defs.some((d) => i >= d.start && i < d.end));
  for (const index of refs.reverse()) next = unwrapHighlight(next, index, id.length + 3);

  const shifted = definitions(next).find((d) => d.id === id);
  if (shifted) next = `${next.slice(0, shifted.start)}${next.slice(shifted.end)}`;
  next = `${next.replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '')}\n`;
  return withUpdated(head + next, now);
}

/** 把 `==文字==[^n]` 拆回 `文字` */
function unwrapHighlight(body: string, refIndex: number, refLength: number): string {
  const withoutRef = body.slice(0, refIndex) + body.slice(refIndex + refLength);
  const close = body.lastIndexOf('==', refIndex - 1);
  if (close < 0 || body.slice(close + 2, refIndex).trim() !== '') return withoutRef;
  const open = body.lastIndexOf('==', close - 1);
  if (open < 0) return withoutRef;
  return (
    body.slice(0, open) +
    body.slice(open + 2, close) +
    body.slice(close + 2, refIndex) +
    body.slice(refIndex + refLength)
  );
}

interface Definition {
  id: string;
  note: string;
  start: number;
  end: number;
}

function definitions(body: string): Definition[] {
  const lines = body.split('\n');
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const out: Definition[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(DEF_RE);
    if (!m) continue;
    const note: string[] = [m[2]];
    let last = i;
    while (last + 1 < lines.length && /^(?: {4}|\t)/.test(lines[last + 1])) {
      last += 1;
      note.push(lines[last].replace(/^(?: {4}|\t)/, ''));
    }
    out.push({
      id: m[1],
      note: note.join('\n').trim(),
      start: starts[i],
      end: lineEnd(starts, lines, last),
    });
    i = last;
  }
  return out;
}

function lineEnd(starts: number[], lines: string[], index: number): number {
  return starts[index] + lines[index].length + (index < lines.length - 1 ? 1 : 0);
}

function formatDefinition(id: string, note: string): string {
  const [first, ...rest] = note.split('\n');
  return `${[`[^${id}]: ${first}`, ...rest.map((line) => `    ${line}`)].join('\n')}\n`;
}

function appendDefinition(body: string, id: string, note: string): string {
  const text = body.replace(/\s+$/, '');
  const lastLine = text.split('\n').pop() ?? '';
  const separator = DEF_RE.test(lastLine) ? '\n' : '\n\n';
  return `${text}${separator}${formatDefinition(id, note)}`;
}

function nextId(body: string): number {
  let max = 0;
  const ids = [
    ...definitions(body).map((d) => d.id),
    ...[...body.matchAll(REF_RE)].map((m) => m[1]),
  ];
  for (const id of ids) {
    if (/^\d+$/.test(id)) max = Math.max(max, Number(id));
  }
  return max + 1;
}

function split(md: string): { head: string; body: string } {
  const { body } = parseFrontMatter(md);
  return { head: md.slice(0, md.length - body.length), body };
}

function withUpdated(head: string, now?: string): string {
  if (!now) return head;
  return head.replace(/^updated:.*$/m, `updated: ${now}`);
}

interface Hit {
  start: number;
  end: number;
}

function locate(body: string, quote: string, before: string, after: string): Hit {
  const lines = body.split('\n');
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }

  const candidates: (Hit & { score: number })[] = [];
  const seen = new Set<string>();
  const add = (start: number, end: number, score: number) => {
    const key = `${start}:${end}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ start, end, score });
  };

  // 1. 原文里直接有这段字（纯文字，最常见）
  for (let i = body.indexOf(quote); i >= 0; i = body.indexOf(quote, i + 1)) {
    if (inFence(lines, lineOf(starts, i))) continue;
    add(i, i + quote.length, contextScore(body, i, quote.length, before, after));
  }

  // 2. 把行内 Markdown 去掉再找：选中的字里夹着 `代码`、**加粗**、[链接](…) 时走这里
  lines.forEach((line, index) => {
    if (inFence(lines, index)) return;
    const projected = projectLine(line);
    if (!projected.text.includes(quote)) return;
    for (let k = projected.text.indexOf(quote); k >= 0; k = projected.text.indexOf(quote, k + 1)) {
      const start = starts[index] + projected.map[k];
      const end = starts[index] + projected.map[k + quote.length - 1] + 1;
      add(start, end, contextScore(projected.text, k, quote.length, before, after));
    }
  });

  if (!candidates.length) {
    throw new AnnotationError('原文里找不到这段文字，可能已经被改过');
  }
  candidates.sort((a, b) => b.score - a.score);
  if (candidates[0].score === 0 && candidates.length > 1) {
    throw new AnnotationError('这段文字出现了多次，多选几个字再试');
  }

  let { start, end } = candidates[0];
  const line = lineOf(starts, start);
  const lineStart = starts[line];
  // 选区压到行内语法的一部分时，扩成整个 `代码` / **加粗** / [链接](…)，免得把标记拆坏
  for (let guard = 0; guard < 6; guard += 1) {
    let changed = false;
    for (const span of syntaxSpans(lines[line])) {
      const from = lineStart + span.start;
      const to = lineStart + span.end;
      if (to <= start || end <= from) continue;
      if (from < start || end < to) {
        start = Math.min(start, from);
        end = Math.max(end, to);
        changed = true;
      }
    }
    if (!changed) break;
  }

  if (insideHighlight(body, start, end)) {
    throw new AnnotationError('这段已经有批注了');
  }
  // 选区只是蹭到已有批注（高亮或脚注引用）的一部分时，插进去会把原来的标记拆坏
  const clash = existingSpans(body).find((span) => span.start < end && start < span.end);
  if (clash) {
    throw new AnnotationError('选区里有已经存在的批注，先删掉那条再试');
  }
  return { start, end };
}

/** 每一行里已有的高亮和脚注引用，按原文偏移给出区间 */
function existingSpans(body: string): Span[] {
  const out: Span[] = [];
  let offset = 0;
  for (const line of body.split('\n')) {
    for (const m of line.matchAll(/==[^=\n]+?==/g)) {
      const at = offset + (m.index ?? 0);
      out.push({ start: at, end: at + m[0].length });
    }
    for (const m of line.matchAll(/\[\^[^\]\s]+\]/g)) {
      const at = offset + (m.index ?? 0);
      out.push({ start: at, end: at + m[0].length });
    }
    offset += line.length + 1;
  }
  return out;
}

interface Projection {
  text: string;
  map: number[];
}

/** 一行的纯文字形式，并记下每个字在原文里的位置 */
function projectLine(line: string): Projection {
  let text = '';
  const map: number[] = [];
  const push = (ch: string, raw: number) => {
    text += ch;
    map.push(raw);
  };
  let i = 0;
  const prefix = line.match(/^\s*(?:#{1,6}\s+|>\s?|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)/);
  if (prefix) i = prefix[0].length;
  while (i < line.length) {
    const ch = line[i];
    if (ch === '\\' && i + 1 < line.length && /[\\`*_{}[\]()#+\-.!|~]/.test(line[i + 1])) {
      push(line[i + 1], i + 1);
      i += 2;
      continue;
    }
    if (ch === '`') {
      const run = line.slice(i).match(/^`+/)?.[0].length ?? 1;
      const close = line.indexOf('`'.repeat(run), i + run);
      if (close > -1) {
        for (let j = i + run; j < close; j += 1) push(line[j], j);
        i = close + run;
        continue;
      }
    }
    if (ch === '!' && line[i + 1] === '[') {
      const image = line.slice(i).match(/^!\[([^\]]*)\]\([^)]*\)/);
      if (image) {
        for (let k = 0; k < image[1].length; k += 1) push(image[1][k], i + 2 + k);
        i += image[0].length;
        continue;
      }
    }
    if (ch === '[') {
      const footnote = line.slice(i).match(/^\[\^[^\]]+\]/);
      if (footnote) {
        i += footnote[0].length;
        continue;
      }
      const link = line.slice(i).match(/^\[([^\]]*)\]\([^)]*\)/);
      if (link) {
        for (let k = 0; k < link[1].length; k += 1) push(link[1][k], i + 1 + k);
        i += link[0].length;
        continue;
      }
    }
    if (ch === '=' && line[i + 1] === '=') {
      // 已有批注的高亮标记，投影时去掉，选中相邻文字还能定位
      i += 2;
      continue;
    }
    if (ch === '_' && /\w/.test(line[i - 1] ?? '') && /\w/.test(line[i + 1] ?? '')) {
      push(ch, i);
      i += 1;
      continue;
    }
    if (ch === '*' || ch === '~' || ch === '_') {
      const run = line.slice(i).match(/^(\*{1,3}|~{2}|_{1,2})/)?.[0] ?? '';
      if (run) {
        i += run.length;
        continue;
      }
    }
    push(ch, i);
    i += 1;
  }
  return { text, map };
}

/** 行内语法占据的区间：代码、链接、图片、成对的强调 / 删除线标记 */
function syntaxSpans(line: string): Span[] {
  const spans: Span[] = [];
  for (const m of line.matchAll(/(`+)([^`]*?)\1/g)) {
    const at = m.index ?? 0;
    spans.push({ start: at, end: at + m[0].length });
  }
  for (const m of line.matchAll(/!?\[[^\]]*\]\([^)]*\)/g)) {
    const at = m.index ?? 0;
    spans.push({ start: at, end: at + m[0].length });
  }
  const open = new Map<string, number>();
  for (const m of line.matchAll(/(\*\*\*|\*\*|\*|___|__|_|~~)/g)) {
    const mark = m[0];
    const at = m.index ?? 0;
    const from = open.get(mark);
    if (from !== undefined) {
      spans.push({ start: from, end: at + mark.length });
      open.delete(mark);
    } else {
      open.set(mark, at);
    }
  }
  return spans;
}

/** 选区是否已经落在一条 `==…==` 里，避免把高亮再套一层 */
function insideHighlight(body: string, start: number, end: number): boolean {
  const paraStart = body.lastIndexOf('\n\n', start) + 2;
  const paraEnd = body.indexOf('\n\n', end);
  const limit = paraEnd < 0 ? body.length : paraEnd;
  const delimiters = body.slice(paraStart, start).match(/==/g)?.length ?? 0;
  const close = body.indexOf('==', end);
  return delimiters % 2 === 1 && close >= 0 && close < limit;
}

function lineOf(starts: number[], index: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (starts[mid] <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** 匹配位置是否落在围栏代码块里 */
function inFence(lines: string[], line: number): boolean {
  let fence: string | null = null;
  for (let i = 0; i <= line; i += 1) {
    const m = lines[i].match(FENCE_RE);
    if (!m) continue;
    const mark = m[1][0];
    if (!fence) fence = mark;
    else if (fence === mark) fence = null;
  }
  return fence !== null;
}

interface Span {
  start: number;
  end: number;
}

function contextScore(
  body: string,
  index: number,
  length: number,
  before: string,
  after: string,
): number {
  const norm = (s: string) => s.replace(/\s+/g, '');
  const prefix = norm(before).slice(-12);
  const suffix = norm(after).slice(0, 12);
  let score = 0;
  if (prefix) {
    const actual = norm(body.slice(Math.max(0, index - 80), index));
    for (let n = Math.min(prefix.length, actual.length); n > 0; n -= 1) {
      if (actual.endsWith(prefix.slice(-n))) {
        score += n;
        break;
      }
    }
  }
  if (suffix) {
    const actual = norm(body.slice(index + length, index + length + 80));
    for (let n = Math.min(suffix.length, actual.length); n > 0; n -= 1) {
      if (actual.startsWith(suffix.slice(0, n))) {
        score += n;
        break;
      }
    }
  }
  return score;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function annotationIds(md: string): string[] {
  return [...md.matchAll(REF_RE)].map((m) => m[1]);
}
