import { docTitle, list, parseFrontMatter, str } from '../frontmatter.ts';
import { linksOf } from '../links.ts';
import type { Config, Note } from '../model.ts';

export function parseNote(md: string, filePath: string, config: Config): Note {
  const { meta, body, bodyLine } = parseFrontMatter(md);
  return {
    kind: 'note',
    path: filePath,
    title: docTitle(meta, body, filePath),
    source: str(meta, 'source'),
    author: str(meta, 'author'),
    category: str(meta, 'category'),
    docKind: str(meta, 'kind'),
    areas: list(meta, 'areas'),
    projects: list(meta, 'projects'),
    created: str(meta, 'created'),
    updated: str(meta, 'updated'),
    tags: list(meta, 'tags'),
    read: meta.read === true,
    pinned: meta.pinned === true,
    links: linksOf(body, config, bodyLine),
    frontmatter: meta,
    body,
  };
}
