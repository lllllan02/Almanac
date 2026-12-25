import { useEffect, useState } from 'preact/hooks';
import type { DocPayload } from '../api.ts';
import { canFilter, usePageHead } from '../layout.tsx';
import { getDoc, index, revision } from '../store.ts';

const TABS = [
  { key: 'daily', label: '每日学习' },
  { key: 'weekly', label: '周计划' },
] as const;

function dailySortKey(path: string): string {
  return path.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? '';
}

/** 旧地址里的 practice-YYYY-MM-DD.md 已迁到 learning/daily/YYYY-MM-DD.md 时自动对上 */
function resolveDailyPath(
  selectedPath: string | undefined,
  notes: { path: string }[],
): string | undefined {
  if (!selectedPath) return undefined;
  if (notes.some((n) => n.path === selectedPath)) return selectedPath;
  const legacy = selectedPath.match(/^learning\/notes\/practice-(\d{4}-\d{2}-\d{2})\.md$/);
  if (legacy) {
    const canonical = `learning/daily/${legacy[1]}.md`;
    if (notes.some((n) => n.path === canonical)) return canonical;
  }
  return selectedPath;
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

function DailyTab({ selectedPath }: { selectedPath?: string }) {
  const notes = (index.value?.learning.notes ?? []).filter((n) => n.daily);
  const sorted = [...notes].sort(
    (a, b) =>
      dailySortKey(b.path).localeCompare(dailySortKey(a.path)) || b.path.localeCompare(a.path),
  );
  const wanted = resolveDailyPath(selectedPath, notes);
  const note = wanted ? sorted.find((n) => n.path === wanted) : sorted[0];
  const payload = useDocPayload(note?.path);
  if (!note)
    return (
      <div class="ws-box">
        <p class="ws-empty">{selectedPath ? '没有找到这篇每日学习' : '还没有每日开发学习笔记'}</p>
      </div>
    );
  const date = note.path.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? '';
  const dateLabel = date
    ? `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日`
    : note.title;
  const sections = (payload?.sections ?? []).filter((s) => /^\d+[.、]\s*/.test(s.head));
  return (
    <>
      <div class="ws-box">
        <div class="ws-line">
          <h2>
            {dateLabel} · {note.category}
          </h2>
        </div>
        {note.excerpt ? <p class="ws-lead">{note.excerpt}</p> : null}
        {!payload ? (
          <p class="ws-empty">加载中…</p>
        ) : sections.length ? (
          sections.map((section, i) => (
            <details class="ws-fold" key={section.head} open={i === 0}>
              <summary>
                <span class="qa-idx">{String(i + 1).padStart(2, '0')}</span>
                <span class="qa-q">{section.head.replace(/^\d+[.、]\s*/, '')}</span>
              </summary>
              <div class="ws-fold-body md" dangerouslySetInnerHTML={{ __html: section.html }} />
            </details>
          ))
        ) : (
          <div class="ws-fold-body md" dangerouslySetInnerHTML={{ __html: payload.html ?? '' }} />
        )}
      </div>
    </>
  );
}

function WeeklyTab({ selectedPath }: { selectedPath?: string }) {
  const weekly = [...(index.value?.learning.weekly ?? [])].sort((a, b) =>
    b.path.localeCompare(a.path),
  );
  const current = selectedPath ? weekly.find((w) => w.path === selectedPath) : weekly[0];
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
  return (
    <>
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
        {items.length ? (
          items.map((item, i) => (
            <details class="ws-fold" key={item.text} open={i === 0}>
              <summary>
                <span>
                  {item.done ? '✓ ' : ''}
                  {item.text}
                </span>
                <small>
                  {item.duration ? `约 ${item.duration}` : ''}
                  {item.skipped ? ' · 跳过' : ''}
                </small>
              </summary>
              <div class="ws-fold-body">
                {item.description ? <p>{item.description}</p> : null}
                {item.materials.length ? (
                  <ul class="ws-materials">
                    {item.materials.map((mat) => (
                      <li key={mat.text} class={mat.done ? 'done' : undefined}>
                        <span>{mat.skipped ? '–' : mat.done ? '✓' : '□'}</span>
                        {mat.text}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </details>
          ))
        ) : (
          <p class="ws-empty">这份周计划没有可解析的计划项</p>
        )}
      </div>
    </>
  );
}

export function StudyPage({ tab, item }: { tab?: string; item?: string }) {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const current = TABS.some((t) => t.key === tab) ? (tab as string) : 'daily';
  const label = TABS.find((t) => t.key === current)?.label ?? '文档';
  usePageHead(
    () => (
      <>
        <a class="crumb" href="#/documents">
          ← 文档
        </a>
        <h1>{label}</h1>
      </>
    ),
    [label],
  );
  return (
    <div class="ws-study">
      {current === 'daily' ? <DailyTab selectedPath={item} /> : <WeeklyTab selectedPath={item} />}
    </div>
  );
}
