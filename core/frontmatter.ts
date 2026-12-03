import { parse as parseYaml } from 'yaml';

export interface FrontMatter {
  meta: Record<string, unknown>;
  body: string;
  /** 正文第一行在文件里的行号（1 开始），给 lint 定位用 */
  bodyLine: number;
}

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** 解析开头的 YAML front matter；没有时 meta 为空，body 是全文。 */
export function parseFrontMatter(md: string): FrontMatter {
  const text = String(md ?? '');
  const m = text.match(FRONT_MATTER);
  if (!m) return { meta: {}, body: text, bodyLine: 1 };
  let meta: Record<string, unknown> = {};
  try {
    const parsed = parseYaml(m[1]);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      meta = parsed as Record<string, unknown>;
    }
  } catch {
    meta = {};
  }
  return { meta, body: text.slice(m[0].length), bodyLine: m[0].split('\n').length + 1 };
}

export const str = (meta: Record<string, unknown>, key: string): string => {
  const v = meta[key];
  if (v === undefined || v === null) return '';
  return String(v).trim();
};

export const num = (meta: Record<string, unknown>, key: string): number | null => {
  const v = meta[key];
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export const list = (meta: Record<string, unknown>, key: string): string[] => {
  const v = meta[key];
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string' && v.trim())
    return v
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
  return [];
};

/** 标题优先取元数据 title，其次正文第一个一级标题，最后用文件名。 */
export function docTitle(meta: Record<string, unknown>, body: string, fallback = ''): string {
  const t = str(meta, 'title');
  if (t) return t;
  const h1 = body.match(/^#\s+(.+)$/m);
  return (h1 ? h1[1] : fallback.replace(/\.md$/, '')).trim();
}
