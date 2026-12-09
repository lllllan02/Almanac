import type { Nodes, Root, Text } from 'mdast';
import { visit } from 'unist-util-visit';
import { parseMarkdown } from './mdast.ts';

/** `#work` 这种标签；前面必须是开头或空白 / 括号，避免 URL 片段、色值被当成标签 */
const TAG_RE = /(?:^|[\s(（])#([\p{L}\p{N}_-]+)/gu;
/** 3–8 位十六进制，是色值不是标签 */
const HEX_RE = /^[0-9a-f]{3,8}$/i;

export interface TagHit {
  tag: string;
  line: number;
}

function tagOf(raw: string): string | null {
  return HEX_RE.test(raw) ? null : raw;
}

/**
 * 从 mdast 里取标签：只看正文文本节点，跳过行内代码、代码块、HTML。
 * 这是修掉「色值 `#3f51c7` 被当成标签」的地方。
 */
export function tagsFromMdast(tree: Root, baseLine = 1): TagHit[] {
  const out: TagHit[] = [];
  visit(tree, (node: Nodes) => {
    if (node.type !== 'text') return;
    const text = (node as Text).value;
    const line = baseLine + (node.position?.start.line ?? 1) - 1;
    for (const m of text.matchAll(TAG_RE)) {
      const tag = tagOf(m[1]);
      if (tag) out.push({ tag, line });
    }
  });
  return out;
}

/** 一段纯文本（流水的标题行）里的标签；行内代码里的不算。 */
export function tagsFromText(text: string, baseLine = 1): TagHit[] {
  return tagsFromMdast(parseMarkdown(text), baseLine);
}

/** 只要标签字符串，顺序去重。 */
export function tagList(text: string): string[] {
  return [...new Set(tagsFromText(text).map((t) => t.tag))];
}

/** 行首一个标签：后面必须是空白或结尾，否则不算（`#id` 这种正文片段不误判） */
const LEADING_TAG_RE = /^#([\p{L}\p{N}_-]+)(?=\s|$)/u;

/**
 * 流水条目的元数据标签只认行首连续的一段。
 * 正文里的 `#id`（轮次）、`#4`（计划号）不是标签；行内代码和链接也不会出现在行首这一段里。
 */
export function leadingTags(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (true) {
    const m = rest.match(LEADING_TAG_RE);
    if (!m) break;
    const tag = tagOf(m[1]);
    if (tag) out.push(tag);
    rest = rest.slice(m[0].length).replace(/^\s+/, '');
  }
  return [...new Set(out)];
}
