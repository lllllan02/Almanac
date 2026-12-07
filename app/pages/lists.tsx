import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { canFilter, usePageHead } from '../layout.tsx';
import { docHref, roadmapHref, taskHref } from '../router.ts';
import { index, problems } from '../store.ts';
import { Empty, inlineHtml, Meter, pct, shortDate, stripTags, todayKey } from '../utils.tsx';

function dueText(due: string): string {
  if (!due) return '';
  const today = todayKey();
  const a = new Date(`${today}T00:00:00`).getTime();
  const b = new Date(`${due.slice(0, 10)}T00:00:00`).getTime();
  if (Number.isNaN(b)) return '';
  const d = Math.round((b - a) / 86400000);
  return d > 0 ? `还剩 ${d} 天` : d === 0 ? '今天截止' : `已过 ${-d} 天`;
}

/** 流水开头常是任务自己的链接，卡片里不用再显示一遍 */
function stripLeadingTaskLink(text: string, id: string): string {
  if (!id) return text;
  const prefix = `[${id}](`;
  if (text.startsWith(prefix)) {
    const end = text.indexOf(')', prefix.length);
    if (end !== -1) return text.slice(end + 1).trim();
  }
  return text.startsWith(`${id} `) ? text.slice(id.length + 1).trim() : text;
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
            {list.map((t) => {
              const today = todayKey();
              const next = t.deadlines
                .filter((d) => d.date >= today)
                .sort((a, b) => a.date.localeCompare(b.date))[0];
              const percent = t.progress.total ? pct(t.progress.done, t.progress.total) : 0;
              const event = t.events[0];
              const eventText = event ? stripLeadingTaskLink(stripTags(event.text), t.id) : '';
              return (
                <a class="task-row" href={taskHref(t.path)} key={t.path}>
                  <div class="task-head">
                    <div class="task-head-main">
                      {statusPill(t.status)}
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
                      <span class="task-title">{t.title}</span>
                    </div>
                    <div class="task-head-meta">
                      {t.project ? <span class="task-project">{t.project}</span> : null}
                      {t.due ? (
                        <span class={`due-badge${t.due < today ? ' overdue' : ''}`}>
                          {`${Number(t.due.slice(5, 7))}/${Number(t.due.slice(8, 10))}`}
                          {dueText(t.due) ? ` · ${dueText(t.due)}` : ''}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div class="task-progress-line">
                    <span class="task-progress-num">
                      子任务{' '}
                      {t.progress.total ? (
                        <>
                          <b>{t.progress.done}</b>/{t.progress.total}
                        </>
                      ) : (
                        '未拆分'
                      )}
                    </span>
                    <Meter done={t.progress.done} total={t.progress.total} />
                    <span class="task-progress-pct">{t.progress.total ? `${percent}%` : '—'}</span>
                  </div>

                  {t.subtasks.length ? (
                    <div class="task-subs">
                      {t.subtasks.slice(0, 5).map((sub, i) => (
                        <div
                          key={`${t.path}-${i}`}
                          class={`sub-item${sub.complete ? ' done' : ''}`}
                        >
                          <span class="sub-mark" aria-hidden="true" />
                          <span class="sub-text" title={stripTags(sub.text)}>
                            {stripTags(sub.text)}
                          </span>
                          {sub.total > 0 ? (
                            <span class="sub-count">
                              {sub.done}/{sub.total}
                            </span>
                          ) : null}
                        </div>
                      ))}
                      {t.subtasks.length > 5 ? (
                        <div class="sub-more">还有 {t.subtasks.length - 5} 项</div>
                      ) : null}
                    </div>
                  ) : null}

                  {next || t.events.length ? (
                    <div class="task-foot">
                      {next ? (
                        <span class="task-foot-item">
                          <span class="task-foot-k">下一节点</span>
                          <b>{shortDate(next.date)}</b>
                          <span class="task-foot-text" title={next.text}>
                            {next.text}
                          </span>
                        </span>
                      ) : null}
                      {event ? (
                        <span class="task-foot-item">
                          <span class="task-foot-k">最近</span>
                          <b>{shortDate(event.date)}</b>
                          <span
                            class="task-foot-text"
                            title={eventText}
                            dangerouslySetInnerHTML={{ __html: inlineHtml(eventText) }}
                          />
                        </span>
                      ) : null}
                    </div>
                  ) : null}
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

const NOTE_TOPIC_LABEL: Record<string, string> = {
  cicd: 'CI/CD',
  cmdb: 'CMDB',
  git: 'Git',
  ssh: 'SSH',
  testing: '测试',
};

function noteTopic(path: string): string {
  return path.split('/').pop()?.split('-')[0] ?? '其他';
}

function topicLabel(topic: string): string {
  return NOTE_TOPIC_LABEL[topic] ?? (/^[\w]+$/.test(topic) ? topic.toUpperCase() : topic);
}

function LearnNav({
  label,
  count,
  active,
  sub = false,
  onClick,
}: {
  label: string;
  count: number | string;
  active: boolean;
  sub?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      class={`learn-nav${sub ? ' sub' : ''}${active ? ' on' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      <span>{label}</span>
      <b>{count}</b>
    </button>
  );
}

type LearningTab = 'all' | 'plan' | 'weekly' | 'roadmap' | 'notes' | `topic:${string}`;

export function LearningPage() {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const [tab, setTab] = useState<LearningTab>('all');
  const idx = index.value;
  const roadmaps = idx?.learning.roadmaps ?? [];
  const weekly = idx?.learning.weekly ?? [];
  const notes = idx?.learning.notes ?? [];
  const plan = idx?.learning.plan;

  const topics = new Map<string, typeof notes>();
  for (const note of notes) {
    const topic = noteTopic(note.path);
    topics.set(topic, [...(topics.get(topic) ?? []), note]);
  }
  const topicList = [...topics.entries()]
    .map(([key, list]) => ({ key, label: topicLabel(key), list }))
    .sort((a, b) => b.list.length - a.list.length || a.label.localeCompare(b.label, 'zh'));

  const total = (plan ? 1 : 0) + weekly.length + roadmaps.length + notes.length;
  const topicKey = tab.startsWith('topic:') ? tab.slice('topic:'.length) : '';
  const currentTopic = topicKey ? topics.get(topicKey) : undefined;

  usePageHead(
    () => (
      <>
        <h1>学习</h1>
        <p class="sub">
          {total
            ? `${weekly.length} 份周计划 · ${roadmaps.length} 条路线 · ${notes.length} 篇笔记`
            : '还没有学习记录'}
        </p>
      </>
    ),
    [total, weekly.length, roadmaps.length, notes.length],
  );

  if (!total) return <Empty>还没有学习记录</Empty>;

  const showPlan = tab === 'all' || tab === 'plan';
  const showWeekly = tab === 'all' || tab === 'weekly';
  const showRoadmaps = tab === 'all' || tab === 'roadmap';
  const showNotes = tab === 'all' || tab === 'notes' || Boolean(topicKey);

  return (
    <div class="learn-layout">
      <nav class="learn-side" aria-label="学习内容分类">
        <LearnNav label="全部" count={total} active={tab === 'all'} onClick={() => setTab('all')} />
        <div class="learn-nav-group">计划</div>
        <LearnNav
          label="主线"
          count={plan ? 1 : 0}
          active={tab === 'plan'}
          sub
          onClick={() => setTab('plan')}
        />
        <LearnNav
          label="周计划"
          count={weekly.length}
          active={tab === 'weekly'}
          sub
          onClick={() => setTab('weekly')}
        />
        <div class="learn-nav-group">路线</div>
        <LearnNav
          label="学习路线"
          count={roadmaps.length}
          active={tab === 'roadmap'}
          sub
          onClick={() => setTab('roadmap')}
        />
        {topicList.length ? <div class="learn-nav-group">笔记</div> : null}
        <LearnNav
          label="全部笔记"
          count={notes.length}
          active={tab === 'notes'}
          sub
          onClick={() => setTab('notes')}
        />
        {topicList.map((topic) => (
          <LearnNav
            key={topic.key}
            label={topic.label}
            count={topic.list.length}
            active={tab === `topic:${topic.key}`}
            sub
            onClick={() => setTab(`topic:${topic.key}`)}
          />
        ))}
      </nav>

      <div class="learn-main">
        {showPlan && plan ? (
          <Group title="主线" count={1}>
            <a class="doc-row" href={docHref(plan.path)}>
              <span class="doc-main">{plan.title}</span>
              {plan.updated ? <span class="doc-meta">{shortDate(plan.updated)}</span> : null}
            </a>
          </Group>
        ) : null}

        {showWeekly && weekly.length ? (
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

        {showRoadmaps && roadmaps.length ? (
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

        {showNotes && topicKey && currentTopic ? (
          <Group title={topicLabel(topicKey)} count={`${currentTopic.length} 篇`}>
            {currentTopic.map((n) => (
              <a class="doc-row" href={docHref(n.path)} key={n.path}>
                <span class="doc-main">{n.title}</span>
                <span class="doc-meta">{n.updated ? n.updated.slice(0, 10) : ''}</span>
              </a>
            ))}
          </Group>
        ) : null}

        {showNotes && !topicKey && notes.length ? (
          <Group title="笔记" count={`${notes.length} 篇`}>
            {topicList.map((topic) => (
              <div class="note-topic" key={topic.key}>
                <div class="note-topic-head">
                  {topic.label}
                  <span>{topic.list.length} 篇</span>
                </div>
                {topic.list.map((n) => (
                  <a class="doc-row" href={docHref(n.path)} key={n.path}>
                    <span class="doc-main">{n.title}</span>
                    <span class="doc-meta">{n.updated ? n.updated.slice(0, 10) : ''}</span>
                  </a>
                ))}
              </div>
            ))}
          </Group>
        ) : null}

        {!showPlan && !showWeekly && !showRoadmaps && !showNotes ? (
          <Empty>这一类还没有内容</Empty>
        ) : null}
      </div>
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
