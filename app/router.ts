import { signal } from '@preact/signals';

export type Route =
  | { name: 'overview' }
  | { name: 'days' }
  | { name: 'day'; date: string }
  | { name: 'tasks' }
  | { name: 'task'; path: string }
  | { name: 'issues' }
  | { name: 'learning'; tab?: string; item?: string }
  | { name: 'knowledge'; path?: string }
  | { name: 'documents' }
  | { name: 'review' }
  | { name: 'problems' }
  | { name: 'roadmap'; topic: string }
  | { name: 'doc'; path: string }
  | { name: 'missing'; hash: string };

const DAY_PATH_RE = /^daily\/\d{4}\/(\d{4}-\d{2}-\d{2})\.md$/;

/** 文档路径如果指向某一天的流水，取出日期；其他路径返回 null */
export function dayOfDocPath(path: string): string | null {
  return path.replace(/^\.?\//, '').match(DAY_PATH_RE)?.[1] ?? null;
}

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [encodedPath, qs] = raw.split('?');
  // docHref 会把路径里的 / 编成 %2F，decodeURI 不处理它，得用 decodeURIComponent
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
    return rest.length ? { name: 'knowledge', path: rest.join('/') } : { name: 'documents' };
  }
  if (head === 'days' || head === 'timeline') return { name: 'days' };
  if (head === 'tasks') {
    if (rest.length) return { name: 'task', path: `tasks/${rest.join('/')}` };
    return { name: 'tasks' };
  }
  if (head === 'issues') return { name: 'issues' };
  if (head === 'learning') {
    if (rest[0] === 'roadmaps' && rest[1]) return { name: 'roadmap', topic: rest[1] };
    if (['daily', 'weekly', 'roadmap'].includes(rest[0] ?? '')) {
      return { name: 'learning', tab: rest[0], item: rest[1] };
    }
    return { name: 'documents' };
  }
  if (head === 'problems') return { name: 'problems' };
  if (head === 'reports') {
    if (rest.length) return { name: 'doc', path: `reports/${rest.join('/')}` };
    return { name: 'days' };
  }
  if (head === 'day' && rest[0]) return { name: 'day', date: rest[0] };
  if (head === 'roadmap' && rest[0]) return { name: 'roadmap', topic: rest[0] };
  if (head === 'doc' && rest.length) {
    const requested = rest.join('/');
    const date = dayOfDocPath(requested);
    if (date) return { name: 'day', date };
    return { name: 'doc', path: requested };
  }
  if (head === 'file' && rest.length) {
    const requested = rest.join('/');
    const date = dayOfDocPath(requested);
    if (date) return { name: 'day', date };
    return { name: 'doc', path: requested };
  }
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
  const date = dayOfDocPath(path);
  if (date) return dayHref(date);
  return `#/doc/${encodeURIComponent(path)}`;
}

export function taskHref(path: string): string {
  const rel = path.replace(/^tasks\//, '').replace(/\.md$/, '');
  return `#/tasks/${encodeURIComponent(rel)}`;
}

export function roadmapHref(path: string): string {
  return `#/roadmap/${encodeURIComponent(path.replace(/^learning\/roadmaps\//, '').replace(/\.md$/, ''))}`;
}

export function dayHref(date: string): string {
  return `#/day/${date}`;
}

export function learningHref(tab?: string, item?: string): string {
  if (!tab) return '#/documents';
  const base = `#/learning/${encodeURIComponent(tab)}`;
  return item ? `${base}/${encodeURIComponent(item)}` : base;
}

export function knowledgeHref(path?: string): string {
  return path ? `#/knowledge/${encodeURIComponent(path)}` : '#/knowledge';
}
