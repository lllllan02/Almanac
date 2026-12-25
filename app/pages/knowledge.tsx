import { useEffect, useState } from 'preact/hooks';
import type { DocPayload } from '../api.ts';
import { Annotations } from '../components/Annotations.tsx';
import { canFilter, usePageHead } from '../layout.tsx';
import { roadmapHref } from '../router.ts';
import { getDoc, index, revision } from '../store.ts';
import { DocumentsPage } from './documents.tsx';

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

export function KnowledgeArticle({ path }: { path: string }) {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const notes = (index.value?.learning.notes ?? []).filter((n) => !n.daily);
  const note = notes.find((n) => n.path === path);
  const payload = useDocPayload(note?.path);
  usePageHead(
    () => (
      <>
        <div>
          <a class="crumb" href="#/documents">
            ← 文档
          </a>
          <h1>{note?.title ?? '笔记'}</h1>
          {note ? (
            <p class="sub">
              <span>
                {note.category} · {note.projects[0] ?? '未关联'}
              </span>
              {note.tags.length ? <span>{note.tags.join(' · ')}</span> : null}
              {note.updated ? <span>{note.updated.slice(0, 10)}</span> : null}
            </p>
          ) : null}
        </div>
      </>
    ),
    [note?.path, note?.title, note?.updated],
  );

  if (!note) {
    return (
      <div class="knowledge-article">
        <p class="ws-empty">
          没有找到这篇笔记。{' '}
          <a class="text-link" href="#/documents">
            回到文档
          </a>
        </p>
      </div>
    );
  }

  return (
    <div class="knowledge-article">
      {payload ? (
        <Annotations
          path={note.path}
          html={payload.html ?? ''}
          writable={!payload.foreign && note.path.startsWith('learning/')}
          kind={payload.kind}
        />
      ) : (
        <p class="ws-empty">加载中…</p>
      )}
      {note.takeaway ? (
        <aside class="ws-aside">
          <h3>记住这一点</h3>
          <p>{note.takeaway}</p>
        </aside>
      ) : null}
      {note.roadmap ? (
        <a class="ws-action" href={roadmapHref(`learning/roadmaps/${note.roadmap}.md`)}>
          查看学习路线 ↗
        </a>
      ) : null}
    </div>
  );
}

export function KnowledgePage({ path }: { path?: string }) {
  if (path) return <KnowledgeArticle path={path} />;
  return <DocumentsPage />;
}
