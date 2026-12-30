import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { canFilter, usePageHead } from '../layout.tsx';
import { docHref, route } from '../router.ts';
import { index } from '../store.ts';

type DocKind = 'note' | 'daily';

interface DocEntry {
  path: string;
  title: string;
  kind: DocKind;
  category: string;
  excerpt: string;
  updated: string;
  areas: string[];
  projects: string[];
  tags: string[];
  author: string;
  read: boolean;
  pinned: boolean;
  href: string;
}

// 筛选状态放在模块里：打开文档再返回时保留
const query = signal('');
const category = signal('');
const area = signal('');
const project = signal('');
const readFilter = signal<'' | 'read' | 'unread'>('');
const pinnedOnly = signal(false);

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function entriesOf(): DocEntry[] {
  const learning = index.value?.learning;
  if (!learning) return [];
  const out: DocEntry[] = [];
  for (const note of learning.notes) {
    if (note.daily) {
      out.push({
        path: note.path,
        title: note.title,
        kind: 'daily',
        category: note.category,
        excerpt: note.excerpt,
        updated: note.updated ?? '',
        areas: note.areas,
        projects: note.projects,
        tags: note.tags,
        author: note.author,
        read: note.read,
        pinned: note.pinned,
        href: docHref(note.path),
      });
    } else {
      out.push({
        path: note.path,
        title: note.title,
        kind: 'note',
        category: note.category,
        excerpt: note.excerpt,
        updated: note.updated ?? '',
        areas: note.areas,
        projects: note.projects,
        tags: note.tags,
        author: note.author,
        read: note.read,
        pinned: note.pinned,
        href: docHref(note.path),
      });
    }
  }
  return out.sort(
    (a, b) => (b.updated || '').localeCompare(a.updated || '') || a.path.localeCompare(b.path),
  );
}

export function DocumentsPage() {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  useEffect(() => {
    const qs = location.hash.split('?')[1] ?? '';
    const params = new URLSearchParams(qs);
    pinnedOnly.value = params.get('pinned') === '1';
    area.value = params.get('area') ?? '';
  }, [route.value]);
  usePageHead(() => <h1>文档</h1>, []);
  const entries = entriesOf();
  const notes = entries.filter((e) => e.kind === 'note' || e.kind === 'daily');
  const CATEGORY_ORDER = ['Wiki', '专题', '精读', '实践', '指南'];
  const categories = unique(entries.map((e) => e.category)).sort((a, b) => {
    const ia = CATEGORY_ORDER.indexOf(a);
    const ib = CATEGORY_ORDER.indexOf(b);
    if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    return a.localeCompare(b, 'zh');
  });
  const areas = unique(notes.flatMap((n) => n.areas));
  const projects = unique(notes.map((n) => n.projects[0] ?? '未关联'));
  const keyword = query.value.toLowerCase().trim();
  const filtered = entries.filter((entry) => {
    if (category.value && entry.category !== category.value) return false;
    if (readFilter.value === 'read' && !entry.read) return false;
    if (readFilter.value === 'unread' && entry.read) return false;
    if (pinnedOnly.value && !(entry.kind === 'note' && entry.pinned)) return false;
    if (area.value && (entry.kind !== 'note' || !entry.areas.includes(area.value))) return false;
    if (
      project.value &&
      (entry.kind !== 'note' || (entry.projects[0] ?? '未关联') !== project.value)
    )
      return false;
    if (!keyword) return true;
    const text = [
      entry.title,
      entry.excerpt,
      entry.category,
      entry.areas.join(' '),
      entry.projects.join(' '),
      entry.tags.join(' '),
      entry.author,
    ]
      .join(' ')
      .toLowerCase();
    return text.includes(keyword);
  });
  const hasFilter = Boolean(
    query.value.trim() || category.value || area.value || project.value || readFilter.value || pinnedOnly.value,
  );
  const resetFilters = () => {
    query.value = '';
    category.value = '';
    area.value = '';
    project.value = '';
    readFilter.value = '';
    pinnedOnly.value = false;
    if (location.hash.includes('?')) location.hash = '#/documents';
  };
  const readCount = entries.filter((entry) => entry.read).length;
  return (
    <div class="ws-knowledge ws-documents">
      <div class="ws-doc-search">
        <input
          type="search"
          aria-label="搜索文档"
          placeholder="搜索标题、摘要或关键词"
          value={query.value}
          onInput={(e) => (query.value = (e.target as HTMLInputElement).value)}
        />
      </div>
      <div class="ws-doc-filters">
        <select
          aria-label="阅读状态"
          value={readFilter.value}
          onChange={(e) =>
            (readFilter.value = (e.target as HTMLSelectElement).value as typeof readFilter.value)
          }
        >
          <option value="">全部阅读状态</option>
          <option value="read">已读</option>
          <option value="unread">未读</option>
        </select>
        <select
          aria-label="分类"
          value={category.value}
          onChange={(e) => (category.value = (e.target as HTMLSelectElement).value)}
        >
          <option value="">全部分类</option>
          {categories.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <select
          aria-label="领域"
          value={area.value}
          onChange={(e) => (area.value = (e.target as HTMLSelectElement).value)}
        >
          <option value="">全部领域</option>
          {areas.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <select
          aria-label="项目"
          value={project.value}
          onChange={(e) => (project.value = (e.target as HTMLSelectElement).value)}
        >
          <option value="">全部项目</option>
          {projects.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <button
          type="button"
          class="ws-action ws-doc-clear"
          disabled={!hasFilter}
          onClick={resetFilters}
        >
          清除筛选
        </button>
      </div>
      <section aria-label="文档列表" class="knowledge-list">
        <small class="knowledge-count">
          {filtered.length} 篇文档 · 已读 {readCount} · 未读 {entries.length - readCount}
        </small>
        {pinnedOnly.value ? <small class="knowledge-count">仅看置顶资料</small> : null}
        <div class="knowledge-rows">
          {filtered.map((entry) => (
            <a
              class={`knowledge-item${entry.read ? ' is-read' : ''}`}
              key={entry.path}
              href={entry.href}
            >
              <span class="knowledge-item-title">
                <span
                  class={`doc-read-mark${entry.read ? ' is-read' : ''}`}
                  aria-label={entry.read ? '已读' : '未读'}
                  title={entry.read ? '已读' : '未读'}
                >
                  {entry.read ? '✓' : '○'}
                </span>
                <span class={`doc-kind kind-${entry.kind}`}>{entry.category}</span>
                {entry.title}
              </span>
              {entry.excerpt ? <span class="knowledge-item-excerpt">{entry.excerpt}</span> : null}
              <span class="knowledge-item-meta">
                {entry.projects[0] ? <span>{entry.projects[0]}</span> : null}
                {entry.updated ? <span>{entry.updated.slice(0, 10)}</span> : null}
              </span>
            </a>
          ))}
        </div>
        {!filtered.length ? (
          <p class="ws-empty">
            没有符合条件的文档。{' '}
            <button type="button" class="ws-action" onClick={resetFilters}>
              清空筛选 ↗
            </button>
          </p>
        ) : null}
      </section>
    </div>
  );
}
