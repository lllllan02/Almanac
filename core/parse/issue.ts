import { docTitle, list, parseFrontMatter, str } from '../frontmatter.ts';
import { linksOf } from '../links.ts';
import type { Config, Issue } from '../model.ts';

export function parseIssue(md: string, filePath: string, config: Config): Issue {
  const { meta, body, bodyLine } = parseFrontMatter(md);
  const fromBody =
    body
      .match(/状态[:：]\s*(.+)/)?.[1]
      ?.replace(/<!--.*?-->/g, '')
      .trim() ?? '';
  const created = str(meta, 'created');
  return {
    kind: 'issue',
    path: filePath,
    title: docTitle(meta, body, filePath),
    status: str(meta, 'status') || fromBody || '进行中',
    task: str(meta, 'task'),
    date: (created || filePath.match(/(\d{4}-\d{2}-\d{2})/)?.[1] || '').slice(0, 10),
    created,
    updated: str(meta, 'updated'),
    tags: list(meta, 'tags'),
    links: linksOf(body, config, bodyLine),
    frontmatter: meta,
    body,
  };
}
