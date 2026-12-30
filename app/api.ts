import type { Day, ParsedDoc, Problem, Task } from '../core/model.ts';

export interface DaySummary {
  date: string;
  weekday: string;
  path: string;
  count: number;
  domains: Record<string, number>;
  tags: Record<string, number>;
}

export interface TaskSummary {
  path: string;
  id: string;
  title: string;
  status: string;
  project: string;
  due: string;
  created: string;
  updated: string;
  progress: { done: number; total: number };
  start: string;
  deadlines: { date: string; text: string }[];
  subtasks: { text: string; complete: boolean; done: number; total: number }[];
  leaves: { text: string; complete: boolean; doneAt: string }[];
  next: { text: string; parent: string }[];
  events: { date: string; time: string; text: string; domain: string }[];
}

export interface Summary {
  rev: string;
  version: number;
  config: {
    domains: Record<string, { label: string; report?: boolean }>;
    types: Record<string, string>;
    status: Record<string, string[]>;
    projects: string[];
  };
  tagCounts: Record<string, number>;
  domainCounts: Record<string, number>;
  days: DaySummary[];
  tasks: TaskSummary[];
  issues: {
    path: string;
    title: string;
    status: string;
    date: string;
    task?: string;
    project: string;
    excerpt: string;
  }[];
  learning: {
    notes: {
      path: string;
      title: string;
      updated?: string;
      created: string;
      author: string;
      tags: string[];
      read: boolean;
      pinned: boolean;
      daily: boolean;
      category: string;
      areas: string[];
      projects: string[];
      excerpt: string;
      questionCount: number;
    }[];
  };
  reports: { path: string; title: string; period: string; level: string }[];
}

export interface DocPayload {
  exists: boolean;
  path: string;
  kind?: string;
  title?: string;
  meta?: Record<string, unknown>;
  data?: ParsedDoc | Task;
  html?: string;
  summaryHtml?: string[];
  sections?: { head: string; html: string }[];
  lead?: string;
  links?: { href: string; kind: string; path: string; repo?: string; exists?: boolean }[];
  backlinks?: { from: string; title: string; line: number }[];
  foreign?: boolean;
  error?: string;
}

export interface ScheduleEvent {
  id: string;
  date: string;
  start: string;
  end: string;
  title: string;
  location: string;
  organizer: string;
  attendees: string[];
  status: 'scheduled' | 'cancelled';
  hasMinutes: boolean;
  minutes?: string;
  updatedAt: string;
  uids: number[];
}

export interface TodoItem {
  id: string;
  title: string;
  kind: 'todo' | 'remind' | 'deadline' | 'meeting';
  due: string;
  uid: number;
  date: string;
  mailDate: string;
  done: boolean;
  doneAt?: string;
}

export interface SearchResult {
  path: string;
  title: string;
  score: number;
  snippet: string;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${url} 返回 ${res.status}`);
  return (await res.json()) as T;
}

export const api = {
  index: () => getJson<Summary>('/api/index'),
  days: (from = '', to = '') =>
    getJson<{ days: Day[] }>(
      `/api/days?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    ),
  doc: (path: string) => getJson<DocPayload>(`/api/doc?path=${encodeURIComponent(path)}`),
  search: (q: string) =>
    getJson<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(q)}`),
  problems: () => getJson<{ problems: Problem[] }>('/api/problems'),
  schedule: () => getJson<{ events: ScheduleEvent[]; total: number }>('/api/schedule'),
  todos: () =>
    getJson<{
      todos: TodoItem[];
      total: number;
      undone: number;
      mailTotal: number;
      mailUnread: number;
    }>('/api/todos'),
};

export interface AnnotationSave {
  path: string;
  op: 'add' | 'update' | 'remove';
  id?: string;
  quote?: string;
  note?: string;
  before?: string;
  after?: string;
}

/** 批注是用户显式保存的写操作，只允许 learning/ 下的文档 */
export async function saveAnnotation(input: AnnotationSave): Promise<{ id: string }> {
  const res = await fetch('/api/annotations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!res.ok) throw new Error(data.error || `保存失败（${res.status}）`);
  return { id: data.id ?? input.id ?? '' };
}

/** 任务子任务勾选：写回任务文件并记录完成日期 */
export async function saveSubtaskDone(input: {
  path: string;
  line: number;
  done: boolean;
}): Promise<void> {
  const res = await fetch('/api/task/subtask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error || `保存失败（${res.status}）`);
}

/** 阅读标识：用户显式标记本地文档已读 / 未读 */
export async function saveReadMark(input: { path: string; read: boolean }): Promise<void> {
  const res = await fetch('/api/read', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error || `保存失败（${res.status}）`);
}
