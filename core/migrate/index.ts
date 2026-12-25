import path from 'node:path';

export interface Migration {
  name: string;
  /** 返回改后的文本；没改动返回 null */
  apply: (file: string, text: string) => string | null;
  /** 返回新的仓库相对路径；不改名返回 null */
  rename?: (file: string) => string | null;
}

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

function splitMeta(text: string): { meta: string; body: string; has: boolean } {
  const m = text.match(FRONT_MATTER);
  if (!m) return { meta: '', body: text, has: false };
  return { meta: m[1], body: text.slice(m[0].length), has: true };
}

function joinMeta(meta: string, body: string): string {
  return `---\n${meta.replace(/\s+$/, '')}\n---\n\n${body.replace(/^\n+/, '')}`;
}

function setMeta(text: string, entries: [string, string][]): string {
  const { meta, body, has } = splitMeta(text);
  let next = meta;
  for (const [key, value] of entries) {
    const re = new RegExp(`^${key}:.*$`, 'm');
    if (re.test(next)) next = next.replace(re, `${key}: ${value}`);
    else next = `${next}\n${key}: ${value}`;
  }
  if (!has) return text;
  return joinMeta(next.replace(/^\n+/, ''), body);
}

/** /home/<用户>/hik/<仓库>/<路径> 和 file:// 链接 → 仓库:路径 */
export const repoLinks: Migration = {
  name: 'repo-links',
  apply(_file, text) {
    const next = text.replace(
      /(\]\(\s*)(?:file:\/\/)?\/home\/[^/\s]+\/hik\/([^/\s)]+)\/([^)\s]+)(\s*\))/g,
      (_m, pre: string, repo: string, target: string, post: string) =>
        `${pre}${repo}:${target}${post}`,
    );
    return next === text ? null : next;
  },
};

/** 笔记正文「属于 [xx](learning/roadmaps/y.md) 阶段 N」→ 元数据 roadmap / step */
export const noteRoadmap: Migration = {
  name: 'note-roadmap',
  apply(file, text) {
    if (!file.startsWith('learning/notes/')) return null;
    const { body, has } = splitMeta(text);
    if (!has) return null;
    let roadmap = '';
    let step = '';
    const lineRe =
      /^[>\s]*属于\s*\[[^\]]*\]\(learning\/roadmaps\/([^)/]+)\.md\)\s*(?:阶段|第)?\s*(\d+)?\s*步?[。.]?\s*$/m;
    const m = body.match(lineRe);
    if (!m) return null;
    roadmap = m[1];
    step = m[2] ?? '';
    let nextBody = body.replace(lineRe, '');
    nextBody = nextBody.replace(/^\n+/, '');
    const entries: [string, string][] = [['roadmap', roadmap]];
    if (step) entries.push(['step', step]);
    const withMeta = setMeta(text, entries);
    const { meta } = splitMeta(withMeta);
    return joinMeta(meta, nextBody);
  },
};

/** 正文开头和 title 相同的一级标题删掉 */
export const docH1: Migration = {
  name: 'doc-h1',
  apply(file, text) {
    if (file.startsWith('daily/')) return null;
    const { body, has } = splitMeta(text);
    if (!has) return null;
    const title = (splitMeta(text).meta.match(/^title:\s*(.+)$/m)?.[1] ?? '')
      .trim()
      .replace(/^['"]|['"]$/g, '');
    if (!title) return null;
    const m = body.match(/^\s*#\s+(.+)\r?\n/);
    if (!m || m[1].trim() !== title) return null;
    const nextBody = body.slice(m[0].length).replace(/^\n+/, '');
    return joinMeta(splitMeta(text).meta, nextBody);
  },
};

/** 按文件名补 period */
export const reportPeriod: Migration = {
  name: 'report-period',
  apply(file, text) {
    if (!file.startsWith('reports/')) return null;
    const key = path.posix.basename(file, '.md');
    if (!/^\d{4}-(?:W\d{2}|\d{2})$/.test(key)) return null;
    if (/^period:\s*\S/m.test(splitMeta(text).meta)) return null;
    return setMeta(text, [['period', key]]);
  },
};

/** 删掉任务文件里的模板说明注释 */
export const taskComments: Migration = {
  name: 'task-comments',
  apply(file, text) {
    if (!file.startsWith('tasks/')) return null;
    const next = text.replace(/<!--[\s\S]*?-->\s*/g, '').replace(/\n{3,}/g, '\n\n');
    return next === text ? null : next;
  },
};

/** 每日学习从 learning/notes/practice-YYYY-MM-DD.md 迁到 learning/daily/YYYY-MM-DD.md，并同步链接 */
export const dailyLearning: Migration = {
  name: 'daily-learning',
  rename(file) {
    const date = file.match(/^learning\/notes\/practice-(\d{4}-\d{2}-\d{2})\.md$/)?.[1];
    if (!date || Number.isNaN(new Date(`${date}T00:00:00`).getTime())) return null;
    return `learning/daily/${date}.md`;
  },
  apply(_file, text) {
    const next = text.replace(
      /learning\/notes\/practice-(\d{4}-\d{2}-\d{2})\.md/g,
      'learning/daily/$1.md',
    );
    return next === text ? null : next;
  },
};

export const MIGRATIONS: Record<string, Migration> = {
  'repo-links': repoLinks,
  'note-roadmap': noteRoadmap,
  'doc-h1': docH1,
  'report-period': reportPeriod,
  'task-comments': taskComments,
  'daily-learning': dailyLearning,
};

/** 极简 unified diff（LCS），只用于给人看 */
export function diff(file: string, before: string, after: string): string {
  const a = before.split('\n');
  const b = after.split('\n');
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const out = [`--- a/${file}`, `+++ b/${file}`];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      out.push(`-${a[i++]}`);
    } else {
      out.push(`+${b[j++]}`);
    }
  }
  while (i < n) out.push(`-${a[i++]}`);
  while (j < m) out.push(`+${b[j++]}`);
  return out.join('\n');
}
