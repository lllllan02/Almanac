import { docTitle, list, parseFrontMatter, str } from '../frontmatter.ts';
import { linksOf } from '../links.ts';
import { sectionOf } from '../markdown/sections.ts';
import type { Config, Weekly } from '../model.ts';

/** 文档里的复选框进度：[x] / [-] 算完成 */
export function checkboxProgress(md: string): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const line of String(md ?? '').split('\n')) {
    const m = line.match(/^\s*[-*]\s+\[([ xX-])\]/);
    if (!m) continue;
    total++;
    if (m[1].toLowerCase() !== ' ') done++;
  }
  return { done, total };
}

export function parseWeekly(md: string, filePath: string, config: Config): Weekly {
  const { meta, body, bodyLine } = parseFrontMatter(md);
  return {
    kind: 'weekly',
    path: filePath,
    title: docTitle(meta, body, filePath),
    status: str(meta, 'status'),
    created: str(meta, 'created'),
    updated: str(meta, 'updated'),
    tags: list(meta, 'tags'),
    focus: sectionOf(body, '本周重点', bodyLine).body,
    progress: checkboxProgress(body),
    links: linksOf(body, config, bodyLine),
    frontmatter: meta,
    body,
  };
}
