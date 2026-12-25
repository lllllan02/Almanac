import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { canFilter, usePageHead } from '../layout.tsx';
import { docHref } from '../router.ts';
import { index } from '../store.ts';

type DocKind = 'note' | 'daily' | 'weekly' | 'roadmap' | 'plan';
type KindFilter = 'all' | DocKind;

interface DocEntry {
  path: string;
  title: string;
  kind: DocKind;
  kindLabel: string;
  category: string;
  excerpt: string;
  updated: string;
  areas: string[];
  projects: string[];
  tags: string[];
  author: string;
  href: string;
}

const KIND_LABELS: { key: KindFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'note', label: '笔记' },
  { key: 'daily', label: '每日学习' },
  { key: 'weekly', label: '周计划' },
  { key: 'roadmap', label: '学习路线' },
  { key: 'plan', label: '学习主线' },
];
const KIND_LABEL = (key: DocKind) => KIND_LABELS.find((item) => item.key === key)!.label;

// 筛选状态放在模块里：打开文档再返回时保留
const query = signal('');
const kind = signal<KindFilter>('all');
const category = signal('');
const area = signal('');
const project = signal('');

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
        kindLabel: KIND_LABEL('daily'),
        category: '',
        excerpt: note.excerpt,
        updated: note.updated ?? '',
        areas: note.areas,
        projects: note.projects,
        tags: note.tags,
        author: note.author,
        href: docHref(note.path),
      });
    } else {
      out.push({
        path: note.path,
        title: note.title,
        kind: 'note',
        kindLabel: KIND_LABEL('note'),
        category: note.category,
        excerpt: note.excerpt,
        updated: note.updated ?? '',
        areas: note.areas,
        projects: note.projects,
        tags: note.tags,
        author: note.author,
        href: docHref(note.path),
      });
    }
  }
  for (const week of learning.weekly) {
    out.push({
      path: week.path,
      title: week.title,
      kind: 'weekly',
      kindLabel: KIND_LABEL('weekly'),
      category: '',
      excerpt: week.excerpt ?? '',
      updated: week.updated ?? '',
      areas: [],
      projects: [],
      tags: [],
      author: '',
      href: docHref(week.path),
    });
  }
  for (const roadmap of learning.roadmaps) {
    out.push({
      path: roadmap.path,
      title: roadmap.title,
      kind: 'roadmap',
      kindLabel: KIND_LABEL('roadmap'),
      category: '',
      excerpt: roadmap.excerpt ?? '',
      updated: roadmap.updated ?? '',
      areas: [],
      projects: [],
      tags: [],
      author: '',
      href: docHref(roadmap.path),
    });
  }
  if (learning.plan) {
    out.push({
      path: learning.plan.path,
      title: learning.plan.title,
      kind: 'plan',
      kindLabel: KIND_LABEL('plan'),
      category: '',
      excerpt: learning.plan.excerpt ?? '',
      updated: learning.plan.updated ?? '',
      areas: [],
      projects: [],
      tags: [],
      author: '',
      href: docHref(learning.plan.path),
    });
  }
  return out.sort(
    (a, b) => (b.updated || '').localeCompare(a.updated || '') || a.path.localeCompare(b.path),
  );
}

export function DocumentsPage({ initialKind }: { initialKind?: string } = {}) {
  useEffect(() => {
    if (!initialKind) return;
    query.value = '';
    kind.value = KIND_LABELS.some((item) => item.key === initialKind)
      ? (initialKind as KindFilter)
      : 'all';
    category.value = '';
    area.value = '';
    project.value = '';
  }, [initialKind]);
  useEffect(() => {
    canFilter.value = false;
  }, []);
  usePageHead(() => <h1>文档</h1>, []);
  const entries = entriesOf();
  const notes = entries.filter((e) => e.kind === 'note' || e.kind === 'daily');
  const categories = unique(entries.filter((e) => e.kind === 'note').map((e) => e.category));
  const areas = unique(notes.flatMap((n) => n.areas));
  const projects = unique(notes.map((n) => n.projects[0] ?? '未关联'));
  const keyword = query.value.toLowerCase().trim();
  const filtered = entries.filter((entry) => {
    if (kind.value !== 'all' && entry.kind !== kind.value) return false;
    if (category.value && (entry.kind !== 'note' || entry.category !== category.value))
      return false;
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
      entry.kindLabel,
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
  const resetFilters = () => {
    query.value = '';
    kind.value = 'all';
    category.value = '';
    area.value = '';
    project.value = '';
  };
  const countOf = (key: KindFilter) =>
    key === 'all' ? entries.length : entries.filter((e) => e.kind === key).length;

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
      <div class="ws-filters ws-doc-kinds" role="tablist" aria-label="文档类型">
        {KIND_LABELS.map((item) => (
          <button
            type="button"
            role="tab"
            key={item.key}
            aria-selected={kind.value === item.key}
            class={kind.value === item.key ? 'on' : undefined}
            onClick={() => (kind.value = item.key)}
          >
            {item.label}
            <small>{countOf(item.key)}</small>
          </button>
        ))}
      </div>
      <div class="ws-doc-filters">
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
      </div>
      <section aria-label="文档列表" class="knowledge-list">
        <small class="knowledge-count">{filtered.length} 篇文档</small>
        {filtered.map((entry) => (
          <a class="knowledge-item" key={entry.path} href={entry.href}>
            <span class="knowledge-item-title">
              <span class={`doc-kind kind-${entry.kind}`}>{entry.kindLabel}</span>
              {entry.title}
            </span>
            {entry.excerpt ? <span class="knowledge-item-excerpt">{entry.excerpt}</span> : null}
            <span class="knowledge-item-meta">
              <span>
                {[entry.category, entry.projects[0] ?? ''].filter(Boolean).join(' · ')}
              </span>
              {entry.updated ? <span>{entry.updated.slice(0, 10)}</span> : null}
            </span>
          </a>
        ))}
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
