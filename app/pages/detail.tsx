import { useEffect, useState } from 'preact/hooks';
import type { Roadmap, Subtask, Task } from '../../core/model.ts';
import { isDailyNotePath } from '../../core/paths.ts';
import type { DocPayload } from '../api.ts';
import { Annotations } from '../components/Annotations.tsx';
import { EntryList } from '../components/EntryList.tsx';
import { isFiltering, matchesEntry } from '../filters.ts';
import { canFilter, Toc, usePageHead } from '../layout.tsx';
import { dayHref, docHref } from '../router.ts';
import { days, getDoc, index, revision } from '../store.ts';
import type { TaskTrackTab } from '../utils.tsx';
import {
  domainLabel,
  Empty,
  fmtDate,
  inlineHtml,
  isoWeekKey,
  Meter,
  pct,
  TagChip,
  TaskTimeline,
  todayKey,
} from '../utils.tsx';
import { KnowledgeArticle } from './knowledge.tsx';
import { StudyPage } from './study.tsx';

function useDoc(path: string): { payload: DocPayload | null; error: string } {
  const [payload, setPayload] = useState<DocPayload | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setPayload(null);
    setError('');
    getDoc(path)
      .then((p) => live && setPayload(p))
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
  }, [path, revision.value]);
  return { payload, error };
}

function MetaBar({ meta }: { meta: Record<string, unknown> }) {
  const fields: [string, string][] = [];
  const put = (key: string, label: string) => {
    const value = meta[key];
    if (
      value === undefined ||
      value === null ||
      value === '' ||
      (Array.isArray(value) && !value.length)
    )
      return;
    fields.push([label, Array.isArray(value) ? value.join(' · ') : String(value)]);
  };
  put('id', '编号');
  put('status', '状态');
  put('project', '项目');
  put('due', '截止');
  put('updated', '更新');
  put('created', '创建');
  put('tags', '标签');
  if (!fields.length) return null;
  const key = fields.slice(0, 4);
  const rest = fields.slice(4);
  return (
    <p class="sub meta">
      {key.map(([label, value]) => (
        <span class="meta-item" key={label}>
          <span class="meta-k">{label}</span>
          {value}
        </span>
      ))}
      {rest.length ? (
        <details class="meta-more">
          <summary>更多</summary>
          <span class="meta-rest">
            {rest.map(([label, value]) => (
              <span class="meta-item" key={label}>
                <span class="meta-k">{label}</span>
                {value}
              </span>
            ))}
          </span>
        </details>
      ) : null}
    </p>
  );
}

export function DayPage({ date }: { date: string }) {
  useEffect(() => {
    canFilter.value = true;
  }, []);
  const day = days.value.find((d) => d.date === date);
  const summaryPath = day?.path ?? `daily/${date.slice(0, 4)}/${date}.md`;
  const { payload: dayDoc } = useDoc(summaryPath);
  const summaryHtml = dayDoc?.summaryHtml ?? [];
  const idx = days.value.findIndex((d) => d.date === date);
  const newer = idx > 0 ? days.value[idx - 1] : undefined;
  const older = idx >= 0 ? days.value[idx + 1] : undefined;
  const filtering = isFiltering();
  const [tab, setTab] = useState<'summary' | 'flow'>('summary');
  const effectiveTab = filtering || !day?.summary.length ? 'flow' : tab;

  usePageHead(
    () => (
      <>
        <h1>
          {date} <span class="weekday">{day?.weekday ?? ''}</span>
        </h1>
        <p class="sub">
          {day ? `${day.flat.length} 条记录${filtering ? ' · 已筛选' : ''}` : '没有记录'}
        </p>
      </>
    ),
    [date, day?.flat.length, filtering],
  );

  if (!day) return <Empty>没有 {date} 的记录</Empty>;
  const rows = day.flat.filter((entry) => !filtering || matchesEntry(entry, date));
  const reports = index.value?.reports ?? [];
  const weekReport = reports.find((r) => r.level === 'weekly' && r.period === isoWeekKey(date));
  const monthReport = reports.find((r) => r.level === 'monthly' && r.period === date.slice(0, 7));

  const domainCounts = new Map<string, number>();
  for (const entry of day.flat) {
    domainCounts.set(entry.domain, (domainCounts.get(entry.domain) ?? 0) + 1);
  }
  const domainRows = [...domainCounts.entries()].sort((a, b) => b[1] - a[1]);
  const domainTotal = domainRows.reduce((n, [, v]) => n + v, 0);

  return (
    <div class="day-layout">
      <div class="day-main">
        <div class="day-bar">
          <div class="tabs">
            <button
              type="button"
              class={effectiveTab === 'summary' ? 'on' : ''}
              disabled={!day.summary.length}
              onClick={() => setTab('summary')}
            >
              整理
            </button>
            <button
              type="button"
              class={effectiveTab === 'flow' ? 'on' : ''}
              onClick={() => setTab('flow')}
            >
              流水 <b>{rows.length}</b>
            </button>
          </div>
          <div class="daynav">
            {/* 方向和快捷键一致：左边 / [ 是更早一天，右边 / ] 是更晚一天 */}
            {older ? <a href={dayHref(older.date)}>← {fmtDate(older.date)}</a> : null}
            {newer ? <a href={dayHref(newer.date)}>{fmtDate(newer.date)} →</a> : null}
          </div>
        </div>
        {effectiveTab === 'summary' ? (
          <article class="md summary">
            {day.summary.length ? (
              day.summary.map((section, i) => (
                <section key={section.head}>
                  <h2>{section.head}</h2>
                  <div
                    dangerouslySetInnerHTML={{ __html: summaryHtml[i] || inlineHtml(section.body) }}
                  />
                </section>
              ))
            ) : (
              <Empty>当天还没有整理</Empty>
            )}
          </article>
        ) : rows.length ? (
          <EntryList entries={rows} big />
        ) : (
          <Empty>没有匹配的条目</Empty>
        )}
      </div>
      <aside class="day-side">
        <section class="side-card">
          <h3>这一天</h3>
          <dl class="side-stats">
            <div>
              <dt>记录</dt>
              <dd>
                {day.flat.length}
                <small>条</small>
              </dd>
            </div>
            <div>
              <dt>归属</dt>
              <dd>
                {domainRows.length}
                <small>类</small>
              </dd>
            </div>
          </dl>
          {domainTotal ? (
            <>
              <div class="side-bar" role="img" aria-label="当天归属分布">
                {domainRows.map(([key, n]) => (
                  <span
                    key={key}
                    class={`seg dom-${key}`}
                    style={{ flex: n }}
                    title={`${domainLabel(key)} ${n} 条`}
                  />
                ))}
              </div>
              <div class="side-legend">
                {domainRows.map(([key, n]) => (
                  <span key={key}>
                    <i class={`sw dom-${key}`} />
                    {domainLabel(key)}
                    <b>{n}</b>
                  </span>
                ))}
              </div>
            </>
          ) : null}
        </section>
        <section class={`side-card${weekReport || monthReport ? '' : ' is-empty'}`}>
          <h3>相关总结</h3>
          {weekReport || monthReport ? (
            <div class="side-links">
              {weekReport ? (
                <a href={docHref(weekReport.path)}>
                  <span>本周</span>
                  <b>{weekReport.period}</b>
                  <i aria-hidden="true">›</i>
                </a>
              ) : null}
              {monthReport ? (
                <a href={docHref(monthReport.path)}>
                  <span>本月</span>
                  <b>{monthReport.period}</b>
                  <i aria-hidden="true">›</i>
                </a>
              ) : null}
            </div>
          ) : (
            <p class="side-none">本周和本月都还没有总结</p>
          )}
        </section>
        <Toc inline />
      </aside>
    </div>
  );
}

export function TaskPage({ path }: { path: string }) {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const full = path.endsWith('.md') ? path : `${path}.md`;
  const { payload, error } = useDoc(full);
  const task = payload?.data as Task | undefined;
  const [tab, setTab] = useState<TaskTrackTab>('subtasks');
  usePageHead(
    () => (
      <>
        <h1>{task?.title ?? payload?.title ?? '任务'}</h1>
      </>
    ),
    [task?.title, payload?.title],
  );
  if (error) return <Empty>{error}</Empty>;
  if (!payload) return <Empty>加载中…</Empty>;
  if (!payload.exists || !task) return <Empty>任务不存在</Empty>;

  const notesHtml =
    payload?.sections?.find((section) => section.head === '资料' || section.head === '备注')
      ?.html ?? '';
  const overdue = Boolean(task.due && task.due < todayKey() && task.status !== '已完成');
  const dueLeft = task.due ? daysBetween(todayKey(), task.due) : null;
  const dueText =
    dueLeft === null
      ? ''
      : dueLeft > 0
        ? `还剩 ${dueLeft} 天`
        : dueLeft === 0
          ? '今天截止'
          : `已过 ${-dueLeft} 天`;
  const summaryTask = (index.value?.tasks ?? []).find((item) => item.path === task.path);
  const events = summaryTask?.events ?? [];
  const related = (index.value?.issues ?? []).filter((i) => i.task === task.id);

  const tabs = [
    ['subtasks', `子任务 ${task.progress.done}/${task.progress.total}`],
    ['nodes', `节点 ${task.nodes.length}`],
    ['pending', `待决 ${task.pending.length}`],
    ['notes', '资料'],
    ['flow', `流水 ${events.length}`],
    ['issues', `相关问题 ${related.length}`],
  ] as const;

  return (
    <div>
      <div class="task-progress">
        <div class="tp-line">
          <span class={`status-pill ${task.status === '进行中' ? 's-open' : 's-done'}`}>
            {task.status || '未开始'}
          </span>
          {task.id ? (
            // biome-ignore lint/a11y/useSemanticElements: 编号只是复制触发器，保持行内布局
            <span
              class="copy-chip task-id"
              data-copy={task.id}
              role="button"
              tabIndex={0}
              title={`点击复制 ${task.id}`}
            >
              {task.id}
            </span>
          ) : null}
          {task.project ? <span class="task-project">{task.project}</span> : null}
          {task.due ? (
            <span class={`task-due${overdue ? ' overdue' : ''}`}>
              截止 {task.due}
              {dueText ? ` · ${dueText}` : ''}
            </span>
          ) : null}
          {summaryTask?.next[0] ? (
            <span class="tp-meta">
              下一项 <b>{summaryTask.next[0].text}</b>
            </span>
          ) : null}
          {task.pending.length ? <span class="tp-meta">待决 {task.pending.length} 项</span> : null}
          <span class="tp-sub">
            子任务 {task.progress.done}/{task.progress.total} ·{' '}
            {pct(task.progress.done, task.progress.total)}%
          </span>
        </div>
        <TaskTimeline task={task} tab={tab} today={todayKey()} />
      </div>
      {task.background ? (
        <blockquote
          class="task-background"
          dangerouslySetInnerHTML={{ __html: inlineHtml(task.background) }}
        />
      ) : null}
      <div class="tabs">
        {tabs.map(([key, label]) => (
          <button
            type="button"
            key={key}
            class={tab === key ? 'on' : ''}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'subtasks' ? (
        task.subtasks.length ? (
          <article class="md task-doc">
            <SubtaskTree nodes={task.subtasks} />
          </article>
        ) : (
          <Empty>还没有拆子任务</Empty>
        )
      ) : null}
      {tab === 'nodes' ? (
        task.nodes.length ? (
          <ul class="task-nodes">
            {task.nodes.map((node) => (
              <li key={node.line}>
                <span class="time">{node.date}</span>
                {node.type ? <span class="tag t-other">{node.type}</span> : null}
                <span dangerouslySetInnerHTML={{ __html: inlineHtml(node.text) }} />
              </li>
            ))}
          </ul>
        ) : (
          <Empty>还没有节点</Empty>
        )
      ) : null}
      {tab === 'pending' ? (
        task.pending.length ? (
          <ul class="pending-list">
            {task.pending.map((item) => (
              <li key={item.line}>
                <b>{item.id}</b>
                <span>{item.text}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>没有待决问题</Empty>
        )
      ) : null}
      {tab === 'notes' ? (
        notesHtml ? (
          <article class="md task-doc" dangerouslySetInnerHTML={{ __html: notesHtml }} />
        ) : (
          <Empty>没有资料</Empty>
        )
      ) : null}
      {tab === 'flow' ? (
        events.length ? (
          <ul class="task-events">
            {events.map((event, i) => (
              <li key={`${event.date}-${event.time}-${i}`}>
                <a class="time" href={dayHref(event.date)}>
                  {event.date.slice(5)} {event.time}
                </a>
                <span dangerouslySetInnerHTML={{ __html: inlineHtml(event.text) }} />
              </li>
            ))}
          </ul>
        ) : (
          <Empty>流水里还没有提到这个任务</Empty>
        )
      ) : null}
      {tab === 'issues' ? (
        related.length ? (
          <div class="doc-list">
            {related.map((issue) => (
              <a class="doc-row" href={docHref(issue.path)} key={issue.path}>
                <span class="status-pill s-open">{issue.status}</span>
                <span class="doc-main">{issue.title}</span>
                <span class="doc-meta">{issue.date}</span>
              </a>
            ))}
          </div>
        ) : (
          <Empty>没有相关问题</Empty>
        )
      ) : null}
    </div>
  );
}

function SubtaskTree({ nodes }: { nodes: Subtask[] }) {
  return (
    <ul class="subtasks">
      {nodes.map((node) => {
        const parent = node.children.length > 0;
        const done = parent ? node.complete : node.checkbox;
        return (
          <li key={node.line} class={`st${done ? ' done' : ''}${parent ? ' parent' : ''}`}>
            <div class="st-line">
              <span class="st-box" />
              <span class="st-text" dangerouslySetInnerHTML={{ __html: inlineHtml(node.text) }} />
              {node.doneAt ? <span class="st-date">{node.doneAt.slice(5, 10)}</span> : null}
              {parent ? (
                <span class="st-prog">
                  <Meter done={node.done} total={node.total} />
                  <span class="meter-num">
                    {node.done}/{node.total}
                  </span>
                </span>
              ) : null}
            </div>
            {node.notes.map((note) => (
              <div
                class="st-note"
                key={note}
                dangerouslySetInnerHTML={{ __html: inlineHtml(note) }}
              />
            ))}
            {node.children.length ? <SubtaskTree nodes={node.children} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

function daysBetween(from: string, to: string): number | null {
  if (!from || !to) return null;
  const a = new Date(`${from.slice(0, 10)}T00:00:00`);
  const b = new Date(`${to.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export function RoadmapPage({ topic }: { topic: string }) {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const path = `learning/roadmaps/${topic.replace(/\.md$/, '')}.md`;
  const { payload, error } = useDoc(path);
  const roadmap = payload?.data as Roadmap | undefined;
  usePageHead(
    () => (
      <div>
        <a class="crumb" href="#/documents">
          ← 文档
        </a>
        <h1>{roadmap?.title ?? payload?.title ?? '学习路线'}</h1>
      </div>
    ),
    [roadmap?.title, payload?.title],
  );
  if (error) return <Empty>{error}</Empty>;
  if (!payload) return <Empty>加载中…</Empty>;
  if (!payload.exists || !roadmap) return <Empty>学习路线不存在</Empty>;

  const notes = (index.value?.learning.notes ?? []).filter(
    (n) => n.roadmap === topic.replace(/\.md$/, ''),
  );
  const stepNotes = new Map<number, typeof notes>();
  for (const note of notes) {
    if (!note.step) continue;
    stepNotes.set(note.step, [...(stepNotes.get(note.step) ?? []), note]);
  }
  const current = roadmap.steps.find((s) => s.state === 'current' || s.state === 'unplanned');
  const extraSections = (payload.sections ?? []).filter((s) => !/^第\s*\d+\s*步/.test(s.head));

  return (
    <div>
      <div class="rm-stats">
        <span class="rm-big">
          {roadmap.progress.stepsDone}
          <small>/{roadmap.progress.stepsTotal} 步</small>
        </span>
        <span
          class="meter segs"
          role="img"
          aria-label={`${roadmap.progress.stepsDone}/${roadmap.progress.stepsTotal} 步`}
        >
          {roadmap.steps.map((step) => {
            const width =
              step.state === 'done'
                ? 100
                : step.total
                  ? Math.round((step.done / step.total) * 100)
                  : 0;
            return (
              <i key={`seg-${step.index}`} class={`seg ${step.state}`}>
                <b style={{ width: `${width}%` }} />
              </i>
            );
          })}
        </span>
        <span class="rm-sub">
          {roadmap.progress.total
            ? `知识点 ${roadmap.progress.done}/${roadmap.progress.total}`
            : '还没有展开的步骤'}
        </span>
        {current ? (
          <span class="rm-now">
            当前 第 {current.order} 步 · {current.title}
          </span>
        ) : null}
      </div>
      {payload.lead ? (
        <div class="rm-intro md" dangerouslySetInnerHTML={{ __html: payload.lead }} />
      ) : null}
      <ol class="rm-track">
        {roadmap.steps.map((step) => (
          <li class={`rm-step ${step.state}`} key={`step-${step.index}`}>
            <span class="rm-idx">{step.state === 'done' ? '✓' : step.order}</span>
            <div class="rm-card">
              <span class="rm-name">{step.title}</span>
              <span class="rm-meta">
                {step.total ? `${step.done}/${step.total}` : stepLabel(step.state)}
              </span>
            </div>
            {step.state !== 'locked' && step.nodes.length ? (
              <ul class="rm-leaves">
                {step.nodes.map((node) => (
                  <li
                    key={node.line}
                    class={`rm-leaf${node.done ? ' done' : ''}${node.skipped ? ' skipped' : ''}`}
                  >
                    <span class="rm-dot" />
                    {node.resources.length ? (
                      <details class="rm-leaf-res">
                        <summary
                          class="rm-text"
                          dangerouslySetInnerHTML={{ __html: inlineHtml(node.text) }}
                        />
                        <div class="rm-more">
                          {node.notes ? (
                            <div
                              class="md rm-desc"
                              dangerouslySetInnerHTML={{ __html: inlineHtml(node.notes) }}
                            />
                          ) : null}
                          <ul class="rm-res">
                            {node.resources.map((resource, i) => (
                              <li
                                key={`${node.line}-${i}`}
                                class={`${resource.done ? 'done' : ''}${resource.skipped ? ' skipped' : ''}`}
                              >
                                <span class="rm-check" />
                                <span
                                  dangerouslySetInnerHTML={{ __html: inlineHtml(resource.text) }}
                                />
                              </li>
                            ))}
                          </ul>
                        </div>
                      </details>
                    ) : (
                      <span
                        class="rm-text"
                        dangerouslySetInnerHTML={{ __html: inlineHtml(node.text) }}
                      />
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
            {step.notes ? (
              step.state === 'locked' ? (
                <div class="rm-note" dangerouslySetInnerHTML={{ __html: inlineHtml(step.notes) }} />
              ) : (
                <details class="rm-note">
                  <summary>范围与说明</summary>
                  <div class="md" dangerouslySetInnerHTML={{ __html: inlineHtml(step.notes) }} />
                </details>
              )
            ) : null}
            {step.state === 'locked' ? (
              <div class="rm-lock">完成第 {step.order - 1} 步后解锁</div>
            ) : step.state === 'unplanned' ? (
              <div class="rm-lock open">轮到这一步了，还没展开</div>
            ) : null}
            {stepNotes.get(step.order)?.length ? (
              <ul class="step-notes">
                {stepNotes.get(step.order)?.map((note) => (
                  <li key={note.path}>
                    <a class="doc-main" href={docHref(note.path)}>
                      {note.title}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>
      {extraSections.map((section) => (
        <details class="raw" key={section.head}>
          <summary>{section.head}</summary>
          <article class="md" dangerouslySetInnerHTML={{ __html: section.html }} />
        </details>
      ))}
    </div>
  );
}

function stepLabel(state: string): string {
  return state === 'done'
    ? '已完成'
    : state === 'current'
      ? '进行中'
      : state === 'locked'
        ? '未展开'
        : '未规划';
}

function GenericDocPage({ path }: { path: string }) {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const { payload, error } = useDoc(path);
  const learningDoc = path.startsWith('learning/');
  usePageHead(
    () => (
      <div>
        {learningDoc ? (
          <a class="crumb" href="#/documents">
            ← 文档
          </a>
        ) : null}
        <h1>{payload?.title ?? path}</h1>
        {payload?.meta ? <MetaBar meta={payload.meta} /> : null}
      </div>
    ),
    [payload?.title, payload?.meta, path],
  );

  if (error) return <Empty>{error}</Empty>;
  if (!payload) return <Empty>加载中…</Empty>;
  if (!payload.exists)
    return <Empty>{payload.foreign ? '跨仓库文档已不存在' : '文档不存在'}</Empty>;
  if (payload.kind === 'task') return <TaskPage path={path} />;
  if (payload.kind === 'roadmap') {
    const topic = path.replace(/^learning\/roadmaps\//, '').replace(/\.md$/, '');
    return <RoadmapPage topic={topic} />;
  }

  return (
    <div>
      <Annotations
        path={path}
        html={payload.html ?? ''}
        writable={!payload.foreign && path.startsWith('learning/')}
        kind={payload.kind}
      />
      {payload.backlinks?.length ? (
        <section class="doc-group backlinks">
          <div class="doc-group-head">
            被引用<span>{payload.backlinks.length} 处</span>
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

export function DocPage({ path }: { path: string }) {
  const clean = path.replace(/^\.?\//, '');
  if (isDailyNotePath(clean) || clean.startsWith('learning/daily/'))
    return <StudyPage tab="daily" item={clean} />;
  if (clean.startsWith('learning/weekly/')) return <StudyPage tab="weekly" item={clean} />;
  if (clean.startsWith('learning/roadmaps/')) {
    const topic = clean.replace(/^learning\/roadmaps\//, '').replace(/\.md$/, '');
    return <RoadmapPage topic={topic} />;
  }
  if (clean.startsWith('learning/notes/')) return <KnowledgeArticle path={clean} />;
  return <GenericDocPage path={clean} />;
}

export { dayHref, domainLabel, TagChip };
