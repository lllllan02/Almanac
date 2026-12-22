import { useEffect } from 'preact/hooks';
import { installCopyHandler, Layout } from './layout.tsx';
import { DaysPage } from './pages/days.tsx';
import { DayPage, DocPage, RoadmapPage, TaskPage } from './pages/detail.tsx';
import { KnowledgePage } from './pages/knowledge.tsx';
import { IssuesPage, ProblemsPage, TaskListPage } from './pages/lists.tsx';
import { OverviewPage } from './pages/overview.tsx';
import { ReviewPage } from './pages/review.tsx';
import { StudyPage } from './pages/study.tsx';
import { WorkPage } from './pages/work.tsx';
import { parseRoute, route } from './router.ts';
import { error, index, loadAll, loading, subscribe } from './store.ts';

function view() {
  const r = route.value;
  switch (r.name) {
    case 'overview':
      return <OverviewPage />;
    case 'work':
      return <WorkPage project={r.project} />;
    case 'review':
      return <ReviewPage />;
    case 'days':
      return <DaysPage />;
    case 'day':
      return <DayPage date={r.date} />;
    case 'tasks':
      return <TaskListPage />;
    case 'task':
      return <TaskPage path={r.path} />;
    case 'issues':
      return <IssuesPage />;
    case 'learning':
      return <StudyPage tab={r.tab} />;
    case 'knowledge':
      return <KnowledgePage path={r.path} />;
    case 'problems':
      return <ProblemsPage />;
    case 'roadmap':
      return <RoadmapPage topic={r.topic} />;
    case 'doc':
      return <DocPage path={r.path} />;
    default:
      return <div class="empty">没有这个页面：{r.hash}</div>;
  }
}

export function App() {
  useEffect(() => {
    installCopyHandler();
    void loadAll();
    subscribe();
  }, []);

  useEffect(() => {
    const onHash = () => {
      route.value = parseRoute(location.hash);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [route.value]);

  if (loading.value && !index.value) {
    return (
      <div class="boot">
        <div class="boot-mark" aria-hidden="true" />
        <span>正在读取日志…</span>
      </div>
    );
  }
  if (error.value && !index.value) {
    return (
      <div class="boot error">
        <span>读取失败：{error.value}</span>
        <button type="button" onClick={() => void loadAll()}>
          重试
        </button>
      </div>
    );
  }
  return <Layout>{view()}</Layout>;
}
