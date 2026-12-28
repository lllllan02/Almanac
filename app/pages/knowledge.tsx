import { useEffect, useState } from 'preact/hooks';
import { dailyDateOfPath } from '../../core/paths.ts';
import type { DocPayload } from '../api.ts';
import { Annotations } from '../components/Annotations.tsx';
import { ReadToggle } from '../components/ReadToggle.tsx';
import { canFilter, usePageHead } from '../layout.tsx';
import { docHref } from '../router.ts';
import { getDoc, index, revision } from '../store.ts';

/** 若正文某段与自动提取的结论句相同，渲染时去掉正文里的那份，由「记住这一点」卡片承载 */
function stripDuplicateTakeaway(takeaway: string, html: string): string {
  const el = document.createElement('div');
  el.innerHTML = html;
  const compact = (s: string) => s.replace(/\s+/g, '');
  const target = compact(takeaway);
  let changed = false;
  for (const node of el.querySelectorAll('p, li, blockquote')) {
    if (compact(node.textContent ?? '') === target) {
      node.remove();
      changed = true;
    }
  }
  return changed ? el.innerHTML : html;
}

function dropEmptyHeadings(root: HTMLElement): void {
  for (const heading of root.querySelectorAll('h2, h3, h4')) {
    let next = heading.nextElementSibling;
    while (next && !/^H[2-4]$/.test(next.tagName) && !(next.textContent ?? '').trim()) {
      next = next.nextElementSibling;
    }
    if (!next || /^H[2-4]$/.test(next.tagName)) heading.remove();
  }
}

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
  const notes = index.value?.learning.notes ?? [];
  let note = notes.find((n) => n.path === path);
  // 旧的 practice-YYYY-MM-DD.md 已迁到 learning/daily/YYYY-MM-DD.md 时自动对上
  if (!note) {
    const date = dailyDateOfPath(path);
    if (date) note = notes.find((n) => n.path === `learning/daily/${date}.md`);
  }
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
        <ReadToggle
          key={note?.path ?? path}
          path={note?.path ?? path}
          read={note?.read ?? false}
          disabled={payload?.foreign === true}
        />
      </>
    ),
    [note?.path, note?.title, note?.updated, note?.read, payload?.foreign],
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

  const docHtml = payload?.html ?? '';
  let bodyHtml = note.takeaway ? stripDuplicateTakeaway(note.takeaway, docHtml) : docHtml;
  if (note.takeaway && bodyHtml !== docHtml) {
    const el = document.createElement('div');
    el.innerHTML = bodyHtml;
    dropEmptyHeadings(el);
    bodyHtml = el.innerHTML;
  }

  return (
    <div class="knowledge-article">
      {payload ? (
        <Annotations
          path={note.path}
          html={bodyHtml}
          writable={!payload.foreign && note.path.startsWith('learning/')}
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
      {payload?.backlinks?.length ? (
        <section class="doc-group backlinks">
          <div class="doc-group-head">
            被引用<span>{payload.backlinks.length} 篇</span>
          </div>
          <div class="doc-list">
            {payload.backlinks.map((backlink) => (
              <a
                class="doc-row"
                href={docHref(backlink.from)}
                key={`${backlink.from}-${backlink.line}`}
              >
                <span class="doc-main">{backlink.title}</span>
                <span class="doc-meta">{backlink.from}</span>
              </a>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
