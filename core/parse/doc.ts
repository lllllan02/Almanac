import { docTitle, list, parseFrontMatter, str } from '../frontmatter.ts';
import { linksOf } from '../links.ts';
import type { Config, Doc, ParsedDoc } from '../model.ts';
import { parseDay } from './day.ts';
import { parseIssue } from './issue.ts';
import { parseNote } from './note.ts';
import { parseReport } from './report.ts';
import { parseRoadmap } from './roadmap.ts';
import { parseTask } from './task.ts';
import { parseWeekly } from './weekly.ts';

function genericDoc(md: string, filePath: string, config: Config): Doc {
  const { meta, body, bodyLine } = parseFrontMatter(md);
  return {
    kind: 'doc',
    path: filePath,
    title: docTitle(meta, body, filePath),
    links: linksOf(body, config, bodyLine),
    frontmatter: meta,
    body,
  };
}

/** 按目录判断文档类型，目录判断不出来时看元数据里的 type。 */
export function parseDoc(md: string, filePath: string, config: Config): ParsedDoc {
  const p = filePath.replace(/^\.?\//, '');
  if (/^daily\/\d{4}\/[\d-]+\.md$/.test(p)) return parseDay(md, filePath, config);
  if (p.startsWith('tasks/')) return parseTask(md, filePath, config);
  if (p.startsWith('issues/')) return parseIssue(md, filePath, config);
  if (p.startsWith('learning/weekly/')) return parseWeekly(md, filePath, config);
  if (p.startsWith('learning/roadmaps/')) return parseRoadmap(md, filePath, config);
  if (p.startsWith('learning/notes/') || p.startsWith('learning/daily/'))
    return parseNote(md, filePath, config);
  if (p.startsWith('reports/')) return parseReport(md, filePath, config);

  const { meta } = parseFrontMatter(md);
  switch (str(meta, 'type')) {
    case 'task':
      return parseTask(md, filePath, config);
    case 'issue':
      return parseIssue(md, filePath, config);
    case 'roadmap':
      return parseRoadmap(md, filePath, config);
    case 'weekly':
      return parseWeekly(md, filePath, config);
    case 'note':
      return parseNote(md, filePath, config);
    case 'report':
      return parseReport(md, filePath, config);
    default:
      return genericDoc(md, filePath, config);
  }
}

export { list as metaList, parseFrontMatter };
