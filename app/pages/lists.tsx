import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { createTask } from '../api.ts';
import { canFilter, usePageHead } from '../layout.tsx';
import { docHref, navigate, taskHref } from '../router.ts';
import { index, problems } from '../store.ts';
import { Empty, Meter, pct, todayKey } from '../utils.tsx';

function dueText(due: string): string {
  if (!due) return '';
  const today = todayKey();
  const a = new Date(`${today}T00:00:00`).getTime();
  const b = new Date(`${due.slice(0, 10)}T00:00:00`).getTime();
  if (Number.isNaN(b)) return '';
  const d = Math.round((b - a) / 86400000);
  return d > 0 ? `还剩 ${d} 天` : d === 0 ? '今天截止' : `已过 ${-d} 天`;
}

function statusPill(status: string) {
  const cls =
    status === '进行中'
      ? 's-open'
      : status === '已完成' || status === '已解决'
        ? 's-done'
        : 's-pause';
  return <span class={`status-pill ${cls}`}>{status || '进行中'}</span>;
}

function Group({
  title,
  count,
  children,
}: {
  title: string;
  count: string | number;
  children: ComponentChildren;
}) {
  return (
    <section class="doc-group">
      <div class="doc-group-head">
        {title}
        <span>{count}</span>
      </div>
      <div class="doc-list">{children}</div>
    </section>
  );
}

export function TaskListPage() {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const allTasks = index.value?.tasks ?? [];
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [project, setProject] = useState('');
  const [due, setDue] = useState('');
  const [background, setBackground] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const defaultCollapsed = (status: string) => status === '已完成';
  const deletedCount = allTasks.filter((t) => t.deleted).length;
  const tasks = allTasks;
  const statuses = index.value?.config.status.task ?? ['未开始', '进行中', '已完成', '搁置'];
  const projects = index.value?.config.projects ?? [];
  const groups = statuses
    .map((status) => [status, tasks.filter((t) => t.status === status)] as const)
    .filter(([, list]) => list.length);
  const other = tasks.filter((t) => !statuses.includes(t.status));
  if (other.length) groups.push(['其他', other] as unknown as (typeof groups)[number]);
  const active = allTasks.filter((t) => t.status === '进行中' && !t.deleted).length;
  const submitCreate = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const out = await createTask({ title, slug, project, due, background });
      setCreating(false);
      setTitle('');
      setSlug('');
      setProject('');
      setDue('');
      setBackground('');
      navigate(taskHref(out.path));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  usePageHead(
    () => (
      <>
        <h1>任务</h1>
        <p class="sub">
          {allTasks.length
            ? `${active} 个进行中 · 共 ${allTasks.length} 个${deletedCount ? `（${deletedCount} 个不再需要）` : ''}`
            : '还没有任务'}
        </p>
      </>
    ),
    [active, allTasks.length, deletedCount],
  );
  const toolbar = (
    <div class="task-toolbar">
      <button
        type="button"
        class="task-new-btn"
        onClick={() => {
          setCreating((v) => !v);
          setError('');
        }}
      >
        {creating ? '取消' : '＋ 新建任务'}
      </button>
    </div>
  );
  const createForm = creating ? (
    <form
      class="task-create-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submitCreate();
      }}
    >
      <label>
        标题
        <input
          class="task-input"
          value={title}
          onInput={(e) => setTitle((e.target as HTMLInputElement).value)}
          placeholder="任务标题"
          required
        />
      </label>
      <div class="task-form-row">
        <label>
          项目
          <select
            class="task-input"
            value={project}
            onChange={(e) => setProject((e.target as HTMLSelectElement).value)}
          >
            <option value="">（无）</option>
            {projects.map((p) => (
              <option value={p} key={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label>
          截止日期
          <input
            class="task-input"
            type="date"
            value={due}
            onInput={(e) => setDue((e.target as HTMLInputElement).value)}
          />
        </label>
        <label>
          文件名（可选）
          <input
            class="task-input"
            value={slug}
            onInput={(e) => setSlug((e.target as HTMLInputElement).value)}
            placeholder="留空自动生成"
          />
        </label>
      </div>
      <label>
        背景 / 目标
        <textarea
          class="task-input task-textarea"
          value={background}
          onInput={(e) => setBackground((e.target as HTMLTextAreaElement).value)}
          placeholder="一两句背景或目标"
          rows={2}
        />
      </label>
      {error ? <p class="subtask-error">{error}</p> : null}
      <div class="task-form-actions">
        <button type="submit" class="task-btn primary" disabled={busy || !title.trim()}>
          {busy ? '创建中…' : '创建任务'}
        </button>
        <button type="button" class="task-btn" onClick={() => setCreating(false)}>
          取消
        </button>
      </div>
    </form>
  ) : null;
  if (!allTasks.length)
    return (
      <div>
        {toolbar}
        {createForm}
        {!creating ? (
          <Empty>还没有任务。可以点上面的「新建任务」，或者跟 Claude 说「新建一个任务：xxx」</Empty>
        ) : null}
      </div>
    );
  return (
    <div>
      {toolbar}
      {createForm}
      {groups.map(([status, list]) => {
        const open = expanded[status] ?? !defaultCollapsed(status);
        return (
        <section class={`task-group${open ? '' : ' collapsed'}`} key={status}>
          <button
            type="button"
            class="task-group-head"
            aria-expanded={open}
            onClick={() => setExpanded((prev) => ({ ...prev, [status]: !open }))}
          >
            <span class="task-group-caret" aria-hidden="true" />
            {status}
            <span class="task-group-count">{list.length}</span>
          </button>
          {open ? (
          <div class="task-cards">
            {list.map((t) => {
              const today = todayKey();
              const next = t.deadlines
                .filter((d) => d.date >= today)
                .sort((a, b) => a.date.localeCompare(b.date))[0];
              const percent = t.progress.total ? pct(t.progress.done, t.progress.total) : 0;
              return (
                <a
                  class={`task-row${t.deleted ? ' deleted' : ''}`}
                  href={taskHref(t.path)}
                  key={t.path}
                >
                  <span class="task-row-main">
                    <span class="task-head-main">
                      <span class="task-title">{t.title}</span>
                      {t.id ? (
                        // biome-ignore lint/a11y/useSemanticElements: 编号在链接卡片里，不能再放 button
                        <span
                          class="copy-chip task-id"
                          data-copy={t.id}
                          role="button"
                          tabIndex={0}
                          title={`点击复制 ${t.id}`}
                        >
                          {t.id}
                        </span>
                      ) : null}
                      {t.deleted ? (
                        <span class="task-deleted-pill" title={t.deletedReason}>
                          不再需要做{t.deletedReason ? ` · ${t.deletedReason}` : ''}
                        </span>
                      ) : null}
                    </span>
                    <span class="task-row-sub">
                      {[
                        t.project,
                        next
                          ? `下一项 ${next.text}`
                          : t.progress.total
                            ? `${t.progress.done}/${t.progress.total} 项`
                            : '未拆分子任务',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <span class="task-row-side">
                    {t.progress.total ? (
                      <span
                        class="task-meter"
                        role="progressbar"
                        aria-valuenow={percent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label="完成度"
                      >
                        <Meter done={t.progress.done} total={t.progress.total} />
                        <span class="task-meter-label">
                          <b>{percent}%</b>
                          <small>
                            {t.progress.done}/{t.progress.total}
                          </small>
                        </span>
                      </span>
                    ) : null}
                    {t.due ? (
                      <span
                        class={`due-badge${t.due < today ? ' overdue' : t.due === today ? ' today' : ''}`}
                      >
                        <b>{`${Number(t.due.slice(5, 7))}/${Number(t.due.slice(8, 10))}`}</b>
                        {dueText(t.due) ? <span>{dueText(t.due)}</span> : null}
                      </span>
                    ) : (
                      <span class="due-badge muted">无截止日</span>
                    )}
                  </span>
                </a>
              );
            })}
          </div>
          ) : null}
        </section>
        );
      })}
    </div>
  );
}

export function IssuesPage() {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const issues = index.value?.issues ?? [];
  const open = issues.filter((i) => i.status === '进行中').length;
  usePageHead(
    () => (
      <>
        <h1>问题</h1>
        <p class="sub">
          {issues.length ? `${open} 个进行中 · 共 ${issues.length} 个` : '还没有单独记录的问题'}
        </p>
      </>
    ),
    [open, issues.length],
  );
  if (!issues.length)
    return <Empty>还没有单独记录的问题。排查超过一次、有根因分析的，会记成问题文档</Empty>;
  const groups = ['进行中', '已解决', '搁置'].map(
    (s) =>
      [
        s,
        issues.filter((i) => i.status === s).sort((a, b) => b.date.localeCompare(a.date)),
      ] as const,
  );
  return (
    <div>
      {groups
        .filter(([, list]) => list.length)
        .map(([status, list]) => (
          <Group title={status} count={list.length} key={status}>
            {list.map((i) => (
              <a class="doc-row" href={docHref(i.path)} key={i.path}>
                {statusPill(i.status)}
                <span class="doc-main">{i.title}</span>
                <span class="doc-meta">{i.date}</span>
              </a>
            ))}
          </Group>
        ))}
    </div>
  );
}

export function ProblemsPage() {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const list = problems.value;
  const errors = list.filter((p) => p.level === 'error').length;
  usePageHead(
    () => (
      <>
        <h1>内容检查</h1>
        <p class="sub">
          {list.length ? `${errors} 个错误 · ${list.length - errors} 个提醒` : '没有发现问题'}
        </p>
      </>
    ),
    [list.length, errors],
  );
  if (!list.length) return <Empty>没有发现问题，内容格式都符合规范</Empty>;
  const groups = new Map<string, typeof list>();
  for (const problem of list) {
    groups.set(problem.file, [...(groups.get(problem.file) ?? []), problem]);
  }
  return (
    <div>
      {[...groups.entries()].map(([file, items]) => (
        <section class="doc-group" key={file}>
          <div class="doc-group-head">
            <a class="text-link" href={docHref(file)}>
              {file}
            </a>
            <span>
              {items.filter((i) => i.level === 'error').length} 错误 ·{' '}
              {items.filter((i) => i.level === 'warn').length} 提醒
            </span>
          </div>
          <div class="doc-list">
            {items.map((problem, i) => (
              <div class="doc-row problem-row" key={`${problem.rule}-${problem.line}-${i}`}>
                <span class={`status-pill ${problem.level === 'error' ? 's-open' : 's-new'}`}>
                  {problem.level === 'error' ? '错误' : '提醒'}
                </span>
                <span class="doc-main">{problem.message}</span>
                <span class="doc-meta">
                  {problem.rule} · 第 {problem.line} 行
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
