import { useEffect, useState } from 'preact/hooks';
import type { DocPayload } from '../api.ts';
import { Annotations } from '../components/Annotations.tsx';
import { canFilter, usePageHead } from '../layout.tsx';
import { knowledgeHref, learningHref, workHref } from '../router.ts';
import { getDoc, index, revision } from '../store.ts';

function useDocPayload(path: string | undefined): DocPayload | null {
  const [payload, setPayload] = useState<DocPayload | null>(null);
  useEffect(() => {
    let alive = true;
    if (!path) {
      setPayload(null);
      return;
    }
    setPayload(null);
    void getDoc(path)
      .then((data) => {
        if (alive) setPayload(data);
      })
      .catch(() => {
        if (alive) setPayload(null);
      });
    return () => {
      alive = false;
    };
  }, [path, revision.value]);
  return payload;
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

export function KnowledgePage({ path }: { path?: string }) {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  usePageHead(() => <h1>知识库</h1>, []);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [area, setArea] = useState('');
  const [project, setProject] = useState('');
  const idx = index.value;
  const notes = (idx?.learning.notes ?? []).filter((n) => !n.daily);
  const categories = unique(notes.map((n) => n.category));
  const areas = unique(notes.flatMap((n) => n.areas));
  const projects = unique(notes.map((n) => n.projects[0] ?? '未关联'));
  const keyword = q.toLowerCase().trim();
  const filtered = notes
    .filter((note) => {
      if (category && note.category !== category) return false;
      if (area && !note.areas.includes(area)) return false;
      if (project && (note.projects[0] ?? '未关联') !== project) return false;
      if (!keyword) return true;
      const text = [
        note.title,
        note.author,
        note.tags.join(' '),
        note.excerpt,
        note.category,
        note.areas.join(' '),
        note.projects.join(' '),
      ]
        .join(' ')
        .toLowerCase();
      return text.includes(keyword);
    })
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
  const active = filtered.find((n) => n.path === path) ?? filtered[0];
  const payload = useDocPayload(active?.path);
  const resetFilters = () => {
    setQ('');
    setCategory('');
    setArea('');
    setProject('');
  };

  return (
    <div class="ws-knowledge">
      <div class="ws-filters">
        <input
          type="search"
          aria-label="搜索笔记"
          placeholder="搜索标题、正文或关键词"
          value={q}
          onInput={(e) => setQ((e.target as HTMLInputElement).value)}
        />
        <select
          aria-label="类型"
          value={category}
          onChange={(e) => setCategory((e.target as HTMLSelectElement).value)}
        >
          <option value="">全部类型</option>
          {categories.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <select
          aria-label="领域"
          value={area}
          onChange={(e) => setArea((e.target as HTMLSelectElement).value)}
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
          value={project}
          onChange={(e) => setProject((e.target as HTMLSelectElement).value)}
        >
          <option value="">全部项目</option>
          {projects.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </div>
      <div class="ws-reader">
        <section aria-label="笔记列表">
          <small>{filtered.length} 篇笔记</small>
          {filtered.map((note) => (
            <a
              class="ws-row"
              key={note.path}
              href={knowledgeHref(note.path)}
              aria-current={active?.path === note.path}
            >
              {note.title}
              <small>
                {note.category} · {note.projects[0] ?? '未关联'}
              </small>
            </a>
          ))}
          {!filtered.length ? (
            <p class="ws-empty">
              没有符合条件的笔记。{' '}
              <button type="button" class="ws-action" onClick={resetFilters}>
                清空筛选 ↗
              </button>
            </p>
          ) : null}
        </section>
        {active ? (
          <div class="ws-reader-article">
            <div class="ws-kicker">
              {active.category}　/　{active.projects[0] ?? '未关联'}
            </div>
            <h2>{active.title}</h2>
            <small class="ws-meta">
              {active.tags.join(' · ')}
              {active.updated ? ` · ${active.updated.slice(0, 10)}` : ''}
            </small>
            {payload ? (
              <Annotations
                path={active.path}
                html={payload.html ?? ''}
                writable={!payload.foreign && active.path.startsWith('learning/')}
                kind={payload.kind}
              />
            ) : (
              <p class="ws-empty">加载中…</p>
            )}
            {active.takeaway ? (
              <aside class="ws-aside">
                <h3>记住这一点</h3>
                <p>{active.takeaway}</p>
              </aside>
            ) : null}
            {active.projects[0] ? (
              <a class="ws-action" href={workHref(active.projects[0])}>
                回到关联项目 ↗
              </a>
            ) : active.roadmap ? (
              <a class="ws-action" href={learningHref('roadmap')}>
                查看学习路线 ↗
              </a>
            ) : null}
          </div>
        ) : (
          <div class="ws-reader-article">
            <p class="ws-empty">{notes.length ? '没有符合条件的笔记' : '知识库还是空的'}</p>
          </div>
        )}
      </div>
    </div>
  );
}
