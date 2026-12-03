import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { canFilter, usePageHead } from '../layout.tsx';
import { docHref, roadmapHref, taskHref } from '../router.ts';
import { index, problems } from '../store.ts';
import {
  Empty,
  inlineHtml,
  Meter,
  pct,
  shortDate,
  stripTags,
  TaskAxis,
  todayKey,
} from '../utils.tsx';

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
        <h1>工作任务</h1>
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
            {list.map((t) => (
              <a class="task-row" href={taskHref(t.path)} key={t.path}>
                <span class="task-line">
                  {statusPill(t.status)}
                  {t.id ? (
                    <span class="copy-chip task-id" data-copy={t.id} title="点击复制编号">
                      {t.id}
                    </span>
                  ) : null}
                  <span class="task-title">{t.title}</span>
                  {t.project ? <span class="task-project">{t.project}</span> : null}
                  {t.due ? (
                    <span class={`due-badge${t.due < todayKey() ? ' overdue' : ''}`}>
                      {`${Number(t.due.slice(5, 7))}/${Number(t.due.slice(8, 10))}`}
                      {dueText(t.due) ? ` · ${dueText(t.due)}` : ''}
                    </span>
                  ) : null}
                  <span class="meter-num">
                    子任务{' '}
                    {t.progress.total
                      ? `${t.progress.done}/${t.progress.total} · ${pct(t.progress.done, t.progress.total)}%`
                      : '未拆分'}
                  </span>
                </span>
                <Meter done={t.progress.done} total={t.progress.total} />
                <TaskAxis task={t} today={todayKey()} />
                {t.subtasks.length ? (
                  <span class="task-subs">
                    {t.subtasks.slice(0, 6).map((sub, i) => (
                      <span
                        key={`${t.path}-${i}`}
                        class={`ts${sub.complete ? ' done' : ''}`}
                        title={`${sub.text} ${sub.done}/${sub.total}`}
                      >
                        {stripTags(sub.text)}
                        {sub.total > 1 ? (
                          <b>
                            {sub.done}/{sub.total}
                          </b>
                        ) : null}
                      </span>
                    ))}
                    {t.subtasks.length > 6 ? (
                      <span class="ts more">+{t.subtasks.length - 6}</span>
                    ) : null}
                  </span>
                ) : null}
                {t.events.length ? (
                  <span class="task-last">
                    <b>{shortDate(t.events[0].date)}</b>{' '}
                    <span
                      dangerouslySetInnerHTML={{ __html: inlineHtml(stripTags(t.events[0].text)) }}
                    />
                  </span>
                ) : null}
              </a>
            ))}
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

export function LearningPage() {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const idx = index.value;
  const roadmaps = idx?.learning.roadmaps ?? [];
  const weekly = idx?.learning.weekly ?? [];
  const notes = idx?.learning.notes ?? [];
  const plan = idx?.learning.plan;
  usePageHead(
    () => (
      <>
        <h1>学习</h1>
        <p class="sub">
          {roadmaps.length || notes.length
            ? `${roadmaps.length} 条路线 · ${notes.length} 篇笔记`
            : '还没有学习记录'}
        </p>
      </>
    ),
    [roadmaps.length, notes.length],
  );
  const topics = new Map<string, typeof notes>();
  for (const note of notes) {
    const topic = note.path.split('/').pop()?.split('-')[0] ?? '其他';
    topics.set(topic, [...(topics.get(topic) ?? []), note]);
  }
  return (
    <div>
      {plan ? (
        <Group title="主线" count={1}>
          <a class="doc-row" href={docHref(plan.path)}>
            <span class="doc-main">{plan.title}</span>
            {plan.updated ? <span class="doc-meta">{shortDate(plan.updated)}</span> : null}
          </a>
        </Group>
      ) : null}
      {weekly.length ? (
        <Group title="周计划" count={weekly.length}>
          {[...weekly]
            .sort((a, b) => b.path.localeCompare(a.path))
            .map((w) => (
              <a class="doc-row" href={docHref(w.path)} key={w.path}>
                <span class="doc-main">{w.title}</span>
                {w.status ? statusPill(w.status) : null}
                {w.progress?.total ? (
                  <span class="doc-meter">
                    <Meter done={w.progress.done} total={w.progress.total} />
                    <span class="doc-meta">
                      {w.progress.done}/{w.progress.total}
                    </span>
                  </span>
                ) : null}
              </a>
            ))}
        </Group>
      ) : null}
      {roadmaps.length ? (
        <Group title="学习路线" count={roadmaps.length}>
          {roadmaps.map((r) => (
            <a class="doc-row" href={roadmapHref(r.path)} key={r.path}>
              <span class="doc-main">{r.title}</span>
              <span class="doc-meter wide">
                <span
                  class="meter segs"
                  role="img"
                  aria-label={`${r.progress?.stepsDone ?? 0}/${r.progress?.stepsTotal ?? 0} 步`}
                >
                  {r.progress?.steps?.map((step, i) => (
                    <i key={`${r.path}-${i}`} class={`seg ${step.state}`}>
                      <b
                        style={{
                          width: `${step.state === 'done' ? 100 : step.total ? Math.round((step.done / step.total) * 100) : 0}%`,
                        }}
                      />
                    </i>
                  ))}
                </span>
                <span class="doc-meta">
                  {r.progress?.stepsDone ?? 0}/{r.progress?.stepsTotal ?? 0} 步
                </span>
              </span>
            </a>
          ))}
        </Group>
      ) : null}
      {notes.length ? (
        <Group title="笔记" count={`${notes.length} 篇`}>
          {[...topics.entries()].map(([topic, list]) => (
            <div class="note-topic" key={topic}>
              <div class="note-topic-head">
                {topic}
                <span>{list.length} 篇</span>
              </div>
              {list.map((n) => (
                <a class="doc-row" href={docHref(n.path)} key={n.path}>
                  <span class="doc-main">{n.title}</span>
                  <span class="doc-meta">{n.updated ? n.updated.slice(0, 10) : ''}</span>
                </a>
              ))}
            </div>
          ))}
        </Group>
      ) : null}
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
            <a href={docHref(file)}>{file}</a>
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

export function ReportsPage() {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const reports = index.value?.reports ?? [];
  usePageHead(
    () => (
      <>
        <h1>总结</h1>
        <p class="sub">
          {reports.length ? `${reports.length} 份 · 和日志同属「记录」` : '还没有总结'}
        </p>
      </>
    ),
    [reports.length],
  );
  if (!reports.length) return <Empty>还没有总结。跟 Claude 说「整理一下这周的」就会生成</Empty>;
  const groups = [
    ['weekly', '周总结'],
    ['monthly', '月总结'],
    ['other', '其他总结'],
  ] as const;
  return (
    <div>
      {groups
        .map(([kind, label]) => [label, reports.filter((r) => r.level === kind)] as const)
        .filter(([, list]) => list.length)
        .map(([label, list]) => (
          <Group title={label} count={`${list.length} 份`} key={label}>
            {list.map((r) => (
              <a class="doc-row" href={docHref(r.path)} key={r.path}>
                <span class="doc-main">{r.title}</span>
                <span class="doc-meta">{r.period}</span>
              </a>
            ))}
          </Group>
        ))}
    </div>
  );
}
