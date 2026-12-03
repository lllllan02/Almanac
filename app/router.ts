import { signal } from '@preact/signals';

export type Route =
  | { name: 'overview' }
  | { name: 'timeline' }
  | { name: 'days' }
  | { name: 'day'; date: string }
  | { name: 'tasks' }
  | { name: 'task'; path: string }
  | { name: 'issues' }
  | { name: 'learning' }
  | { name: 'reports' }
  | { name: 'problems' }
  | { name: 'roadmap'; topic: string }
  | { name: 'doc'; path: string }
  | { name: 'missing'; hash: string };

export function parseRoute(hash: string): Route {
  const raw = decodeURI(hash.replace(/^#/, '') || '/');
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  const query = new URLSearchParams(qs ?? '');
  void query;
  if (!parts.length) return { name: 'overview' };
  const [head, ...rest] = parts;
  if (head === 'timeline') return { name: 'timeline' };
  if (head === 'days') return { name: 'days' };
  if (head === 'tasks') {
    if (rest.length) return { name: 'task', path: `tasks/${rest.join('/')}` };
    return { name: 'tasks' };
  }
  if (head === 'issues') return { name: 'issues' };
  if (head === 'learning') {
    if (rest[0] === 'roadmaps' && rest[1]) return { name: 'roadmap', topic: rest[1] };
    return { name: 'learning' };
  }
  if (head === 'problems') return { name: 'problems' };
  if (head === 'reports') {
    if (rest.length) return { name: 'doc', path: `reports/${rest.join('/')}` };
    return { name: 'reports' };
  }
  if (head === 'day' && rest[0]) return { name: 'day', date: rest[0] };
  if (head === 'roadmap' && rest[0]) return { name: 'roadmap', topic: rest[0] };
  if (head === 'doc' && rest.length) return { name: 'doc', path: rest.join('/') };
  if (head === 'file' && rest.length) return { name: 'doc', path: rest.join('/') };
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
