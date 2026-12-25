import { useEffect, useState } from 'preact/hooks';
import type { DocPayload } from '../api.ts';
import { canFilter, usePageHead } from '../layout.tsx';
import { getDoc, index, revision } from '../store.ts';
import { inlineHtml } from '../utils.tsx';
import { KnowledgeArticle } from './knowledge.tsx';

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

function weekLabel(path: string, title: string): string {
  const m = path.match(/(\d{4})-W(\d{2})/);
  if (m) return `第 ${Number(m[2])} 周`;
  return title.split('（')[0] ?? title;
}

function hoursOf(items: { duration: string }[]): string {
  let minutes = 0;
  for (const item of items) {
    const m = item.duration.match(/(\d+(?:\.\d+)?)\s*(h|小时|min|分钟)/i);
    if (!m) continue;
    const n = Number(m[1]);
    minutes += /h|小时/i.test(m[2]) ? n * 60 : n;
  }
  return minutes ? `${Number((minutes / 60).toFixed(1))} 小时` : '';
}

function DocCrumb() {
  return (
    <a class="crumb" href="#/documents">
      ← 文档
    </a>
  );
}

function WeeklyTab({ selectedPath }: { selectedPath?: string }) {
  const weekly = [...(index.value?.learning.weekly ?? [])].sort((a, b) =>
    b.path.localeCompare(a.path),
  );
  const current = selectedPath ? weekly.find((w) => w.path === selectedPath) : weekly[0];
  const payload = useDocPayload(current?.path);
  usePageHead(
    () =>
      current ? (
        <div>
          <DocCrumb />
          <h1>{payload?.title ?? current.title}</h1>
          <p class="sub">
            <span>周计划 · {weekLabel(current.path, current.title)}</span>
            {current.status ? <span>{current.status}</span> : null}
            {current.updated ? <span>{current.updated.slice(0, 10)}</span> : null}
          </p>
        </div>
      ) : (
        <div>
          <DocCrumb />
          <h1>周计划</h1>
        </div>
      ),
    [current?.path, current?.title, current?.status, current?.updated, payload?.title],
  );
  if (!current)
    return (
      <div class="ws-box">
        <p class="ws-empty">{selectedPath ? '没有找到这份周计划' : '还没有周计划'}</p>
      </div>
    );
  const items = current.items ?? [];
  const valid = items.filter((item) => !item.skipped);
  const done = valid.filter((item) => item.done).length;
  const hours = hoursOf(valid);
  const label = weekLabel(current.path, current.title);
  const sections = payload?.sections ?? [];
  return (
    <div class="ws-box">
      <div class="ws-line">
        <h2>
          {label} · {hours ? `约 ${hours}` : current.status}
          {valid.length ? ` · 完成 ${done}/${valid.length}` : ''}
        </h2>
      </div>
      {valid.length ? (
        <span
          class="meter ws-progress"
          role="img"
          aria-label={`周计划完成 ${done}/${valid.length}`}
        >
          <i style={{ width: `${Math.round((done / valid.length) * 100)}%` }} />
        </span>
      ) : null}
      {!payload ? (
        <p class="ws-empty">加载中…</p>
      ) : sections.length ? (
        sections.map((section, sectionIndex) => {
          if (section.head.trim() !== '计划') {
            return (
              <section class="ws-extra" key={`${section.head}-${sectionIndex}`}>
                <h2>{section.head}</h2>
                <div class="md" dangerouslySetInnerHTML={{ __html: section.html }} />
              </section>
            );
          }
          if (!items.length) {
            return (
              <p class="ws-empty" key={section.head}>
                这份周计划没有可解析的计划项
              </p>
            );
          }
          return items.map((item, i) => (
            <details class="ws-fold" key={`${item.text}-${i}`} open={i === 0}>
              <summary>
                <span
                  dangerouslySetInnerHTML={{
                    __html: `${item.done ? '✓ ' : ''}${inlineHtml(item.md ?? item.text)}`,
                  }}
                />
                <small>
                  {item.duration ? `约 ${item.duration}` : ''}
                  {item.skipped ? ' · 跳过' : ''}
                </small>
              </summary>
              <div class="ws-fold-body">
                {item.descriptionMd || item.description ? (
                  <p
                    dangerouslySetInnerHTML={{
                      __html: inlineHtml(item.descriptionMd ?? item.description),
                    }}
                  />
                ) : null}
                {item.materials.length ? (
                  <ul class="ws-materials">
                    {item.materials.map((mat, matIndex) => (
                      <li key={`${mat.text}-${matIndex}`} class={mat.done ? 'done' : undefined}>
                        <span class="ws-mat-check">{mat.skipped ? '–' : mat.done ? '✓' : '□'}</span>
                        <span
                          class="ws-mat-text"
                          dangerouslySetInnerHTML={{ __html: inlineHtml(mat.md ?? mat.text) }}
                        />
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </details>
          ));
        })
      ) : items.length ? (
        items.map((item, i) => (
          <details class="ws-fold" key={`${item.text}-${i}`} open={i === 0}>
            <summary>
              <span>
                {item.done ? '✓ ' : ''}
                {item.text}
              </span>
              <small>{item.duration ? `约 ${item.duration}` : ''}</small>
            </summary>
            <div class="ws-fold-body" />
          </details>
        ))
      ) : (
        <p class="ws-empty">这份周计划没有可解析的计划项</p>
      )}
    </div>
  );
}

function dailySortKey(path: string): string {
  return path.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? '';
}

export function StudyPage({ tab, item }: { tab?: string; item?: string }) {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  if (tab !== 'weekly') {
    const notes = (index.value?.learning.notes ?? []).filter((n) => n.daily);
    const latest = [...notes].sort(
      (a, b) =>
        dailySortKey(b.path).localeCompare(dailySortKey(a.path)) || b.path.localeCompare(a.path),
    )[0];
    const path = item ?? latest?.path;
    if (!path) {
      return (
        <div class="ws-study">
          <div class="ws-box">
            <p class="ws-empty">还没有每日开发学习笔记</p>
          </div>
        </div>
      );
    }
    return <KnowledgeArticle path={path} />;
  }
  return (
    <div class="ws-study">
      <WeeklyTab selectedPath={item} />
    </div>
  );
}
