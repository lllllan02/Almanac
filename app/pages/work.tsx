import { useEffect } from 'preact/hooks';
import { canFilter, usePageHead } from '../layout.tsx';
import { docHref, knowledgeHref, taskHref, workHref } from '../router.ts';
import { index } from '../store.ts';

function statusText(status: string): string {
  return status || '进行中';
}

export function WorkPage({ project }: { project?: string }) {
  useEffect(() => {
    canFilter.value = false;
  }, []);
  const idx = index.value;
  const tasks = idx?.tasks ?? [];
  const issues = idx?.issues ?? [];
  const notes = idx?.learning.notes ?? [];
  const configured = idx?.config.projects ?? [];
  const used = new Set<string>([
    ...tasks.map((t) => t.project),
    ...issues.map((i) => i.project),
    ...notes.flatMap((n) => n.projects),
  ]);
  const projects = configured.filter((name) => used.has(name));
  for (const name of used) if (name && !projects.includes(name)) projects.push(name);
  const current = project && projects.includes(project) ? project : (projects[0] ?? '');
  const projectTasks = tasks.filter((t) => t.project === current);
  const projectIssues = [...issues.filter((i) => i.project === current)].sort(
    (a, b) =>
      Number(b.status === '进行中') - Number(a.status === '进行中') || b.date.localeCompare(a.date),
  );
  const projectNotes = notes
    .filter((n) => !n.daily && n.projects.includes(current))
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));

  usePageHead(() => <h1>项目动态</h1>, []);

  if (!idx) return <div class="empty">加载中…</div>;
  return (
    <div class="ws-work">
      <div class="ws-filters">
        {projects.map((name) => (
          <a
            key={name}
            href={workHref(name)}
            aria-current={name === current}
            class={name === current ? 'on' : undefined}
          >
            {name}
          </a>
        ))}
        {!projects.length ? <span class="ws-meta">还没有带项目归属的任务、问题或笔记</span> : null}
      </div>
      <div class="ws-cols">
        <div class="ws-box">
          <h2>工作与问题</h2>
          {projectTasks.map((task, i) => (
            <details class="ws-fold" key={task.path} open={i === 0}>
              <summary>
                <span>{task.title}</span>
                <small>
                  {statusText(task.status)}
                  {task.due ? ` · ${task.due.slice(5).replace('-', ' 月 ')} 日到期` : ''}
                </small>
              </summary>
              <div class="ws-fold-body">
                <p>
                  子任务 {task.progress.done}/{task.progress.total}
                  {task.next[0] ? `，下一项：${task.next[0].text}` : ''}
                </p>
                <a class="ws-action" href={taskHref(task.path)}>
                  打开任务 ↗
                </a>
              </div>
            </details>
          ))}
          {projectIssues.map((issue, i) => (
            <details class="ws-fold" key={issue.path} open={i === 0 && !projectTasks.length}>
              <summary>
                <span>{issue.title}</span>
                <small>
                  {statusText(issue.status)} · {issue.date.slice(5)}
                </small>
              </summary>
              <div class="ws-fold-body">
                {issue.excerpt ? <p>{issue.excerpt}</p> : null}
                <a class="ws-action" href={docHref(issue.path)}>
                  查看问题记录 ↗
                </a>
              </div>
            </details>
          ))}
          {!projectTasks.length && !projectIssues.length ? (
            <p class="ws-empty">这个项目还没有进行中的任务或问题</p>
          ) : null}
        </div>
        <div class="ws-box">
          <h2>相关知识</h2>
          {projectNotes.length ? (
            projectNotes.map((note) => (
              <a class="ws-row" href={knowledgeHref(note.path)} key={note.path}>
                {note.title}
                <small>
                  {note.category} · {note.areas.join(' / ')}
                </small>
              </a>
            ))
          ) : (
            <p class="ws-empty">还没有关联到这个项目的笔记</p>
          )}
        </div>
      </div>
    </div>
  );
}
