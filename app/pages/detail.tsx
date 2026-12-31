import { useEffect, useState } from 'preact/hooks';
import type { Subtask, Task } from '../../core/model.ts';
import { isDailyNotePath } from '../../core/paths.ts';
import {
  addSubtask,
  type DocPayload,
  deleteSubtask,
  deleteTask,
  editSubtask,
  hardDeleteTask,
  restoreSubtask,
  restoreTask,
  saveSubtaskDone,
  softDeleteSubtask,
  updateTask,
} from '../api.ts';
import { Annotations } from '../components/Annotations.tsx';
import { EntryList } from '../components/EntryList.tsx';
import { ReadToggle } from '../components/ReadToggle.tsx';
import { isFiltering, matchesEntry } from '../filters.ts';
import { canFilter, Toc, usePageHead } from '../layout.tsx';
import { dayHref, docHref, navigate } from '../router.ts';
import { clearDocCache, days, getDoc, index, revision } from '../store.ts';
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

function closeDetails(e: { currentTarget: EventTarget | null }) {
  const details = (e.currentTarget as HTMLElement | null)?.closest('details');
  if (details) details.open = false;
}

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
        <div>
          <h1>
            {date} <span class="weekday">{day?.weekday ?? ''}</span>
          </h1>
          <p class="sub">
            {day ? `${day.entries.length} 条记录${filtering ? ' · 已筛选' : ''}` : '没有记录'}
          </p>
        </div>
      </>
    ),
    [date, day?.entries.length, filtering],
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
                {day.entries.length}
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
      <ReadToggle
        key={summaryPath}
        floating
        path={summaryPath}
        read={dayDoc?.meta?.read === true}
      />
    </div>
  );
}

export function TaskPage({ path }: { path: string }) {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const full = path.endsWith('.md') ? path : `${path}.md`;
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      for (const details of document.querySelectorAll<HTMLDetailsElement>(
        '.task-menu[open], .st-menu[open]',
      )) {
        if (!details.contains(e.target as Node)) details.open = false;
      }
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);
  const { payload, error } = useDoc(full);
  // revision 变化时重新拉取期间保留上一次的文档，避免整页闪回「加载中」把滚动位置顶回顶部
  const [lastPayload, setLastPayload] = useState<DocPayload | null>(null);
  useEffect(() => {
    if (payload) setLastPayload(payload);
  }, [payload]);
  const shown = payload ?? lastPayload;
  const task = shown?.data as Task | undefined;
  const [tab, setTab] = useState<TaskTrackTab>('subtasks');
  const [savingLine, setSavingLine] = useState(0);
  const [saveError, setSaveError] = useState('');
  const [editing, setEditing] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formStatus, setFormStatus] = useState('');
  const [formProject, setFormProject] = useState('');
  const [formDue, setFormDue] = useState('');
  const [formBackground, setFormBackground] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteMode, setDeleteMode] = useState<'' | 'soft' | 'hard'>('');
  const [deleteReason, setDeleteReason] = useState('');
  const [notice, setNotice] = useState('');
  const [addingRoot, setAddingRoot] = useState(false);
  const [newRootText, setNewRootText] = useState('');
  usePageHead(
    () => (
      <>
        <h1>{task?.title ?? payload?.title ?? '任务'}</h1>
      </>
    ),
    [task?.title, payload?.title],
  );
  if (error) return <Empty>{error}</Empty>;
  if (!shown) return <Empty>加载中…</Empty>;
  if (!shown.exists || !task) return <Empty>任务不存在</Empty>;

  const notesHtml =
    shown.sections?.find((section) => section.head === '资料' || section.head === '备注')?.html ??
    '';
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

  const toggleSubtask = async (line: number, done: boolean) => {
    if (savingLine) return;
    setSavingLine(line);
    setSaveError('');
    try {
      await saveSubtaskDone({ path: task.path, line, done });
      clearDocCache();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingLine(0);
    }
  };

  const base = shown.hash;
  const runAction = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setSaveError('');
    try {
      await fn();
      clearDocCache();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const startEdit = () => {
    setFormTitle(task.title);
    setFormStatus(task.status || '未开始');
    setFormProject(task.project);
    setFormDue(task.due);
    setFormBackground(task.background);
    setSaveError('');
    setEditing(true);
  };
  const saveFields = () =>
    runAction(async () => {
      if (!formTitle.trim()) throw new Error('标题不能为空');
      await updateTask({
        path: task.path,
        base,
        fields: {
          title: formTitle,
          status: formStatus,
          project: formProject,
          due: formDue,
          background: formBackground,
        },
      });
      setEditing(false);
    });
  const doSoftDelete = () =>
    runAction(async () => {
      if (!deleteReason.trim()) throw new Error('请填写删除原因');
      await deleteTask({ path: task.path, base, reason: deleteReason });
      setDeleteMode('');
      setDeleteReason('');
      setNotice('已标记为不再需要做：记录保留并划线显示，可随时恢复。');
    });
  const doHardDelete = () =>
    runAction(async () => {
      await hardDeleteTask({ path: task.path, base });
      setDeleteMode('');
      navigate('#/tasks');
    });
  const statusOptions = index.value?.config.status.task ?? ['未开始', '进行中', '已完成', '搁置'];
  const projectOptions = index.value?.config.projects ?? [];
  const addRoot = () =>
    runAction(async () => {
      await addSubtask({ path: task.path, base, text: newRootText });
      setNewRootText('');
      setAddingRoot(false);
    });
  const subtaskOp = async (fn: () => Promise<unknown>) => {
    await runAction(fn);
  };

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
      {task.deleted ? (
        <div class="task-deleted-banner">
          <span>
            不再需要做（已划掉，记录保留）{task.deletedAt ? ` · ${task.deletedAt}` : ''}
            {task.deletedReason ? ` · 原因：${task.deletedReason}` : ''}
          </span>
          <span class="task-deleted-actions">
            <button
              type="button"
              class="task-btn"
              disabled={busy}
              onClick={() => void runAction(() => restoreTask({ path: task.path, base }))}
            >
              恢复任务
            </button>
            <button
              type="button"
              class="task-btn danger"
              disabled={busy}
              onClick={() => {
                setDeleteMode('hard');
                setSaveError('');
              }}
            >
              硬删除
            </button>
          </span>
        </div>
      ) : null}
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
          {task.source && /^(?:#|https?:\/\/|mailto:)/i.test(task.source) ? (
            <a
              class="task-source"
              href={task.source}
              {...(/^https?:\/\//i.test(task.source) ? { target: '_blank', rel: 'noopener' } : {})}
              title="查看来源"
            >
              {/[/?&]mail\b|uid=/.test(task.source) ? '原邮件' : '来源'} ↗
            </a>
          ) : null}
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
          {!task.deleted ? (
            <details class="task-menu">
              <summary aria-label="任务操作" title="任务操作">
                ⋯
              </summary>
              <div class="task-menu-pop">
                <button
                  type="button"
                  onClick={(e) => {
                    closeDetails(e);
                    setDeleteMode('');
                    setSaveError('');
                    startEdit();
                  }}
                >
                  编辑任务
                </button>
                <button
                  type="button"
                  title="任务不再需要做：保留记录并划线显示，可恢复"
                  onClick={(e) => {
                    closeDetails(e);
                    setDeleteMode('soft');
                    setEditing(false);
                    setSaveError('');
                  }}
                >
                  软删除
                </button>
                <button
                  type="button"
                  class="danger"
                  title="彻底删除任务文件，不可恢复"
                  onClick={(e) => {
                    closeDetails(e);
                    setDeleteMode('hard');
                    setEditing(false);
                    setSaveError('');
                  }}
                >
                  硬删除
                </button>
              </div>
            </details>
          ) : null}
        </div>
        {notice ? <p class="task-notice">{notice}</p> : null}
        {deleteMode === 'soft' && !task.deleted ? (
          <div class="task-delete-form">
            <input
              class="task-input"
              value={deleteReason}
              onInput={(e) => setDeleteReason((e.target as HTMLInputElement).value)}
              placeholder="软删除原因（必填，会写进任务文件）"
            />
            <button
              type="button"
              class="task-btn primary"
              disabled={busy}
              onClick={() => void doSoftDelete()}
            >
              确认软删除
            </button>
            <button type="button" class="task-btn" onClick={() => setDeleteMode('')}>
              取消
            </button>
          </div>
        ) : null}
        {deleteMode === 'hard' ? (
          <div class="task-delete-form">
            <span>彻底删除任务文件「{task.title}」，无法恢复，确定吗？</span>
            <button
              type="button"
              class="task-btn danger"
              disabled={busy}
              onClick={() => void doHardDelete()}
            >
              确认硬删除
            </button>
            <button type="button" class="task-btn" onClick={() => setDeleteMode('')}>
              取消
            </button>
          </div>
        ) : null}
        {editing && !task.deleted ? (
          <form
            class="task-edit-form"
            onSubmit={(e) => {
              e.preventDefault();
              void saveFields();
            }}
          >
            <label>
              标题
              <input
                class="task-input"
                value={formTitle}
                onInput={(e) => setFormTitle((e.target as HTMLInputElement).value)}
              />
            </label>
            <div class="task-form-row">
              <label>
                状态
                <select
                  class="task-input"
                  value={formStatus}
                  onChange={(e) => setFormStatus((e.target as HTMLSelectElement).value)}
                >
                  {statusOptions.map((st) => (
                    <option value={st} key={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                项目
                <select
                  class="task-input"
                  value={formProject}
                  onChange={(e) => setFormProject((e.target as HTMLSelectElement).value)}
                >
                  <option value="">（无）</option>
                  {projectOptions.map((pr) => (
                    <option value={pr} key={pr}>
                      {pr}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                截止日期
                <input
                  class="task-input"
                  type="date"
                  value={formDue}
                  onInput={(e) => setFormDue((e.target as HTMLInputElement).value)}
                />
              </label>
            </div>
            <label>
              背景 / 目标
              <textarea
                class="task-input task-textarea"
                rows={2}
                value={formBackground}
                onInput={(e) => setFormBackground((e.target as HTMLTextAreaElement).value)}
              />
            </label>
            {saveError ? <p class="subtask-error">{saveError}</p> : null}
            <div class="task-form-actions">
              <button type="submit" class="task-btn primary" disabled={busy || !formTitle.trim()}>
                {busy ? '保存中…' : '保存'}
              </button>
              <button type="button" class="task-btn" onClick={() => setEditing(false)}>
                取消
              </button>
            </div>
          </form>
        ) : null}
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
        <>
          {saveError && !editing ? <p class="subtask-error">{saveError}</p> : null}
          {task.subtasks.length ? (
            <article class="md task-doc">
              <SubtaskTree
                nodes={task.subtasks}
                savingLine={savingLine}
                onToggle={toggleSubtask}
                busy={busy}
                onAdd={(parentLine, text) =>
                  subtaskOp(async () => {
                    await addSubtask({ path: task.path, base, parentLine, text });
                  })
                }
                onEdit={(line, text) =>
                  subtaskOp(async () => {
                    await editSubtask({ path: task.path, base, line, text });
                  })
                }
                onDelete={(line) =>
                  subtaskOp(async () => {
                    await deleteSubtask({ path: task.path, base, line });
                  })
                }
                onSoftDelete={(line) =>
                  subtaskOp(async () => {
                    await softDeleteSubtask({ path: task.path, base, line });
                    setNotice('已标记为不再需要做：记录保留并划线显示，可点「恢复」撤回。');
                  })
                }
                onRestore={(line) =>
                  subtaskOp(async () => {
                    await restoreSubtask({ path: task.path, base, line });
                    setNotice('已恢复子任务。');
                  })
                }
              />
            </article>
          ) : !addingRoot ? (
            <Empty>还没有拆子任务</Empty>
          ) : null}
          {!task.deleted ? (
            <div class="subtask-add-root">
              {addingRoot ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newRootText.trim()) void addRoot();
                  }}
                >
                  <input
                    class="task-input"
                    value={newRootText}
                    onInput={(e) => setNewRootText((e.target as HTMLInputElement).value)}
                    placeholder="新子任务内容，回车保存"
                  />
                  <button
                    type="submit"
                    class="task-btn primary"
                    disabled={busy || !newRootText.trim()}
                  >
                    添加
                  </button>
                  <button
                    type="button"
                    class="task-btn"
                    onClick={() => {
                      setAddingRoot(false);
                      setNewRootText('');
                    }}
                  >
                    取消
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  class="task-btn"
                  onClick={() => {
                    setAddingRoot(true);
                    setSaveError('');
                  }}
                >
                  ＋ 添加子任务
                </button>
              )}
            </div>
          ) : null}
        </>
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

interface SubtaskActions {
  busy: boolean;
  onAdd: (parentLine: number, text: string) => Promise<void>;
  onEdit: (line: number, text: string) => Promise<void>;
  onDelete: (line: number) => Promise<void>;
  onSoftDelete: (line: number) => Promise<void>;
  onRestore: (line: number) => Promise<void>;
}

function SubtaskNode({
  node,
  savingLine,
  onToggle,
  busy,
  onAdd,
  onEdit,
  onDelete,
  onSoftDelete,
  onRestore,
  inheritedDeleted = false,
}: {
  node: Subtask;
  inheritedDeleted?: boolean;
  savingLine: number;
  onToggle: (line: number, done: boolean) => void;
} & SubtaskActions) {
  const parent = node.children.length > 0;
  const deleted = node.deleted || inheritedDeleted;
  const done = parent ? node.complete : node.checkbox;
  // 子任务全部完成的父项默认收起；完成状态变化时跟随展开/收起
  const [collapsed, setCollapsed] = useState(node.complete);
  const [mode, setMode] = useState<'view' | 'edit' | 'add' | 'delete'>('view');
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  useEffect(() => {
    setCollapsed(node.complete);
  }, [node.complete]);
  const submit = async (fn: () => Promise<void>) => {
    if (pending || busy) return;
    setPending(true);
    try {
      await fn();
      setMode('view');
      setDraft('');
    } finally {
      setPending(false);
    }
  };
  return (
    <li
      key={node.line}
      class={`st${done ? ' done' : ''}${parent ? ' parent' : ''}${collapsed ? ' collapsed' : ''}${deleted ? ' cancelled' : ''}`}
    >
      <div class="st-line">
        {parent ? (
          <button
            type="button"
            class="st-box st-fold"
            aria-expanded={!collapsed}
            aria-label={collapsed ? `展开子任务：${node.text}` : `收起子任务：${node.text}`}
            title={collapsed ? '展开子任务' : '收起子任务'}
            onClick={() => setCollapsed((value) => !value)}
          />
        ) : deleted ? (
          <span
            class="st-box st-cancel"
            role="img"
            aria-label={`不再需要做：${node.text}`}
            title="不再需要做"
          >
            –
          </span>
        ) : (
          <button
            type="button"
            class="st-box"
            aria-pressed={done}
            aria-label={done ? `取消完成：${node.text}` : `标记完成：${node.text}`}
            title={done ? `点击取消完成${node.doneAt ? `（${node.doneAt}）` : ''}` : '点击标记完成'}
            disabled={savingLine > 0 || busy}
            onClick={() => onToggle(node.line, !done)}
          />
        )}
        {mode === 'edit' ? (
          <form
            class="st-inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft.trim()) void submit(() => onEdit(node.line, draft));
            }}
          >
            <input
              class="task-input"
              value={draft}
              onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
            />
            <button type="submit" class="task-btn primary" disabled={pending || !draft.trim()}>
              保存
            </button>
            <button type="button" class="task-btn" onClick={() => setMode('view')}>
              取消
            </button>
          </form>
        ) : (
          <>
            <span class="st-text" dangerouslySetInnerHTML={{ __html: inlineHtml(node.text) }} />
            {node.deleted ? <span class="st-cancelled-badge">不再需要</span> : null}
            {node.doneAt ? (
              <span class="st-date" title={`完成于 ${node.doneAt}`}>
                {node.doneAt.slice(5, 10)}
              </span>
            ) : null}
            {node.deleted && node.deletedAt ? (
              <span class="st-date" title={`标记不再需要做于 ${node.deletedAt}`}>
                {node.deletedAt.slice(5, 10)}
              </span>
            ) : null}
            {parent ? (
              <span class="st-prog">
                <Meter done={node.done} total={node.total} />
                <span class="meter-num">
                  {node.done}/{node.total}
                </span>
              </span>
            ) : null}
            {inheritedDeleted ? null : (
              <span class="st-actions">
                {node.deleted ? (
                  <button
                    type="button"
                    class="st-act"
                    title="恢复子任务"
                    aria-label={`恢复子任务：${node.text}`}
                    onClick={() => void submit(() => onRestore(node.line))}
                  >
                    恢复
                  </button>
                ) : (
                  <details class="st-menu">
                    <summary aria-label={`操作子任务：${node.text}`} title="操作">
                      ⋯
                    </summary>
                    <div class="st-menu-pop">
                      <button
                        type="button"
                        title="编辑子任务"
                        aria-label={`编辑子任务：${node.text}`}
                        onClick={(e) => {
                          closeDetails(e);
                          setDraft(node.text);
                          setMode('edit');
                        }}
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        title="添加子任务"
                        aria-label={`添加到子任务：${node.text}`}
                        onClick={(e) => {
                          closeDetails(e);
                          setDraft('');
                          setMode('add');
                        }}
                      >
                        添加子任务
                      </button>
                      <button
                        type="button"
                        title="不再需要做（软删除，保留划线，可恢复）"
                        aria-label={`软删除子任务：${node.text}`}
                        onClick={(e) => {
                          closeDetails(e);
                          void submit(() => onSoftDelete(node.line));
                        }}
                      >
                        软删除
                      </button>
                      <button
                        type="button"
                        class="danger"
                        title="彻底删除子任务（不可恢复）"
                        aria-label={`硬删除子任务：${node.text}`}
                        onClick={(e) => {
                          closeDetails(e);
                          if (
                            parent &&
                            !window.confirm(
                              `硬删除父任务「${node.text}」会同时删除它下面的所有子任务，确定吗？`,
                            )
                          ) {
                            return;
                          }
                          setMode('delete');
                        }}
                      >
                        硬删除
                      </button>
                    </div>
                  </details>
                )}
              </span>
            )}
          </>
        )}
      </div>
      {mode === 'add' ? (
        <form
          class="st-inline-form st-child-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) void submit(() => onAdd(node.line, draft));
          }}
        >
          <input
            class="task-input"
            value={draft}
            onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
            placeholder="新子任务内容，回车保存"
          />
          <button type="submit" class="task-btn primary" disabled={pending || !draft.trim()}>
            添加
          </button>
          <button type="button" class="task-btn" onClick={() => setMode('view')}>
            取消
          </button>
        </form>
      ) : null}
      {mode === 'delete' ? (
        <div class="st-inline-form st-delete-confirm">
          <span>
            彻底删除「{node.text}」{parent ? '及其所有子任务' : ''}，无法恢复，确定吗？
          </span>
          <button
            type="button"
            class="task-btn danger"
            disabled={pending}
            onClick={() => void submit(() => onDelete(node.line))}
          >
            确认硬删除
          </button>
          <button type="button" class="task-btn" onClick={() => setMode('view')}>
            取消
          </button>
        </div>
      ) : null}
      {node.notes.map((note) => (
        <div class="st-note" key={note} dangerouslySetInnerHTML={{ __html: inlineHtml(note) }} />
      ))}
      {node.children.length && !collapsed ? (
        <SubtaskTree
          nodes={node.children}
          savingLine={savingLine}
          onToggle={onToggle}
          busy={busy}
          onAdd={onAdd}
          onEdit={onEdit}
          onDelete={onDelete}
          onSoftDelete={onSoftDelete}
          onRestore={onRestore}
          inheritedDeleted={deleted}
        />
      ) : null}
    </li>
  );
}

function SubtaskTree({
  nodes,
  savingLine,
  onToggle,
  busy,
  onAdd,
  onEdit,
  onDelete,
  onSoftDelete,
  onRestore,
  inheritedDeleted = false,
}: {
  nodes: Subtask[];
  inheritedDeleted?: boolean;
  savingLine: number;
  onToggle: (line: number, done: boolean) => void;
} & SubtaskActions) {
  return (
    <ul class="subtasks">
      {nodes.map((node) => (
        <SubtaskNode
          key={node.line}
          node={node}
          savingLine={savingLine}
          onToggle={onToggle}
          busy={busy}
          onAdd={onAdd}
          onEdit={onEdit}
          onDelete={onDelete}
          onSoftDelete={onSoftDelete}
          onRestore={onRestore}
          inheritedDeleted={inheritedDeleted}
        />
      ))}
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

function GenericDocPage({ path }: { path: string }) {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const { payload, error } = useDoc(path);
  const learningDoc = path.startsWith('learning/');
  usePageHead(
    () => (
      <>
        <div>
          {learningDoc ? (
            <a class="crumb" href="#/documents">
              ← 文档
            </a>
          ) : null}
          <h1>{payload?.title ?? path}</h1>
          {payload?.meta ? <MetaBar meta={payload.meta} /> : null}
        </div>
      </>
    ),
    [payload?.title, payload?.meta, path],
  );

  if (error) return <Empty>{error}</Empty>;
  if (!payload) return <Empty>加载中…</Empty>;
  if (!payload.exists)
    return <Empty>{payload.foreign ? '跨仓库文档已不存在' : '文档不存在'}</Empty>;
  if (payload.kind === 'task') return <TaskPage path={path} />;

  return (
    <div>
      <Annotations
        path={path}
        html={payload.html ?? ''}
        writable={!payload.foreign && path.startsWith('learning/')}
      />
      <ReadToggle
        key={path}
        floating
        path={path}
        read={payload.meta?.read === true}
        disabled={payload.foreign}
      />
      {payload.backlinks?.length ? (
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

export function DocPage({ path }: { path: string }) {
  const clean = path.replace(/^\.?\//, '');
  if (isDailyNotePath(clean) || clean.startsWith('learning/daily/'))
    return <KnowledgeArticle path={clean} />;
  if (clean.startsWith('learning/notes/')) return <KnowledgeArticle path={clean} />;
  return <GenericDocPage path={clean} />;
}

export { dayHref, domainLabel, TagChip };
