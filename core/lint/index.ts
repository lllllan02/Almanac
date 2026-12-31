import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Nodes } from 'mdast';
import { visit } from 'unist-util-visit';
import { fillExists } from '../links.ts';
import { parseMarkdown } from '../markdown/mdast.ts';
import type { Config, Day, ParsedDoc, Problem, Task } from '../model.ts';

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

    // ---- Markdown 加粗是否渲染 ----
    let baseLine = 1;
    const body = 'body' in doc ? doc.body : '';
    if (body.includes('**')) {
      try {
        const raw = await readFile(path.join(root, doc.path), 'utf8');
        const m = raw.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
        if (m) baseLine = m[0].split('\n').length + 1;
      } catch {
        baseLine = 1;
      }
      lintStrong(doc, body, baseLine, add);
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

/** 源码里的 `**` 没能被解析成 strong 时告警：常见于中文标点紧贴闭合定界符。 */
function lintStrong(doc: ParsedDoc, body: string, baseLine: number, add: Add): void {
  const tree = parseMarkdown(body);
  const strong: [number, number][] = [];
  const masked: [number, number][] = [];
  visit(tree, (node: Nodes) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) return;
    if (node.type === 'strong') strong.push([start, end]);
    if (node.type === 'code' || node.type === 'inlineCode' || node.type === 'html') {
      masked.push([start, end]);
    }
  });
  const inRange = (ranges: [number, number][], i: number) =>
    ranges.some(([s, e]) => s <= i && i < e);
  const reported = new Set<number>();
  for (let i = body.indexOf('**'); i >= 0; i = body.indexOf('**', i + 2)) {
    if (inRange(masked, i) || inRange(strong, i)) continue;
    let slashes = 0;
    for (let j = i - 1; j >= 0 && body[j] === '\\'; j--) slashes++;
    if (slashes % 2 === 1) continue;
    const line = baseLine + body.slice(0, i).split('\n').length - 1;
    if (reported.has(line)) continue;
    reported.add(line);
    add(
      doc.path,
      line,
      'md-strong',
      LEVEL.warn,
      '加粗 ** 没有渲染：闭合 ** 紧邻全角标点或中文，把标点移到加粗外（如 **正向隧道**（`-L`））',
    );
  }
}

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
      if (n.deleted && !n.deletedAt) {
        add(
          task.path,
          n.line,
          'task-cancel-date',
          LEVEL.error,
          `软删除的子任务缺日期 @YYYY-MM-DD：${n.text}`,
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
  if (task.deleted && !task.deletedReason) {
    add(
      task.path,
      1,
      'task-deleted-reason',
      LEVEL.error,
      '软删除的任务必须在 frontmatter 写 deletedReason',
    );
  }
}
