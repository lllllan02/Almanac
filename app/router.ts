import { signal } from '@preact/signals';
import { dayOfDocPath, encodeDocPath } from '../core/paths.ts';

export type Route =
  | { name: 'overview' }
  | { name: 'days' }
  | { name: 'day'; date: string }
  | { name: 'tasks' }
  | { name: 'task'; path: string }
  | { name: 'issues' }
  | { name: 'learning'; tab?: string; item?: string }
  | { name: 'documents'; kind?: string }
  | { name: 'review' }
  | { name: 'problems' }
  | { name: 'doc'; path: string }
  | { name: 'missing'; hash: string };

export { dayOfDocPath };

function withMd(path: string): string {
  return path.endsWith('.md') ? path : `${path}.md`;
}

function docRoute(path: string): Route {
  const clean = path.replace(/^\.?\//, '').replace(/\/+$/, '');
  const date = dayOfDocPath(clean);
  if (date) return { name: 'day', date };
  return { name: 'doc', path: clean };
}

function roadmapPath(topic: string): string {
  const name = topic
    .replace(/^\.?\//, '')
    .replace(/^learning\/roadmaps\//, '')
    .replace(/\.md$/, '');
  return `learning/roadmaps/${name}.md`;
}

/** 旧学习页地址里的 item 可能是完整路径，也可能只有文件名 */
function legacyLearningPath(tab: string, item: string): string {
  const p = item.replace(/^\.?\//, '');
  if (p.startsWith('learning/')) return withMd(p);
  if (tab === 'daily') {
    if (/^practice-\d{4}-\d{2}-\d{2}\.md$/.test(p)) return `learning/notes/${p}`;
    if (/^\d{4}-\d{2}-\d{2}\.md$/.test(p)) return `learning/daily/${p}`;
  }
  if (tab === 'weekly') return withMd(`learning/weekly/${p}`);
  return withMd(p);
}

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [encodedPath, qs] = raw.split('?');
  // 旧 docHref 会把路径里的 / 编成 %2F，decodeURI 不处理它，得用 decodeURIComponent
  let path = encodedPath;
  try {
    path = decodeURIComponent(encodedPath);
  } catch {
    /* 非法的转义就按原文用 */
  }
  const parts = path.split('/').filter(Boolean);
  const query = new URLSearchParams(qs ?? '');
  void query;
  if (!parts.length) return { name: 'overview' };
  const [head, ...rest] = parts;
  if (head === 'work') return { name: 'tasks' };
  if (head === 'review') return { name: 'review' };
  if (head === 'documents') return { name: 'documents' };
  if (head === 'knowledge') {
    if (!rest.length) return { name: 'documents' };
    return docRoute(withMd(rest.join('/')));
  }
  if (head === 'days' || head === 'timeline') return { name: 'days' };
  if (head === 'tasks') {
    if (rest.length) return { name: 'task', path: `tasks/${rest.join('/')}` };
    return { name: 'tasks' };
  }
  if (head === 'issues') return { name: 'issues' };
  if (head === 'learning') {
    const tab = rest[0] ?? '';
    if (tab === 'roadmap') {
      if (rest[1]) return docRoute(roadmapPath(rest.slice(1).join('/')));
      return { name: 'documents', kind: 'roadmap' };
    }
    if (tab === 'roadmaps' && rest[1]) return docRoute(roadmapPath(rest.slice(1).join('/')));
    if (tab === 'daily' || tab === 'weekly') {
      const item = rest.slice(1).join('/');
      if (item) return docRoute(legacyLearningPath(tab, item));
      // 旧主页快捷入口只带类型：仍打开该类型最新一篇
      return { name: 'learning', tab };
    }
    return { name: 'documents' };
  }
  if (head === 'problems') return { name: 'problems' };
  if (head === 'reports') {
    if (rest.length) return docRoute(`reports/${rest.join('/')}`);
    return { name: 'days' };
  }
  if (head === 'day' && rest[0]) return { name: 'day', date: rest[0] };
  if (head === 'roadmap' && rest[0]) return docRoute(roadmapPath(rest.join('/')));
  if (head === 'doc' && rest.length) return docRoute(rest.join('/'));
  if (head === 'file' && rest.length) return docRoute(rest.join('/'));
  return { name: 'missing', hash: raw };
}

export const route = signal<Route>(parseRoute(location.hash));

export function navigate(hash: string): void {
  if (location.hash === hash) {
    route.value = parseRoute(hash);
    return;
  }
  location.hash = hash;
}

export function docHref(path: string): string {
  const clean = path.replace(/^\.?\//, '');
  const date = dayOfDocPath(clean);
  if (date) return dayHref(date);
  return `#/doc/${encodeDocPath(clean)}`;
}

export function taskHref(path: string): string {
  const rel = path.replace(/^tasks\//, '').replace(/\.md$/, '');
  return `#/tasks/${encodeURIComponent(rel)}`;
}

export function dayHref(date: string): string {
  return `#/day/${date}`;
}
