import { createHash } from 'node:crypto';
import path from 'node:path';
import MiniSearch from 'minisearch';
import { loadConfig } from '../core/config.ts';
import { isQuestionHead } from '../core/daily.ts';
import { fillExists } from '../core/links.ts';
import { lintDocs } from '../core/lint/index.ts';
import { renderMarkdown } from '../core/markdown/render.ts';
import type { Config, Day, LinkRef, Note, ParsedDoc, Problem, Task } from '../core/model.ts';
import { weekdayOf } from '../core/parse/day.ts';
import { parseDoc } from '../core/parse/doc.ts';
import { leafNodes } from '../core/parse/task.ts';
import { isDailyNotePath } from '../core/paths.ts';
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

function plainText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, a: string, b?: string) => b || a)
    .replace(/<[^>]+>/g, ' ')
    .replace(/^(?:>\s*|#{1,6}\s*|[-*+]\s+(?:\[[ xX-]\]\s*)?|\d+\.\s+)/gm, '')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

function bodyBlocks(body: string): { head: string; body: string }[] {
  const out: { head: string; body: string[] }[] = [];
  for (const line of body.split('\n')) {
    const m = line.match(/^##\s+(.+?)\s*$/);
    if (m) out.push({ head: m[1], body: [] });
    else if (out.length) out[out.length - 1].body.push(line);
  }
  return out.map((section) => ({ head: section.head, body: section.body.join('\n') }));
}

/** 第一段正常正文：跳过引述、列表和代码块，作为卡片摘要 */
function leadOf(body: string): string {
  let fence = false;
  const lines: string[] = [];
  for (const line of body.split('\n')) {
    if (/^\s*```/.test(line)) fence = !fence;
    if (fence) continue;
    const trimmed = line.trim();
    if (!trimmed) {
      if (lines.length) break;
      continue;
    }
    if (trimmed.startsWith('#') || trimmed.startsWith('>') || /^[-*+]\s/.test(trimmed)) {
      if (lines.length) break;
      continue;
    }
    lines.push(trimmed);
  }
  return clip(plainText(lines.join(' ')), 128);
}

/** 结论句：优先「一句话 / 要记住的」这类小节，否则取最后一段正常文字 */
function takeawayOf(body: string): string {
  const sections = bodyBlocks(body);
  const picked = sections.find((section) =>
    /一句话|要记住|记住|下次|结论|小结|习惯/.test(section.head),
  );
  if (picked) {
    const text = plainText(
      picked.body.split('\n').find((line) => line.trim() && !line.trim().startsWith('-')) ??
        picked.body,
    );
    if (text) return clip(text, 160);
  }
  let fence = false;
  let last = '';
  for (const line of body.split('\n')) {
    if (/^\s*```/.test(line)) fence = !fence;
    if (fence) continue;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('>') || /^[-*+]\s/.test(trimmed))
      continue;
    last = trimmed;
  }
  return clip(plainText(last), 160);
}

function noteCategory(note: Note): string {
  if (isDailyNotePath(note.path)) return '每日学习';
  if (note.category.trim()) return note.category.trim();
  const base = path.posix.basename(note.path);
  if (base.startsWith('code-')) return '代码精读';
  if (base.startsWith('practice-')) return '开发实践';
  if (note.tags.some((tag) => ['读书笔记', '翻译', '译文'].includes(tag))) return '阅读笔记';
  if (/速查|常用场景/.test(note.title) || note.tags.includes('速查')) return '速查手册';
  return '技术专题';
}

const AREA_BY_TAG: [RegExp, string][] = [
  [/^kafka$/i, 'Kafka'],
  [/css|html|前端|typescript|表单|防抖/i, '前端'],
  [/^go$|后端|json|幂等|集群审计|路径校验/i, '后端'],
  [/tls|https|websocket|证书|网络/i, '网络'],
  [/docker|容器|镜像|存储驱动/i, '容器'],
  [/^ssh$|^git$|grep|命令行|linux|终端|权限/i, '工具'],
  [/cmdb|配置管理|配置审计|配置基线|配置采集|配置漂移/i, '配置管理'],
  [/cicd|gitlab|runner|持续集成/i, 'CI/CD'],
  [/冒烟测试|^测试$/i, '测试'],
  [/阅读|学习方法/i, '学习方法'],
];

function noteAreas(note: Note): string[] {
  if (note.areas.length) return note.areas;
  const areas: string[] = [];
  const tags = [...note.tags, note.title];
  for (const [re, area] of AREA_BY_TAG) {
    if (tags.some((tag) => re.test(tag)) && !areas.includes(area)) areas.push(area);
  }
  return areas.length ? areas.slice(0, 2) : ['未分类'];
}

function noteProjects(note: Note): string[] {
  if (note.projects.length) return note.projects;
  const hint = `${note.author} ${note.source} ${note.tags.join(' ')}`;
  if (/配置审计/.test(hint)) return ['配置审计平台'];
  if (/日志查看器|日志仓库|Almanac/i.test(hint)) return ['日志仓库与查看器'];
  if (/LSV|local-servers|工作台/i.test(hint)) return ['本机服务与工具'];
  return [];
}

function issueProjects(tags: string[], taskProject?: string): string[] {
  if (taskProject) return [taskProject];
  const hint = tags.join(' ');
  if (/config-audit|配置审计/.test(hint)) return ['配置审计平台'];
  if (/local-servers/.test(hint)) return ['本机服务与工具'];
  if (/hook|全局脚本|误拦/.test(hint)) return ['日志仓库与查看器'];
  return [];
}

export interface WeeklyPlanItem {
  text: string;
  /** 保留行内 Markdown（粗体、链接），页面用它渲染可点击的标题和资料 */
  md: string;
  duration: string;
  done: boolean;
  skipped: boolean;
  description: string;
  descriptionMd: string;
  materials: { text: string; md: string; done: boolean; skipped: boolean }[];
}

/** 解析 `## 计划`：顶层项带勾选和「约 2h」，缩进行分成说明和资料 */
function parseWeeklyItems(body: string): WeeklyPlanItem[] {
  const section = bodyBlocks(body).find((s) => s.head.trim() === '计划');
  if (!section) return [];
  const items: WeeklyPlanItem[] = [];
  let current: WeeklyPlanItem | null = null;
  for (const raw of section.body.split('\n')) {
    const top = raw.match(/^[-*]\s+\[([ xX-])\]\s+(.+)$/);
    if (top) {
      const line = top[2];
      const duration = line.match(/[（(]约\s*([^）)]+)[）)]/)?.[1]?.trim() ?? '';
      const md = line.replace(/[（(]约\s*[^）)]+[）)]/g, '').trim();
      const text = plainText(md);
      current = {
        text,
        md,
        duration,
        done: top[1].toLowerCase() !== ' ',
        skipped: top[1] === '-',
        description: '',
        descriptionMd: '',
        materials: [],
      };
      items.push(current);
      continue;
    }
    if (!current || !/^\s+/.test(raw) || !raw.trim()) continue;
    const nested = raw.match(/^\s+[-*]\s+(?:\[([ xX-])\]\s+)?(.+)$/);
    if (!nested) {
      const md = raw.trim();
      if (!current.description) current.description = clip(plainText(md), 160);
      current.descriptionMd = current.descriptionMd ? `${current.descriptionMd}\n${md}` : md;
      continue;
    }
    const md = nested[2].trim();
    const text = plainText(md);
    if (nested[1] === undefined) {
      if (!current.description) current.description = clip(text, 160);
      current.descriptionMd = current.descriptionMd ? `${current.descriptionMd}\n${md}` : md;
    } else {
      current.materials.push({
        text,
        md,
        done: nested[1].toLowerCase() !== ' ',
        skipped: nested[1] === '-',
      });
    }
  }
  return items;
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
      (d): d is Note =>
        d.kind === 'note' &&
        (d.path.startsWith('learning/notes/') || d.path.startsWith('learning/daily/')),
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

    const taskProject = new Map(tasks.map((t) => [t.id, t.project]));
    return {
      rev: this.rev,
      tagCounts,
      domainCounts,
      version: this.version,
      config: {
        domains: this.config.domains,
        types: this.config.types,
        status: this.config.status,
        projects: this.config.projects,
      },
      days: days.map((d) => ({
        date: d.date,
        weekday: d.weekday,
        path: d.path,
        count: d.entries.length,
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
        project: issueProjects(i.tags, i.task ? taskProject.get(i.task) : undefined)[0] ?? '',
        excerpt: leadOf(i.body),
      })),
      learning: {
        roadmaps: roadmaps.map((r) => ({
          path: r.path,
          title: r.title,
          excerpt: r.intro ? clip(plainText(r.intro), 128) : leadOf(r.body),
          progress: r.progress,
          updated: r.updated,
          steps: r.steps.map((s) => ({
            title: s.title,
            state: s.state,
            notes: s.notes,
            done: s.done,
            total: s.total,
          })),
        })),
        weekly: weekly.map((w) => {
          const items = parseWeeklyItems(w.body);
          const active = items.filter((item) => !item.skipped);
          return {
            path: w.path,
            title: w.title,
            excerpt: leadOf(w.body),
            status: w.status,
            updated: w.updated,
            progress: {
              done: active.filter((item) => item.done).length,
              total: active.length,
            },
            items,
          };
        }),
        plan: (() => {
          const plan = this.docs.get('learning/plan.md');
          return plan
            ? {
                path: plan.path,
                title: plan.title,
                excerpt: 'body' in plan ? leadOf(plan.body) : '',
                updated:
                  'updated' in plan && typeof plan.updated === 'string'
                    ? plan.updated
                    : 'frontmatter' in plan
                      ? String(plan.frontmatter.updated ?? '')
                      : '',
              }
            : null;
        })(),
        notes: notes.map((n) => ({
          path: n.path,
          title: n.title,
          roadmap: n.roadmap,
          step: n.step,
          updated: n.updated,
          created: n.created,
          author: n.author,
          tags: n.tags,
          daily: isDailyNotePath(n.path),
          category: noteCategory(n),
          areas: noteAreas(n),
          projects: noteProjects(n),
          excerpt: leadOf(n.body),
          takeaway: takeawayOf(n.body),
          questionCount: bodyBlocks(n.body).filter((s) => isQuestionHead(s.head)).length,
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
