import { useState } from 'preact/hooks';
import type { Entry } from '../../core/model.ts';
import { DomainDot, inlineHtml, TagChip } from '../utils.tsx';

interface Row {
  entry: Entry;
  depth: number;
  /** 紧跟其后的更深条目数，0 表示没有子要点 */
  childCount: number;
}

/** 列表已经是按树展开的流水（flat），这里只按 depth 算子要点数并应用收起 */
function buildRows(entries: Entry[], collapsed: Set<number>): Row[] {
  // depth 是后加的字段，旧索引里可能没有，缺省按根条目处理
  const depthOf = (entry: Entry) => entry.depth ?? 0;
  const all: Row[] = entries.map((entry, i) => {
    let childCount = 0;
    while (
      i + 1 + childCount < entries.length &&
      depthOf(entries[i + 1 + childCount]) > depthOf(entry)
    ) {
      childCount++;
    }
    return { entry, depth: depthOf(entry), childCount };
  });

  // 被收起的条目，其后面更深的行整段跳过
  const visible: Row[] = [];
  let hiddenBelow: number | null = null;
  for (const row of all) {
    if (hiddenBelow !== null) {
      if (row.depth > hiddenBelow) continue;
      hiddenBelow = null;
    }
    visible.push(row);
    if (collapsed.has(row.entry.line)) hiddenBelow = row.depth;
  }
  return visible;
}

export function EntryList({ entries, big = false }: { entries: Entry[]; big?: boolean }) {
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());
  const toggle = (line: number) => {
    const next = new Set(collapsed);
    if (next.has(line)) next.delete(line);
    else next.add(line);
    setCollapsed(next);
  };

  const rows = buildRows(entries, collapsed);
  return (
    <ul class={`entries${big ? ' big' : ''}`}>
      {rows.map(({ entry, depth, childCount }) => {
        const closed = collapsed.has(entry.line);
        return (
          <li class={`entry depth-${Math.min(depth, 3)}`} key={entry.line}>
            <DomainDot domain={entry.domain} />
            {entry.time ? <span class="time">{entry.time}</span> : <span class="time time-none" />}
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
              {childCount ? (
                <button
                  type="button"
                  class="entry-toggle"
                  aria-expanded={!closed}
                  title={closed ? '展开子要点' : '收起子要点'}
                  onClick={() => toggle(entry.line)}
                >
                  <span class="entry-caret" aria-hidden="true">
                    {closed ? '▸' : '▾'}
                  </span>
                  子要点 {childCount}
                </button>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
