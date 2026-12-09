import path from 'node:path';
import { linksOf } from '../links.ts';
import { sectionsOf } from '../markdown/sections.ts';
import { leadingTags } from '../markdown/tags.ts';
import type { Config, Day, Entry, SummarySection } from '../model.ts';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const ITEM_RE = /^(\s*)[-*]\s+(?:\[([ xX])\]\s+)?(?:(\d{1,2}:\d{2})\s+)?(.*)$/;

export function weekdayOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? '' : WEEKDAYS[d.getUTCDay()];
}

/** 解析一天：`## 工作整理` `## 其他整理` 留成 summary，`## 流水` 拆成条目树。 */
export function parseDay(md: string, filePath: string, config: Config): Day {
  const text = String(md ?? '');
  const lines = text.split('\n');
  const titleLine = lines.find((l) => l.startsWith('# ')) ?? '';
  const date = path.basename(filePath).match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? '';
  const title = titleLine.slice(2).trim();
  const weekday = title.split(/\s+/).pop() || weekdayOf(date);

  const summary: SummarySection[] = [];
  for (const section of sectionsOf(text)) {
    if (!section.name.includes('整理')) continue;
    const body = section.body
      .split('\n')
      .filter((l) => !l.trim().startsWith('<!--'))
      .join('\n')
      .trim();
    if (body) summary.push({ head: section.name, body });
  }

  const flow = sectionsOf(text).find((s) => s.name.includes('流水'));
  const roots: Entry[] = [];
  const stack: Entry[] = [];
  const flat: Entry[] = [];
  if (flow) {
    for (let i = 0; i < flow.lines.length; i++) {
      const raw = flow.lines[i];
      if (!raw.trim() || raw.trim().startsWith('<!--')) continue;
      const m = raw.match(ITEM_RE);
      if (!m) continue;
      const entryTitle = m[4].trim();
      if (!entryTitle) continue;
      const line = flow.line + 1 + i;
      const tags = leadingTags(entryTitle);
      const entry: Entry = {
        time: m[3] ?? '',
        title: entryTitle,
        tags,
        domain: 'other',
        types: [],
        children: [],
        line,
        indent: m[1].replace(/\t/g, '    ').length,
        depth: 0,
      };
      while (stack.length && stack[stack.length - 1].indent >= entry.indent) stack.pop();
      const parent = stack[stack.length - 1];
      if (parent) parent.children.push(entry);
      else roots.push(entry);
      stack.push(entry);
    }
  }

  const inherit = (list: Entry[], parentDomain?: string, parentTypes?: string[]) => {
    for (const e of list) {
      const ownDomain = e.tags.find((t) => Object.hasOwn(config.domains, t));
      const ownTypes = e.tags.filter((t) => Object.hasOwn(config.types, t));
      e.domain = ownDomain ?? parentDomain ?? 'other';
      e.types = ownTypes.length ? ownTypes : (parentTypes ?? []);
      inherit(e.children, e.domain, e.types);
    }
  };
  inherit(roots);

  const flatten = (list: Entry[], depth = 0) => {
    for (const e of list) {
      // 原始树和 flat 都带上层级，Almanac 按它缩进
      e.depth = depth;
      flat.push({ ...e });
      flatten(e.children, depth + 1);
    }
  };
  flatten(roots);

  return {
    kind: 'day',
    path: filePath,
    date,
    weekday,
    title,
    summary,
    entries: roots,
    flat,
    links: linksOf(text, config),
  };
}

/** 一天里的标签计数（含子条目） */
export function dayCounts(day: Day): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const e of day.flat) for (const t of e.tags) counts[t] = (counts[t] ?? 0) + 1;
  return counts;
}
