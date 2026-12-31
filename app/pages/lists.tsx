import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { canFilter, usePageHead } from '../layout.tsx';
import { docHref, taskHref } from '../router.ts';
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
  const tasks = index.value?.tasks ?? [];
  const statuses = index.value?.config.status.task ?? ['未开始', '进行中', '已完成', '搁置'];
  const groups = statuses
    .map((status) => [status, tasks.filter((t) => t.status === status)] as const)
    .filter(([, list]) => list.length);
  const other = tasks.filter((t) => !statuses.includes(t.status));
  if (other.length) groups.push(['其他', other] as unknown as (typeof groups)[number]);
  const active = tasks.filter((t) => t.status === '进行中').length;
  usePageHead(
    () => (
      <>
        <h1>任务</h1>
        <p class="sub">
          {tasks.length ? `${active} 个进行中 · 共 ${tasks.length} 个` : '还没有任务'}
        </p>
      </>
    ),
    [active, tasks.length],
  );
  if (!tasks.length)
    return <Empty>还没有任务。跟 Claude 说「新建一个任务：xxx，拆成 a、b、c」就行</Empty>;
  return (
    <div>
      {groups.map(([status, list]) => (
        <section class="task-group" key={status}>
          <div class="task-group-head">
            {status}
            <span>{list.length}</span>
          </div>
          <div class="task-cards">
            {list.map((t) => {
              const today = todayKey();
              const next = t.deadlines
                .filter((d) => d.date >= today)
                .sort((a, b) => a.date.localeCompare(b.date))[0];
              const percent = t.progress.total ? pct(t.progress.done, t.progress.total) : 0;
              return (
                <a class="task-row" href={taskHref(t.path)} key={t.path}>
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
        </section>
      ))}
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
