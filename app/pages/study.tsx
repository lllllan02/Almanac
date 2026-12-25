import { useEffect, useState } from 'preact/hooks';
import type { DocPayload } from '../api.ts';
import { canFilter, usePageHead } from '../layout.tsx';
import { docHref, learningHref, roadmapHref } from '../router.ts';
import { getDoc, index, revision } from '../store.ts';

const TABS = [
  { key: 'daily', label: '每日学习' },
  { key: 'weekly', label: '周计划' },
  { key: 'roadmap', label: '学习路线' },
] as const;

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
  const sorted = [...notes].sort((a, b) => b.path.localeCompare(a.path));
  const [selected, setSelected] = useState(selectedPath ?? sorted[0]?.path ?? '');
  useEffect(() => {
    if (selectedPath && sorted.some((n) => n.path === selectedPath)) setSelected(selectedPath);
  }, [selectedPath, sorted.map((n) => n.path).join('|')]);
  useEffect(() => {
    if (!sorted.some((n) => n.path === selected)) setSelected(sorted[0]?.path ?? '');
  }, [selected, sorted.map((n) => n.path).join('|')]);
  const note = sorted.find((n) => n.path === selected) ?? sorted[0];
  const payload = useDocPayload(note?.path);
  if (!note)
    return (
      <div class="ws-box">
        <p class="ws-empty">还没有每日开发学习笔记</p>
      </div>
    );
  const date = note.path.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? '';
  const dateLabel = date
    ? `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日`
    : note.title;
  const sections = (payload?.sections ?? []).filter((s) => /^\d+[.、]\s*/.test(s.head));
  return (
    <>
      {sorted.length > 1 ? (
        <div class="ws-subtabs">
          {sorted.map((item) => {
            const d = item.path.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? '';
            return (
              <button
                type="button"
                key={item.path}
                aria-pressed={item.path === note.path}
                onClick={() => setSelected(item.path)}
              >
                {Number(d.slice(5, 7))} 月 {Number(d.slice(8, 10))} 日
              </button>
            );
          })}
        </div>
      ) : null}
      <div class="ws-box">
        <div class="ws-line">
          <h2>
            {dateLabel} · {note.category}
          </h2>
          <a class="ws-action" href={docHref(note.path)}>
            完整笔记 ↗
          </a>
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
  const [selected, setSelected] = useState(selectedPath ?? weekly[0]?.path ?? '');
  useEffect(() => {
    if (selectedPath && weekly.some((w) => w.path === selectedPath)) setSelected(selectedPath);
  }, [selectedPath, weekly.map((w) => w.path).join('|')]);
  useEffect(() => {
    if (!weekly.some((w) => w.path === selected)) setSelected(weekly[0]?.path ?? '');
  }, [selected, weekly.map((w) => w.path).join('|')]);
  const current = weekly.find((w) => w.path === selected) ?? weekly[0];
  if (!current)
    return (
      <div class="ws-box">
        <p class="ws-empty">还没有周计划</p>
      </div>
    );
  const items = current.items ?? [];
  const valid = items.filter((item) => !item.skipped);
  const done = valid.filter((item) => item.done).length;
  const hours = hoursOf(valid);
  const label = weekLabel(current.path, current.title);
  return (
    <>
      {weekly.length > 1 ? (
        <div class="ws-subtabs">
          {weekly.map((week) => (
            <button
              type="button"
              key={week.path}
              aria-pressed={week.path === current.path}
              onClick={() => setSelected(week.path)}
            >
              {weekLabel(week.path, week.title)}
            </button>
          ))}
        </div>
      ) : null}
      <div class="ws-box">
        <div class="ws-line">
          <h2>
            {label} · {hours ? `约 ${hours}` : current.status}
            {valid.length ? ` · 完成 ${done}/${valid.length}` : ''}
          </h2>
          <a class="ws-action" href={docHref(current.path)}>
            打开周计划 ↗
          </a>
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

function RoadmapTab() {
  const roadmaps = index.value?.learning.roadmaps ?? [];
  if (!roadmaps.length)
    return (
      <div class="ws-box">
        <p class="ws-empty">还没有学习路线</p>
      </div>
    );
  return (
    <div class="ws-stack">
      {roadmaps.map((roadmap) => (
        <div class="ws-box" key={roadmap.path}>
          <div class="ws-line">
            <h2>{roadmap.title}</h2>
            <a class="ws-action" href={roadmapHref(roadmap.path)}>
              打开路线 ↗
            </a>
          </div>
          {(roadmap.steps ?? []).map((step, i) => (
            <details class="ws-fold" key={step.title} open={i === 0 || step.state === 'current'}>
              <summary>
                <span>{step.title}</span>
                <small>
                  {step.state === 'done'
                    ? '已完成'
                    : step.state === 'current'
                      ? '进行中'
                      : step.state === 'locked'
                        ? '未展开'
                        : '未规划'}
                  {step.total ? ` · ${step.done}/${step.total}` : ''}
                </small>
              </summary>
              <div class="ws-fold-body">{step.notes ? <p>{step.notes}</p> : null}</div>
            </details>
          ))}
        </div>
      ))}
    </div>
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
      <div class="ws-filters">
        {TABS.map((item) => (
          <a
            key={item.key}
            href={learningHref(item.key)}
            aria-current={current === item.key}
            class={current === item.key ? 'on' : undefined}
          >
            {item.label}
          </a>
        ))}
      </div>
      {current === 'daily' ? (
        <DailyTab selectedPath={item} />
      ) : current === 'weekly' ? (
        <WeeklyTab selectedPath={item} />
      ) : (
        <RoadmapTab />
      )}
    </div>
  );
}
