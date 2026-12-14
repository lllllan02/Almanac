import { createHash } from 'node:crypto';
import path from 'node:path';
import MiniSearch from 'minisearch';
import { loadConfig } from '../core/config.ts';
import { fillExists } from '../core/links.ts';
import { lintDocs } from '../core/lint/index.ts';
import { renderMarkdown } from '../core/markdown/render.ts';
import type { Config, Day, LinkRef, Note, ParsedDoc, Problem, Task } from '../core/model.ts';
import { weekdayOf } from '../core/parse/day.ts';
import { parseDoc } from '../core/parse/doc.ts';
import { leafNodes } from '../core/parse/task.ts';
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

/** 按 `## 标题` 切正文；代码块里的 # 不算 */
function splitSections(md: string): { lead: string; sections: { head: string; body: string }[] } {
  // 去掉开头的 YAML front matter
  const text = md.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');
  const lines = text.split('\n');
  const lead: string[] = [];
  const sections: { head: string; body: string[] }[] = [];
  let fence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) fence = !fence;
    const m = !fence && line.match(/^##\s+(.+?)\s*$/);
    if (m) {
      sections.push({ head: m[1], body: [] });
      continue;
    }
    if (sections.length) sections[sections.length - 1].body.push(line);
    else lead.push(line);
  }
  return {
    lead: lead.join('\n'),
    sections: sections.map((s) => ({ head: s.head, body: s.body.join('\n') })),
  };
}

function normalizeLocal(link: LinkRef): void {
  // 只给没有后缀的本地文档链接补 .md；附件和其它文件保留原后缀
  if (link.kind === 'local' && path.posix.extname(link.path) === '') {
    link.path = `${link.path}.md`;
  }
}

/** 内存索引：结构化数据 + 渲染好的 HTML + 反向链接 + 搜索 */
export class Store {
  readonly repo: Repo;
  config: Config;
  docs = new Map<string, ParsedDoc>();
  html = new Map<string, string>();
  /** 某一天的「整理」各小节渲染结果，顺序与 doc.summary 一致 */
  summaryHtml = new Map<string, string[]>();
  /** 正文里每个 `## 小节` 的渲染结果，供任务备注、路线额外章节等取用 */
  sections = new Map<string, { head: string; html: string }[]>();
  /** 第一个 `##` 之前的内容（路线简介等） */
  lead = new Map<string, string>();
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
    this.summaryHtml.clear();
    this.sections.clear();
    this.lead.clear();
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
      body
        ? renderMarkdown(body, { config: this.config, stripTitle: doc.title, kind: doc.kind })
        : '',
    );
    if (doc.kind === 'day') {
      this.summaryHtml.set(
        file,
        doc.summary.map((section) =>
          section.body.trim() ? renderMarkdown(section.body, { config: this.config }) : '',
        ),
      );
    }
    const parts = splitSections(md);
    this.lead.set(
      file,
      parts.lead.trim()
        ? renderMarkdown(parts.lead, { config: this.config, stripTitle: doc.title })
        : '',
    );
    this.sections.set(
      file,
      parts.sections.map((section) => ({
        head: section.head,
        html: section.body.trim() ? renderMarkdown(section.body, { config: this.config }) : '',
      })),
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
    this.summaryHtml.delete(file);
    this.sections.delete(file);
    this.lead.delete(file);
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
    this.summaryHtml.delete(file);
    this.sections.delete(file);
    this.lead.delete(file);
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
        : renderMarkdown(doc.body, { config: this.config, stripTitle: doc.title, kind: doc.kind });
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
    const tagCounts: Record<string, number> = {};
    const domainCounts: Record<string, number> = {};
    for (const day of days) {
      for (const entry of day.flat) {
        domainCounts[entry.domain] = (domainCounts[entry.domain] ?? 0) + 1;
        for (const tag of entry.tags) tagCounts[tag] = (tagCounts[tag] ?? 0) + 1;
      }
    }
    // 流水里链接到任务文件的条目，按时间新的在前
    const taskEvents = new Map<
      string,
      { date: string; time: string; text: string; domain: string }[]
    >();
    for (const day of days) {
      for (let i = day.flat.length - 1; i >= 0; i--) {
        const entry = day.flat[i];
        for (const link of day.links) {
          if (link.line !== entry.line || link.kind !== 'local') continue;
          if (!link.path.startsWith('tasks/')) continue;
          const file = link.path.endsWith('.md') ? link.path : `${link.path}.md`;
          const list = taskEvents.get(file) ?? [];
          list.push({ date: day.date, time: entry.time, text: entry.title, domain: entry.domain });
          taskEvents.set(file, list);
        }
      }
    }

    return {
      rev: this.rev,
      tagCounts,
      domainCounts,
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
        tags: countBy(d.flat.flatMap((e) => e.tags)),
      })),
      tasks: tasks.map((t) => ({
        path: t.path,
        id: t.id,
        title: t.title,
        status: t.status,
        project: t.project,
        due: t.due,
        created: t.created,
        updated: t.updated,
        progress: t.progress,
        start:
          [
            String(t.created).slice(0, 10),
            ...t.nodes.filter((n) => n.type === '创建' || n.type === '开始').map((n) => n.date),
          ]
            .filter(Boolean)
            .sort()[0] ?? '',
        deadlines: t.nodes
          .filter((n) => n.type === '截止')
          .map((n) => ({ date: n.date, text: n.text })),
        subtasks: t.subtasks.map((sub) => ({
          text: sub.text,
          complete: sub.complete,
          done: sub.done,
          total: sub.total,
        })),
        leaves: leafNodes(t.subtasks).map((sub) => ({
          text: sub.text,
          complete: sub.checkbox,
          doneAt: sub.doneAt,
        })),
        next: t.next,
        events: taskEvents.get(t.path) ?? [],
      })),
      issues: issues.map((i) => ({
        path: i.path,
        title: i.title,
        status: i.status,
        date: i.date,
        task: i.task,
      })),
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
        plan: (() => {
          const plan = this.docs.get('learning/plan.md');
          return plan
            ? { path: plan.path, title: plan.title, updated: 'updated' in plan ? plan.updated : '' }
            : null;
        })(),
        notes: notes.map((n) => ({
          path: n.path,
          title: n.title,
          roadmap: n.roadmap,
          step: n.step,
          updated: n.updated,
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
}
function countBy(values: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
}

function _timelineOf(task: Task) {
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

function _noteTopic(file: string): string {
  const base = path.posix.basename(file, '.md');
  const i = base.indexOf('-');
  return i > 0 ? base.slice(0, i) : '其他';
}

export { weekdayOf };
