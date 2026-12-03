import { signal } from '@preact/signals';
import type { Entry } from '../core/model.ts';
import { index } from './store.ts';

export const scope = signal('all');
export const selectedTags = signal<string[]>([]);
export const query = signal('');

export function isFiltering(): boolean {
  return scope.value !== 'all' || selectedTags.value.length > 0 || query.value.trim() !== '';
}

export function toggleTag(tag: string): void {
  const now = selectedTags.value;
  selectedTags.value = now.includes(tag) ? now.filter((t) => t !== tag) : [...now, tag];
}

export function resetFilters(): void {
  scope.value = 'all';
  selectedTags.value = [];
  query.value = '';
}

export function matchesEntry(entry: Entry, date: string): boolean {
  if (scope.value !== 'all' && entry.domain !== scope.value) return false;
  const tags = selectedTags.value;
  if (tags.length && !tags.some((t) => entry.tags.includes(t))) return false;
  const q = query.value.trim().toLowerCase();
  if (q && !`${date} ${entry.title} ${entry.tags.join(' ')}`.toLowerCase().includes(q))
    return false;
  return true;
}

export function scopeOptions(): { key: string; label: string }[] {
  const domains = index.value?.config.domains ?? {};
  return [
    { key: 'all', label: '全部' },
    ...Object.entries(domains).map(([key, def]) => ({ key, label: def.label })),
    { key: 'other', label: '未分类' },
  ];
}
