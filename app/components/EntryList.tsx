import { useState } from 'preact/hooks';
import type { Entry } from '../../core/model.ts';
import { DomainDot, inlineHtml, TagChip } from '../utils.tsx';

interface Row {
  entry: Entry;
  depth: number;
}

/** 把树按 depth 压平；父项没展开时子要点不进列表 */
function flatten(entries: Entry[], expanded: Set<number>, depth = 0, rows: Row[] = []): Row[] {
  for (const entry of entries) {
    rows.push({ entry, depth });
    if (entry.children.length && expanded.has(entry.line)) {
      flatten(entry.children, expanded, depth + 1, rows);
    }
  }
  return rows;
}

function countDescendants(entry: Entry): number {
  return entry.children.reduce((n, child) => n + 1 + countDescendants(child), 0);
}

export function EntryList({ entries, big = false }: { entries: Entry[]; big?: boolean }) {
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const toggle = (line: number) => {
    const next = new Set(expanded);
    if (next.has(line)) next.delete(line);
    else next.add(line);
    setExpanded(next);
  };

  const rows = flatten(entries, expanded);
  return (
    <ul class={`entries${big ? ' big' : ''}`}>
      {rows.map(({ entry, depth }) => {
        const hasChildren = entry.children.length > 0;
        const open = expanded.has(entry.line);
        return (
          <li class={`entry depth-${Math.min(depth, 3)}`} key={entry.line}>
            <DomainDot domain={entry.domain} />
            {entry.time ? <span class="time">{entry.time}</span> : <span class="time empty" />}
            <div class="entry-body">
              <span
                class="entry-text"
                dangerouslySetInnerHTML={{ __html: inlineHtml(entry.title) }}
              />
              <span class="entry-tags">
                {entry.tags.map((tag) => (
                  <TagChip key={tag} tag={tag} />
                ))}
              </span>
              {hasChildren ? (
                <button
                  type="button"
                  class={`entry-toggle${open ? ' on' : ''}`}
                  aria-expanded={open}
                  title={open ? '收起子要点' : '展开子要点'}
                  onClick={() => toggle(entry.line)}
                >
                  {open ? '收起' : `子要点 ${countDescendants(entry)}`}
                </button>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
