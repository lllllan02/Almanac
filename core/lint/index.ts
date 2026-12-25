import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fillExists } from '../links.ts';
import { parseMarkdown } from '../markdown/mdast.ts';
import type { Config, Day, ParsedDoc, Problem, Roadmap, Task } from '../model.ts';

export interface LintInput {
  root: string;
  config: Config;
  docs: ParsedDoc[];
  /** 当前时间，测试里可以注入 */
  now?: Date;
}

const LEVEL = { error: 'error', warn: 'warn' } as const;

export function relDir(file: string): string {
  const dir = path.posix.dirname(file);
  return dir === '.' ? '' : dir;
}

/** 目录 → 期望的 type */
function expectedType(file: string): string | null {
  if (file.startsWith('tasks/')) return 'task';
  if (file.startsWith('issues/')) return 'issue';
  if (file.startsWith('learning/weekly/')) return 'weekly';
  if (file.startsWith('learning/roadmaps/')) return 'roadmap';
  if (file.startsWith('learning/notes/') || file.startsWith('learning/daily/')) return 'note';
  if (file.startsWith('reports/')) return 'report';
  return null;
}

function requiredFields(doc: ParsedDoc): string[] {
  switch (doc.kind) {
    case 'task':
      return ['title', 'id', 'type', 'status', 'created', 'updated'];
    case 'issue':
      return ['title', 'type', 'status', 'created', 'updated'];
    case 'weekly':
      return ['title', 'type', 'status', 'created', 'updated'];
    case 'roadmap':
    case 'note':
      return ['title', 'type', 'created', 'updated'];
    case 'report':
      return ['title', 'type', 'period', 'created', 'updated'];
    default:
      return [];
  }
}

/** 正文顶层有没有一级标题；代码块里的 `# 注释` 不算 */
function hasTopHeading(body: string): boolean {
  return parseMarkdown(body).children.some((node) => node.type === 'heading' && node.depth === 1);
}

function statusKey(kind: string): string {
  if (kind === 'task') return 'task';
  if (kind === 'issue') return 'issue';
  if (kind === 'weekly') return 'weekly';
  return '';
}

/** 一次检查全部内容，返回按文件和行号排序的问题清单。 */
export async function lintDocs(input: LintInput): Promise<Problem[]> {
  const { root, config, docs } = input;
  const now = input.now ?? new Date();
  const problems: Problem[] = [];
  const add = (
    file: string,
    line: number,
    rule: string,
    level: Problem['level'],
    message: string,
  ) => problems.push({ file, line, rule, level, message });

  // 附件索引：只登记过的附件才能引用
  let attachmentIndex = '';
  try {
    attachmentIndex = await readFile(path.join(root, 'attachments/README.md'), 'utf8');
  } catch {
    attachmentIndex = '';
  }

  const taskIds = new Map<string, string>();
  const roadmapIds = new Set(
    docs
      .filter((d): d is Roadmap => d.kind === 'roadmap')
      .map((d) => path.posix.basename(d.path, '.md')),
  );

  for (const doc of docs) {
    await fillExists(doc.links, root, config, doc.path);
  }

  for (const doc of docs) {
    const fm = 'frontmatter' in doc ? doc.frontmatter : {};
    const meta = fm as Record<string, unknown>;

    // ---- 元数据 ----
    const expected = expectedType(doc.path);
    if (expected && String(meta.type ?? '') !== expected) {
      add(
        doc.path,
        2,
        'meta-type',
        LEVEL.error,
        `type 应为 ${expected}，现在是 ${String(meta.type ?? '（空）')}`,
      );
    }
    for (const field of requiredFields(doc)) {
      const v = meta[field];
      if (v === undefined || v === null || String(v).trim() === '') {
        add(doc.path, 2, 'meta-required', LEVEL.error, `缺字段 ${field}`);
      }
    }
    const kindKey = statusKey(doc.kind);
    if (kindKey) {
      const allowed = config.status[kindKey] ?? [];
      const status = String(meta.status ?? '');
      if (status && !allowed.includes(status)) {
        add(
          doc.path,
          1,
          'meta-status',
          LEVEL.error,
          `status「${status}」不在词表里（${allowed.join(' / ')}）`,
        );
      }
    }
    const created = String(meta.created ?? '');
    const updated = String(meta.updated ?? '');
    if (created && updated && updated < created) {
      add(
        doc.path,
        1,
        'meta-updated',
        LEVEL.error,
        `updated（${updated}）早于 created（${created}）`,
      );
    }
    const hasTitleMeta = String(meta.title ?? '').trim() !== '';
    if (doc.kind !== 'day' && hasTitleMeta && hasTopHeading(doc.body)) {
      add(doc.path, 1, 'doc-h1', LEVEL.error, '正文开头有一级标题，和 title 重复');
    }

    // ---- 流水 ----
    if (doc.kind === 'day') {
      lintDay(doc, config, now, add);
    }

    // ---- 链接 ----
    for (const link of doc.links) {
      if (link.absolute) {
        add(doc.path, link.line, 'link-absolute', LEVEL.error, `用了绝对路径：${link.href}`);
      }
      if (link.kind === 'local' && link.exists === false) {
        add(doc.path, link.line, 'link-missing', LEVEL.error, `本仓库目标不存在：${link.path}`);
      }
      if (link.kind === 'repo' && link.exists === false) {
        add(
          doc.path,
          link.line,
          'link-repo-missing',
          LEVEL.warn,
          `跨仓库目标不存在：${link.repo}:${link.path}`,
        );
      }
      if (
        link.kind === 'attachment' &&
        link.path !== 'README.md' &&
        !attachmentIndex.includes(link.path)
      ) {
        add(
          doc.path,
          link.line,
          'attachment-unindexed',
          LEVEL.error,
          `附件没在 attachments/README.md 登记：${link.path}`,
        );
      }
    }

    // ---- 任务 ----
    if (doc.kind === 'task') {
      lintTask(doc, config, add);
      if (doc.id) {
        const prev = taskIds.get(doc.id);
        if (prev) add(doc.path, 1, 'task-id-dup', LEVEL.error, `编号 ${doc.id} 和 ${prev} 重复`);
        else taskIds.set(doc.id, doc.path);
      }
    }

    // ---- 学习 ----
    if (doc.kind === 'roadmap') {
      const open = doc.steps.filter((s) => s.state !== 'done' && s.nodes.length > 0);
      if (open.length > 1) {
        add(
          doc.path,
          1,
          'roadmap-multi-open',
          LEVEL.error,
          `同时展开了 ${open.length} 步（${open.map((s) => s.order).join('、')}），只保留当前一步`,
        );
      }
    }
    if (doc.kind === 'note' && doc.roadmap && !roadmapIds.has(doc.roadmap)) {
      add(
        doc.path,
        1,
        'note-roadmap',
        LEVEL.error,
        `roadmap「${doc.roadmap}」没有对应路线文件（learning/roadmaps/${doc.roadmap}.md）`,
      );
    }
  }

  return problems.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

type Add = (
  file: string,
  line: number,
  rule: string,
  level: Problem['level'],
  message: string,
) => void;

function lintDay(day: Day, config: Config, now: Date, add: Add): void {
  const domainKeys = Object.keys(config.domains);
  const typeKeys = Object.keys(config.types);
  const known = new Set([...domainKeys, ...typeKeys]);

  for (const entry of day.flat) {
    if (entry.domain === 'other') {
      add(
        day.path,
        entry.line,
        'entry-domain',
        LEVEL.error,
        `缺归属（${domainKeys.map((k) => `#${k}`).join(' / ')}）`,
      );
    }
    if (!entry.types.length) {
      add(day.path, entry.line, 'entry-type', LEVEL.error, '缺类型（#done / #bug / #decision …）');
    }
    for (const tag of entry.tags) {
      if (!known.has(tag))
        add(
          day.path,
          entry.line,
          'entry-unknown-tag',
          LEVEL.error,
          `标签 #${tag} 不在 log.config.yaml 词表里`,
        );
    }
    if (entry.indent === 0 && entry.title.length > 120) {
      add(
        day.path,
        entry.line,
        'entry-long',
        LEVEL.error,
        `标题行 ${entry.title.length} 字，超过 120；可跑 log fix ${day.date} --write 自动拆`,
      );
    }
    if (entry.time && day.date) {
      const at = new Date(`${day.date}T${entry.time}:00`);
      if (!Number.isNaN(at.getTime()) && at > now) {
        add(
          day.path,
          entry.line,
          'entry-future',
          LEVEL.error,
          `时间 ${day.date} ${entry.time} 晚于当前时间`,
        );
      }
    }
  }

  let prev = '';
  for (const entry of day.entries) {
    if (!entry.time) continue;
    if (prev && entry.time < prev) {
      add(
        day.path,
        entry.line,
        'entry-order',
        LEVEL.warn,
        `时间顺序：${entry.time} 应排在 ${prev} 之前（并行会话可能插错，跑 log tidy 排回）`,
      );
    }
    prev = entry.time;
  }
}

function lintTask(task: Task, config: Config, add: Add): void {
  for (const node of task.nodes) {
    if (node.type && !config.taskNodeTypes.includes(node.type)) {
      add(
        task.path,
        node.line,
        'task-node-type',
        LEVEL.error,
        `节点类型「${node.type}」不在 log.config.yaml 的 taskNodeTypes 里`,
      );
    }
  }
  for (const node of task.nodes) {
    if (node.type === '待决' && node.text) {
      add(
        task.path,
        node.line,
        'task-node-type',
        LEVEL.warn,
        `「待决」应写进 ## 待决，不放在 ## 节点`,
      );
    }
  }
  const walk = (nodes: Task['subtasks']) => {
    for (const n of nodes) {
      if (!n.children.length && n.checkbox && !n.doneAt) {
        add(
          task.path,
          n.line,
          'task-done-date',
          LEVEL.error,
          `勾选的子任务缺完成日期 @YYYY-MM-DD：${n.text}`,
        );
      }
      walk(n.children);
    }
  };
  walk(task.subtasks);
  if (task.project && !config.projects.includes(task.project)) {
    add(
      task.path,
      1,
      'task-project',
      LEVEL.error,
      `project「${task.project}」不在 log.config.yaml 的 projects 里`,
    );
  }
}
