import { createHash } from 'node:crypto';
import path from 'node:path';
import MiniSearch from 'minisearch';
import { loadConfig } from '../core/config.ts';
import { fillExists } from '../core/links.ts';
import { lintDocs } from '../core/lint/index.ts';
import { renderMarkdown } from '../core/markdown/render.ts';
import type { Config, Day, LinkRef, Note, ParsedDoc, Problem, Task } from '../core/model.ts';
import { dayCounts, weekdayOf } from '../core/parse/day.ts';
import { parseDoc } from '../core/parse/doc.ts';
import { Repo } from './repo.ts';

interface Backlink {
  from: string;
  title: string;
  line: number;
}

function targetKey(link: LinkRef): string | null {
  if (link.kind === 'external' || link.kind === 'anchor') return null;
  if (link.kind === 'repo') return `${link.repo}:${link.path.replace(/\.md$/, '')}`;
  if (link.kind === 'attachment') return `attachments/${link.path}`;
  return link.path.replace(/\.md$/, '');
}

function normalizeLocal(link: LinkRef): void {
  if (link.kind === 'local' && !link.path.endsWith('.md')) link.path = `${link.path}.md`;
}

/** 内存索引：结构化数据 + 渲染好的 HTML + 反向链接 + 搜索 */
export class Store {
  readonly repo: Repo;
  config: Config;
  docs = new Map<string, ParsedDoc>();
  html = new Map<string, string>();
  backlinks = new Map<string, Backlink[]>();
  version = 0;
  builtAt = 0;
  private search: MiniSearch<{ id: string; title: string; text: string }> | null = null;
  private problemCache: Problem[] | null = null;

  constructor(repo: Repo, config: Config) {
    this.repo = repo;
    this.config = config;
  }

  static async open(repo: Repo): Promise<Store> {
    const store = new Store(repo, await loadConfig(repo.root));
    await store.build();
    return store;
  }

  async build(): Promise<void> {
    const files = await this.repo.files();
    this.docs.clear();
    this.html.clear();
    this.backlinks.clear();
    for (const file of files) await this.load(file);
    this.search = null;
    this.problemCache = null;
    this.version += 1;
    this.builtAt = Date.now();
  }

  private async load(file: string): Promise<void> {
    let md: string;
    try {
      md = await this.repo.read(file);
    } catch {
      return;
    }
    const doc = parseDoc(md, file, this.config);
    for (const link of doc.links) normalizeLocal(link);
    await fillExists(doc.links, this.repo.root, this.config, doc.path);
    this.docs.set(file, doc);
    const body = doc.kind === 'day' ? '' : doc.body;
    this.html.set(
      file,
      body ? renderMarkdown(body, { config: this.config, stripTitle: doc.title }) : '',
    );
    this.indexBacklinks(doc);
  }

  private indexBacklinks(doc: ParsedDoc): void {
    for (const link of doc.links) {
      const key = targetKey(link);
      if (!key) continue;
      const list = this.backlinks.get(key) ?? [];
      list.push({ from: doc.path, title: doc.title, line: link.line });
      this.backlinks.set(key, list);
    }
  }

  async rebuildFile(file: string): Promise<void> {
    if (!file.endsWith('.md')) return;
    this.docs.delete(file);
    this.html.delete(file);
    // 反向链接整表重建（文件少，够快；以后有需要再改增量）
    this.backlinks.clear();
    for (const doc of this.docs.values()) this.indexBacklinks(doc);
    await this.load(file);
    this.search = null;
    this.problemCache = null;
    this.version += 1;
  }

  removeFile(file: string): void {
    this.docs.delete(file);
    this.html.delete(file);
    this.backlinks.clear();
    for (const doc of this.docs.values()) this.indexBacklinks(doc);
    this.search = null;
    this.problemCache = null;
    this.version += 1;
  }

  get rev(): string {
    return createHash('sha1').update(String(this.version)).digest('hex').slice(0, 12);
  }

  backlinksOf(file: string): Backlink[] {
    return this.backlinks.get(file.replace(/\.md$/, '')) ?? [];
  }

  /** 跨仓库文档：仓库名来自 log.config.yaml 的 repos，只读 */
  async foreignDoc(
    ref: string,
  ): Promise<
    | { ok: true; doc: ParsedDoc; html: string }
    | { ok: false; reason: 'unknown' | 'forbidden' | 'missing' }
  > {
    const m = ref.match(/^([a-z0-9][a-z0-9-]*):(.+)$/i);
    if (!m) return { ok: false, reason: 'unknown' };
    const repoRoot = this.config.repos[m[1]];
    if (!repoRoot) return { ok: false, reason: 'unknown' };
    const rel = m[2];
    if (!rel.endsWith('.md')) return { ok: false, reason: 'forbidden' };
    const repo = new Repo(repoRoot);
    if (!repo.resolveInside(rel)) return { ok: false, reason: 'forbidden' };
    const safe = await repo.safePath(rel);
    if (!safe) return { ok: false, reason: 'missing' };
    const md = await repo.read(rel);
    const doc = parseDoc(md, `${m[1]}:${rel}`, this.config);
    const html =
      doc.kind === 'day'
        ? ''
        : renderMarkdown(doc.body, { config: this.config, stripTitle: doc.title });
    return { ok: true, doc, html };
  }

  async problems(): Promise<Problem[]> {
    if (!this.problemCache) {
      this.problemCache = await lintDocs({
        root: this.repo.root,
        config: this.config,
        docs: [...this.docs.values()],
      });
    }
    return this.problemCache;
  }

  searchIndex(): MiniSearch<{ id: string; title: string; text: string }> {
    if (this.search) return this.search;
    const index = new MiniSearch<{ id: string; title: string; text: string }>({
      fields: ['title', 'text'],
      storeFields: ['id', 'title'],
      searchOptions: { boost: { title: 2 }, prefix: true, fuzzy: 0.2 },
    });
    const rows = [...this.docs.values()].map((doc) => ({
      id: doc.path,
      title: doc.title,
      text: doc.kind === 'day' ? doc.flat.map((e) => e.title).join('\n') : doc.body,
    }));
    index.addAll(rows);
    this.search = index;
    return index;
  }

  searchDocs(query: string, limit = 30) {
    return this.searchIndex()
      .search(query)
      .slice(0, limit)
      .map((r) => ({ path: String(r.id), title: String(r.title), score: r.score }));
  }

  /** 侧栏和列表用的轻量索引 */
  summary() {
    const days = this.days();
    const tasks = this.tasks();
    const issues = [...this.docs.values()].filter((d) => d.kind === 'issue');
    const roadmaps = [...this.docs.values()].filter((d) => d.kind === 'roadmap');
    const weekly = [...this.docs.values()].filter((d) => d.kind === 'weekly');
    const notes = [...this.docs.values()].filter(
      (d): d is Note => d.kind === 'note' && d.path.startsWith('learning/notes/'),
    );
    const reports = [...this.docs.values()].filter((d) => d.kind === 'report');
    return {
      rev: this.rev,
      version: this.version,
      config: {
        domains: this.config.domains,
        types: this.config.types,
        status: this.config.status,
      },
      days: days.map((d) => ({
        date: d.date,
        weekday: d.weekday,
        path: d.path,
        count: d.flat.length,
        domains: countBy(d.flat.map((e) => e.domain)),
      })),
      tasks: tasks.map((t) => ({
        path: t.path,
        id: t.id,
        title: t.title,
        status: t.status,
        project: t.project,
        due: t.due,
        progress: t.progress,
      })),
      issues: issues.map((i) => ({ path: i.path, title: i.title, status: i.status, date: i.date })),
      learning: {
        roadmaps: roadmaps.map((r) => ({
          path: r.path,
          title: r.title,
          progress: r.progress,
          updated: r.updated,
        })),
        weekly: weekly.map((w) => ({
          path: w.path,
          title: w.title,
          status: w.status,
          progress: w.progress,
        })),
        notes: notes.map((n) => ({
          path: n.path,
          title: n.title,
          roadmap: n.roadmap,
          step: n.step,
        })),
      },
      reports: reports.map((r) => ({
        path: r.path,
        title: r.title,
        period: r.period,
        level: r.level,
      })),
    };
  }

  days(): Day[] {
    return [...this.docs.values()]
      .filter((d): d is Day => d.kind === 'day')
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  tasks(): Task[] {
    return [...this.docs.values()].filter((d): d is Task => d.kind === 'task');
  }

  /** 旧前端 /api/tree 的兼容结构，字段和旧 scanTree() 一致 */
  legacyTree() {
    const days = this.days();
    const tasks = this.tasks();

    const legacyDays = days.map((day) => {
      const entries = day.flat.map((entry, depth) => ({
        time: entry.time,
        text: entry.title,
        tags: entry.tags,
        links: [],
        checkbox: null,
        indent: entry.indent,
        depth,
        domain: entry.domain,
        line: entry.line,
      }));
      return {
        date: day.date,
        weekday: day.weekday,
        title: day.title,
        path: day.path,
        summary: day.summary.map((s) => `${s.head}\n\n${s.body}`).join('\n\n'),
        entries,
        counts: dayCounts(day),
      };
    });

    const legacyTasks = tasks.map((task) => {
      const target = task.path.replace(/\.md$/, '');
      const events: Record<string, unknown>[] = [];
      for (const day of days) {
        for (const entry of [...day.flat].reverse()) {
          if (!entry.title.includes(`](${target}`)) continue;
          events.push({
            date: day.date,
            weekday: day.weekday,
            time: entry.time,
            text: entry.title,
            tags: entry.tags,
            domain: entry.domain,
          });
        }
      }
      return {
        path: task.path,
        id: task.id,
        title: task.title,
        status: task.status,
        project: task.project,
        due: task.due,
        created: task.created,
        updated: task.updated,
        progress: task.progress,
        nodes: task.nodes,
        deadlines: task.nodes.filter((n) => n.type === '截止'),
        timeline: timelineOf(task),
        subtasks: task.subtasks.map((n) => ({
          text: n.text,
          done: n.done,
          total: n.total,
          complete: n.complete,
          doneAt: n.doneAt,
        })),
        next: task.next,
        events: events.reverse(),
      };
    });

    const learning: Record<string, unknown>[] = [];
    for (const doc of this.docs.values()) {
      if (doc.kind === 'roadmap') {
        learning.push({
          path: doc.path,
          title: doc.title,
          kind: 'plan',
          group: '路线',
          status: '',
          progress: doc.progress,
          updated: doc.updated,
        });
      } else if (doc.kind === 'weekly') {
        learning.push({
          path: doc.path,
          title: doc.title,
          kind: 'plan',
          group: '周计划',
          status: doc.status,
          progress: doc.progress,
          updated: doc.updated,
        });
      } else if (doc.kind === 'note' && doc.path.startsWith('learning/notes/')) {
        learning.push({
          path: doc.path,
          title: doc.title,
          kind: 'note',
          group: noteTopic(doc.path),
          status: '',
          progress: { done: 0, total: 0 },
          updated: doc.updated,
        });
      } else if (doc.path === 'learning/plan.md') {
        const updated =
          'updated' in doc
            ? doc.updated
            : String('frontmatter' in doc ? doc.frontmatter.updated : '');
        learning.push({
          path: doc.path,
          title: doc.title,
          kind: 'plan',
          group: '主线',
          status: '',
          progress: { done: 0, total: 0 },
          updated,
        });
      }
    }

    const domainCounts: Record<string, number> = {};
    for (const key of Object.keys(this.config.domains)) domainCounts[key] = 0;
    domainCounts.other = 0;
    const tagCounts: Record<string, number> = {};
    for (const day of days) {
      for (const entry of day.flat) {
        domainCounts[entry.domain] = (domainCounts[entry.domain] ?? 0) + 1;
        for (const tag of entry.tags) tagCounts[tag] = (tagCounts[tag] ?? 0) + 1;
      }
    }
    const untagged = days.flatMap((day) =>
      day.flat
        .filter((e) => e.domain === 'other')
        .map((e) => ({ ...e, text: e.title, date: day.date, path: day.path })),
    );

    return {
      rev: this.rev,
      days: legacyDays,
      issues: [...this.docs.values()]
        .filter((d) => d.kind === 'issue')
        .map((d) => ({
          path: d.path,
          title: d.title,
          status: d.status,
          date: d.date,
          updated: d.updated,
        })),
      learning,
      tasks: legacyTasks,
      reports: [...this.docs.values()]
        .filter((d) => d.kind === 'report')
        .map((d) => ({
          path: d.path,
          title: d.title,
          key: path.posix.basename(d.path, '.md'),
          kind: d.level === 'weekly' ? 'weekly' : d.level === 'monthly' ? 'monthly' : 'other',
        })),
      tagCounts,
      domainCounts,
      untagged,
    };
  }
}

function countBy(values: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
}

function timelineOf(task: Task) {
  const out: { date: string; time: string; type: string; text: string; source: string }[] =
    task.nodes.map((n) => ({
      date: n.date,
      time: n.time,
      type: n.type,
      text: n.text,
      source: 'node',
    }));
  const walk = (nodes: Task['subtasks']) => {
    for (const n of nodes) {
      if (n.doneAt)
        out.push({
          date: n.doneAt.slice(0, 10),
          time: n.doneAt.slice(11, 16),
          type: '完成',
          text: n.text,
          source: 'subtask',
        });
      walk(n.children);
    }
  };
  walk(task.subtasks);
  return out.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

function noteTopic(file: string): string {
  const base = path.posix.basename(file, '.md');
  const i = base.indexOf('-');
  return i > 0 ? base.slice(0, i) : '其他';
}

export { weekdayOf };
