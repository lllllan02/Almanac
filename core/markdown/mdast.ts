import type { Root } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

const processor = unified().use(remarkParse).use(remarkGfm);

/** Markdown → mdast（GFM：表格、删除线、任务列表）。纯函数，不渲染 HTML。 */
export function parseMarkdown(text: string): Root {
  return processor.parse(text) as Root;
}
