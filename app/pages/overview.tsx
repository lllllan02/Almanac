import { useEffect } from 'preact/hooks';
import type { TaskSummary } from '../api.ts';
import { intensityRangeLabel, intensityScale } from '../intensity.ts';
import { canFilter, usePageHead } from '../layout.tsx';
import { dayHref, docHref, roadmapHref, taskHref } from '../router.ts';
import { days, index, problems } from '../store.ts';
import {
  domainLabel,
  fmtDate,
  inlineHtml,
  pct,
  shortDate,
  stripTags,
  TaskAxis,
  todayKey,
} from '../utils.tsx';

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了';
  if (hour < 12) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function weekdayName(): string {
  return '日一二三四五六'[new Date().getDay()];
}

function isActive(task: TaskSummary): boolean {
  return task.status === '进行中' || task.status === '未开始';
}

function dueText(due: string): string {
  if (!due) return '';
  const today = todayKey();
  const a = new Date(`${today}T00:00:00`).getTime();
  const b = new Date(`${due.slice(0, 10)}T00:00:00`).getTime();
  if (Number.isNaN(b)) return due;
  const d = Math.round((b - a) / 86400000);
  return d > 0 ? `还剩 ${d} 天` : d === 0 ? '今天截止' : `已过 ${-d} 天`;
}

export function OverviewPage() {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const idx = index.value;
  const today = todayKey();
  const list = days.value;
  const todayDay = list.find((d) => d.date === today);
  const entries = list.reduce((n, d) => n + d.flat.length, 0);
  const openTasks = (idx?.tasks ?? []).filter(isActive);
  const activeTasks = (idx?.tasks ?? []).filter((t) => t.status === '进行中');
  const openIssues = (idx?.issues ?? []).filter((i) => i.status !== '已解决');
  const openSubtasks = openTasks.reduce(
    (n, t) => n + Math.max(0, t.progress.total - t.progress.done),
    0,
  );
  usePageHead(
    () => (
      <>
        <h1>{greeting()}</h1>
        <p class="sub">
          {new Date().getMonth() + 1}月{new Date().getDate()}日 周{weekdayName()} ·{' '}
          {list.length
            ? todayDay
              ? `今天 ${todayDay.flat.length} 条`
              : '今天还没有记录'
            : '还没有记录，跟 Claude 说说今天做了什么'}
        </p>
      </>
    ),
    [todayDay?.flat.length, list.length],
  );

  const domains = Object.entries(idx?.domainCounts ?? {}).filter(([, n]) => n > 0);
  const domainTotal = domains.reduce((n, [, c]) => n + c, 0);
  const todoGroups = openTasks
    .map((task) => ({ task, items: task.next ?? [] }))
    .filter((group) => group.items.length);
  const todoTotal = todoGroups.reduce((n, group) => n + group.items.length, 0);
  const problemCount = problems.value.length;
  const untagged = list.reduce((n, d) => n + d.flat.filter((e) => e.domain === 'other').length, 0);
  const currentWeekly = [...(idx?.learning.weekly ?? [])].sort((a, b) =>
    b.path.localeCompare(a.path),
  )[0];
  const recentGroups: { day: (typeof list)[number]; items: (typeof list)[number]['flat'] }[] = [];
  for (const day of list) {
    if (recentGroups.reduce((n, g) => n + g.items.length, 0) >= 6) break;
    const items: typeof day.flat = [];
    for (let i = day.flat.length - 1; i >= 0; i--) {
      if (recentGroups.reduce((n, g) => n + g.items.length, 0) + items.length >= 6) break;
      items.unshift(day.flat[i]);
    }
    if (items.length) recentGroups.push({ day, items });
  }

  return (
    <div class="dash">
      <div class="stats">
        <a class="stat" href="#/days">
          <span class="stat-k">记录</span>
          <span class="stat-v">
            {list.length}
            <small>天</small> <span class="stat-sep">·</span> {entries}
            <small>条</small>
          </span>
          <span class="stat-sub">{list[0] ? `最近 ${shortDate(list[0].date)}` : ''}</span>
        </a>
        <a class="stat" href="#/tasks">
          <span class="stat-k">进行中任务</span>
          <span class="stat-v">{activeTasks.length}</span>
          <span class="stat-sub">
            共 {idx?.tasks.length ?? 0} 个 · 子任务{' '}
            {openTasks.reduce((n, t) => n + t.progress.done, 0)}/
            {openTasks.reduce((n, t) => n + t.progress.total, 0)}
          </span>
        </a>
        <a class="stat" href="#/tasks">
          <span class="stat-k">待做子任务</span>
          <span class="stat-v">{openSubtasks}</span>
          <span class="stat-sub">{openSubtasks ? '来自进行中的任务' : ''}</span>
        </a>
        <a class="stat" href="#/issues">
          <span class="stat-k">进行中问题</span>
          <span class="stat-v">{openIssues.length}</span>
          <span class="stat-sub">共 {idx?.issues.length ?? 0} 个</span>
        </a>
      </div>

      {untagged ? (
        <div class="dash-warn">
          {untagged} 条流水缺少归属标签，写总结时不会算进去：补上{' '}
          {Object.keys(idx?.config.domains ?? {})
            .map((key) => `#${key}`)
            .join(' / ') || '#work'}{' '}
          之一。
          <a class="text-link" href="#/days">
            去日志
          </a>
        </div>
      ) : null}

      {problemCount ? (
        <div class="dash-warn">
          内容检查发现 {problemCount} 个问题（
          {problems.value.filter((p) => p.level === 'error').length} 个错误）。
          <a class="text-link" href="#/problems">
            去看看
          </a>
        </div>
      ) : null}

      <div class="ov-grid">
        <div class="ov-main">
          <section class="card recent-board">
            <div class="card-head">
              <h2>最近记录</h2>
              <a class="text-link" href="#/days">
                全部日志
              </a>
            </div>
            {recentGroups.length ? (
              recentGroups.map(({ day, items }) => (
                <div class="recent-group" key={day.date}>
                  <div class="recent-day">
                    <a class="text-link" href={dayHref(day.date)}>
                      {shortDate(day.date)} {day.weekday}
                    </a>
                    <span>共 {day.flat.length} 条</span>
                  </div>
                  <ul class="recent">
                    {items.map((entry) => (
                      <li key={entry.line}>
                        <span class={`time${entry.time ? '' : ' empty'}`}>{entry.time}</span>
                        <span
                          class={`dom-dot dom-${entry.domain}`}
                          title={domainLabel(entry.domain)}
                        />
                        <span
                          class="recent-text"
                          dangerouslySetInnerHTML={{ __html: inlineHtml(entry.title) }}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            ) : (
              <div class="empty">还没有记录</div>
            )}
          </section>

          <section class="card heat-card">
            <div class="card-head">
              <h2>记录情况</h2>
              <span class="card-sub">近 26 周</span>
            </div>
            <div class="heat-wrap">
              <div>
                <Heatmap days={list} />
              </div>
              {domainTotal ? (
                <div class="heat-side">
                  <div class="learn-k">归属分布 · 共 {domainTotal} 条</div>
                  <div class="split">
                    {domains.map(([key, n]) => (
                      <i
                        key={key}
                        class={`seg dom-${key}`}
                        style={{ flex: n }}
                        title={`${domainLabel(key)} ${n} 条`}
                      />
                    ))}
                  </div>
                  <div class="split-legend">
                    {domains.map(([key, n]) => (
                      <span class="lg" key={key}>
                        <i class={`sw dom-${key}`} />
                        {domainLabel(key)}
                        <b>{n}</b>
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        </div>

        <aside class="ov-side">
          <section class="card tasks-board">
            <div class="card-head">
              <h2>
                当前任务
                <span class="card-sub">
                  {(idx?.tasks ?? []).some((t) => t.status === '搁置')
                    ? `搁置 ${(idx?.tasks ?? []).filter((t) => t.status === '搁置').length}`
                    : ''}
                </span>
              </h2>
              <a class="text-link" href="#/tasks">
                全部
              </a>
            </div>
            {openTasks.length ? (
              <div class="tb-list">
                {openTasks.map((task) => (
                  <a class="tb-row" href={taskHref(task.path)} key={task.path}>
                    <span class="tb-head">
                      <span class={`status-pill ${task.status === '进行中' ? 's-open' : 's-new'}`}>
                        {task.status}
                      </span>
                      {task.id ? (
                        // biome-ignore lint/a11y/useSemanticElements: 编号在链接卡片里，不能再放 button
                        <span
                          class="copy-chip task-id"
                          data-copy={task.id}
                          role="button"
                          tabIndex={0}
                          title={`点击复制 ${task.id}`}
                        >
                          {task.id}
                          <span class="copy-ico" aria-hidden="true" />
                        </span>
                      ) : null}
                      <span class="tb-title">{task.title}</span>
                    </span>
                    <span class="tb-meta">
                      {task.project ? <span class="task-project">{task.project}</span> : null}
                      <span class="meter-num">
                        {task.progress.total
                          ? `${task.progress.done}/${task.progress.total} · ${pct(task.progress.done, task.progress.total)}%`
                          : '未拆分'}
                      </span>
                      {task.due ? (
                        <span class={`due-badge${task.due < today ? ' overdue' : ''}`}>
                          {dueText(task.due)}
                        </span>
                      ) : null}
                    </span>
                    <span class="meter">
                      <i
                        style={{
                          width: `${task.progress.total ? pct(task.progress.done, task.progress.total) : 0}%`,
                        }}
                      />
                    </span>
                    <TaskAxis task={task} today={today} />
                  </a>
                ))}
              </div>
            ) : (
              <div class="empty">
                {idx?.tasks.length
                  ? '没有进行中的任务'
                  : '还没有任务。跟 Claude 说「新建任务：xxx，拆成 a、b、c」就行'}
              </div>
            )}
          </section>

          <section class="card ov-todo">
            <div class="card-head">
              <h2>待做</h2>
              <span class="card-sub">{todoTotal ? `${todoTotal} 项` : ''}</span>
            </div>
            {todoGroups.length ? (
              todoGroups.map((group) => {
                const visible = group.items.slice(0, 3);
                const parents = new Set(
                  visible.map((item) => stripTags(item.parent)).filter(Boolean),
                );
                const commonParent = parents.size === 1 ? [...parents][0] : '';
                return (
                  <div class="todo-group" key={group.task.path}>
                    <a class="todo-group-head" href={taskHref(group.task.path)}>
                      {group.task.id ? (
                        // biome-ignore lint/a11y/useSemanticElements: 编号在链接卡片里，不能再放 button
                        <span
                          class="copy-chip task-id"
                          data-copy={group.task.id}
                          role="button"
                          tabIndex={0}
                          title={`点击复制 ${group.task.id}`}
                        >
                          {group.task.id}
                          <span class="copy-ico" aria-hidden="true" />
                        </span>
                      ) : null}
                      <span class="todo-group-title">{group.task.title}</span>
                      <b>{group.items.length}</b>
                    </a>
                    {commonParent ? <div class="todo-parent-label">{commonParent}</div> : null}
                    <ul class="todo-list">
                      {visible.map((item, i) => (
                        <li key={`${group.task.path}-${i}`}>
                          <a href={taskHref(group.task.path)}>
                            <span class="todo-box" />
                            <span class="todo-text">
                              {!commonParent && item.parent ? (
                                <span class="todo-parent">{stripTags(item.parent)}</span>
                              ) : null}
                              {stripTags(item.text)}
                            </span>
                          </a>
                        </li>
                      ))}
                    </ul>
                    {group.items.length > 3 ? (
                      <div class="todo-more">
                        还有 {group.items.length - 3} 项，见
                        <a class="text-link" href={taskHref(group.task.path)}>
                          任务
                        </a>
                      </div>
                    ) : null}
                  </div>
                );
              })
            ) : (
              <div class="empty">任务里没有待做的子任务</div>
            )}
          </section>

          <section class="card ov-learn">
            <div class="card-head">
              <h2>学习</h2>
              <a class="text-link" href={docHref('learning/plan.md')}>
                计划
              </a>
            </div>
            {currentWeekly ? (
              <div class="learn-block">
                <div class="learn-k">
                  本周计划
                  {currentWeekly.status ? (
                    <span
                      class={`status-pill ${currentWeekly.status === '进行中' ? 's-open' : 's-done'}`}
                    >
                      {currentWeekly.status}
                    </span>
                  ) : null}
                </div>
                <a class="learn-row" href={docHref(currentWeekly.path)}>
                  <span class="learn-line">
                    <span class="learn-title">{currentWeekly.title}</span>
                    <span class="meter-num">
                      {currentWeekly.progress
                        ? `${currentWeekly.progress.done}/${currentWeekly.progress.total}`
                        : ''}
                    </span>
                  </span>
                  <span class="meter">
                    <i
                      style={{
                        width: `${currentWeekly.progress ? pct(currentWeekly.progress.done, currentWeekly.progress.total) : 0}%`,
                      }}
                    />
                  </span>
                </a>
              </div>
            ) : null}
            {idx?.learning.roadmaps.length ? (
              <div class="learn-block">
                <div class="learn-k">学习路线</div>
                {idx.learning.roadmaps.map((r) => (
                  <a class="learn-row" href={roadmapHref(r.path)} key={r.path}>
                    <span class="learn-line">
                      <span class="learn-title">{r.title}</span>
                      <span class="meter-num">
                        {r.progress
                          ? `${r.progress.stepsDone ?? 0}/${r.progress.stepsTotal ?? 0} 步`
                          : ''}
                      </span>
                    </span>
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
                  </a>
                ))}
              </div>
            ) : currentWeekly ? null : (
              <div class="empty">还没有学习计划</div>
            )}
            {idx?.learning.notes.length ? (
              <div class="learn-foot">
                笔记 {idx.learning.notes.length} 篇 · 最新{' '}
                <a class="text-link" href={docHref(idx.learning.notes[0].path)}>
                  {idx.learning.notes[0].title}
                </a>
              </div>
            ) : null}
          </section>

          <section class="card ov-issues">
            <div class="card-head">
              <h2>问题</h2>
              <span class="card-sub">
                {idx?.issues.length ? `${openIssues.length} 个进行中` : ''}
              </span>
            </div>
            {idx?.issues.length ? (
              [...idx.issues]
                .sort((a, b) => (a.status === '进行中' ? 0 : 1) - (b.status === '进行中' ? 0 : 1))
                .slice(0, 4)
                .map((issue) => (
                  <a class="issue-row" href={docHref(issue.path)} key={issue.path}>
                    <span class={`status-pill ${issue.status === '进行中' ? 's-open' : 's-done'}`}>
                      {issue.status || '进行中'}
                    </span>
                    <span class="issue-title">{issue.title}</span>
                    <span class="issue-date">{issue.date}</span>
                  </a>
                ))
            ) : (
              <div class="empty">还没有单独记录的问题</div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

function Heatmap({ days: list }: { days: typeof days.value }) {
  const counts = new Map(list.map((d) => [d.date, d.flat.length]));
  const cells: { date: string; count: number; future: boolean }[] = [];
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - 25 * 7);
  const today = todayKey();
  const months: { label: string; col: number }[] = [];
  let lastMonth = '';
  for (let week = 0; week < 26; week++) {
    for (let day = 0; day < 7; day++) {
      const d = new Date(start);
      d.setDate(start.getDate() + week * 7 + day);
      const p = (n: number) => String(n).padStart(2, '0');
      const key = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
      cells.push({ date: key, count: counts.get(key) ?? 0, future: key > today });
      if (day === 0) {
        const label = `${d.getMonth() + 1}月`;
        if (label !== lastMonth) {
          months.push({ label, col: week });
          lastMonth = label;
        }
      }
    }
  }
  // 等级按这 26 周实际出现的条数分布切档，不写死阈值
  const scale = intensityScale(cells.filter((c) => !c.future).map((c) => c.count));
  return (
    <div class="heatmap">
      <div class="hm-months">
        {months.map((month) => (
          <span
            key={`${month.label}-${month.col}`}
            style={{ gridColumn: `${month.col + 1} / span 4` }}
          >
            {month.label}
          </span>
        ))}
      </div>
      <div class="hm-body">
        <div class="hm-days">
          {['一', '', '三', '', '五', '', '日'].map((d, i) => (
            <span key={i}>{d}</span>
          ))}
        </div>
        <div class="hm-grid">
          {cells.map((cell) =>
            cell.future ? (
              <i key={cell.date} class="hm-cell future" />
            ) : cell.count ? (
              <a
                key={cell.date}
                class={`hm-cell lv-${scale.tone(cell.count)}${cell.date === today ? ' is-today' : ''}`}
                href={dayHref(cell.date)}
                title={`${cell.date} · ${cell.count} 条`}
              >
                <span class="sr-only">
                  {cell.date} · {cell.count} 条
                </span>
              </a>
            ) : (
              <i key={cell.date} class="hm-cell lv-0" title={cell.date} />
            ),
          )}
        </div>
      </div>
      <div class="hm-legend" title="颜色按近 26 周的条数分布自动分级">
        <span>少</span>
        <i class="hm-cell lv-0" title="没有记录" />
        {scale.steps.map((step) => (
          <i key={step.level} class={`hm-cell lv-${step.tone}`} title={intensityRangeLabel(step)} />
        ))}
        <span>多</span>
      </div>
    </div>
  );
}

export { fmtDate };
