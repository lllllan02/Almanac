import { signal } from '@preact/signals';
import type { Day, Problem } from '../core/model.ts';
import { api, type DocPayload, type Summary } from './api.ts';

export const index = signal<Summary | null>(null);
export const days = signal<Day[]>([]);
export const problems = signal<Problem[]>([]);
export const loading = signal(true);
export const error = signal('');
export const revision = signal(0);

const docCache = new Map<string, DocPayload>();

export async function loadAll(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const [i, d, p] = await Promise.all([api.index(), api.days(), api.problems()]);
    index.value = i;
    days.value = d.days;
    problems.value = p.problems;
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
}

export async function getDoc(path: string): Promise<DocPayload> {
  const cached = docCache.get(path);
  if (cached) return cached;
  const payload = await api.doc(path);
  docCache.set(path, payload);
  return payload;
}

let events: EventSource | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

/** 打开 SSE；文件变化时刷新索引和文档缓存 */
export function subscribe(): void {
  if (events) return;
  events = new EventSource('/api/events');
  events.addEventListener('change', () => {
    docCache.clear();
    revision.value += 1;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void loadAll(), 150);
  });
}

export function clearDocCache(): void {
  docCache.clear();
  revision.value += 1;
}
