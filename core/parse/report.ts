import path from 'node:path';
import { docTitle, list, parseFrontMatter, str } from '../frontmatter.ts';
import { linksOf } from '../links.ts';
import type { Config, Report } from '../model.ts';

/** 有 period 按 period 判断级别；旧文件没有 period 时按文件名判断。 */
export function reportLevel(period: string, filePath: string): Report['level'] {
  const key = period || path.basename(filePath, '.md');
  if (/^\d{4}-W\d{2}$/.test(key)) return 'weekly';
  if (/^\d{4}-\d{2}$/.test(key)) return 'monthly';
  return 'other';
}

export function parseReport(md: string, filePath: string, config: Config): Report {
  const { meta, body, bodyLine } = parseFrontMatter(md);
  const key = path.basename(filePath, '.md');
  const period = str(meta, 'period') || key;
  return {
    kind: 'report',
    path: filePath,
    title: docTitle(meta, body, filePath),
    period,
    level: reportLevel(str(meta, 'period'), filePath),
    created: str(meta, 'created'),
    updated: str(meta, 'updated'),
    tags: list(meta, 'tags'),
    links: linksOf(body, config, bodyLine),
    frontmatter: meta,
    body,
  };
}
