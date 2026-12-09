import { existsSync, type FSWatcher, watch } from 'node:fs';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listContentFiles } from '../core/scan.ts';

const WEB_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** 内容仓库根：--dir > LOG_ROOT > 当前目录 > 同级的 content/ */
export function resolveRoot(): string {
  const argv = process.argv.slice(2);
  const eq = argv.find((a) => a.startsWith('--dir='));
  const i = argv.indexOf('--dir');
  const fromArg = eq ? eq.slice(6) : i > -1 ? argv[i + 1] : '';
  const cand = fromArg || process.env.LOG_ROOT || '';
  if (cand) return path.resolve(cand);
  const cwd = process.cwd();
  if (existsSync(path.join(cwd, 'log.config.yaml'))) return cwd;
  const sibling = path.resolve(WEB_DIR, '..', 'content');
  if (existsSync(path.join(sibling, 'log.config.yaml'))) return sibling;
  throw new Error(
    '找不到日志仓库：用 --dir <目录> 或 LOG_ROOT 指定，或在含 log.config.yaml 的目录里运行',
  );
}

export const ROOT = resolveRoot();

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);

/** 仓库内的相对路径是否合法：不带 ..、不以 . 开头、不逃出根目录 */
function insidePath(root: string, rel: string): string | null {
  if (typeof rel !== 'string' || !rel.trim()) return null;
  if (rel.includes('\0')) return null;
  const relPosix = rel.split(path.sep).join('/');
  if (relPosix.split('/').some((s) => s === '..' || (s !== '' && s.startsWith('.')))) return null;
  const abs = path.resolve(root, rel);
  const inside = path.relative(root, abs);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) return null;
  return abs;
}

export class Repo {
  readonly root: string;
  constructor(root = ROOT) {
    this.root = root;
  }

  async files(): Promise<string[]> {
    return listContentFiles(this.root);
  }

  async read(rel: string): Promise<string> {
    return readFile(path.join(this.root, rel), 'utf8');
  }

  /** 路径合法且落在仓库内时返回绝对路径，否则 null；不检查存在性 */
  resolveInside(rel: string): string | null {
    return insidePath(this.root, rel);
  }

  /**
   * 把请求里的路径解析成安全的绝对路径：
   * 只允许仓库内、.md、不带 ..、不以 . 开头的段。返回 null 表示拒绝或不存在。
   */
  async safePath(rel: string): Promise<string | null> {
    if (!rel.endsWith('.md')) return null;
    return this.realInside(rel);
  }

  /** 附件图片：允许常见图片后缀，同样要求仍在根目录下、不是符号链接逃逸 */
  async safeAttachment(name: string): Promise<string | null> {
    if (!/^[\w-][\w.-]*$/.test(name)) return null;
    if (!IMAGE_EXT.has(path.extname(name).toLowerCase())) return null;
    return this.realInside(`attachments/${name}`);
  }

  private async realInside(rel: string): Promise<string | null> {
    const abs = insidePath(this.root, rel);
    if (!abs) return null;
    try {
      const [real, realRoot] = await Promise.all([realpath(abs), realpath(this.root)]);
      if (real !== realRoot && !real.startsWith(`${realRoot}${path.sep}`)) return null;
      return real;
    } catch {
      return null;
    }
  }

  async mtime(rel: string): Promise<number> {
    try {
      return (await stat(path.join(this.root, rel))).mtimeMs;
    } catch {
      return 0;
    }
  }

  /** 监听内容目录，200ms 防抖；回调收到变化的相对路径和事件类型 */
  watchContent(onChange: (file: string, event: 'change' | 'remove') => void): FSWatcher {
    const pending = new Map<string, NodeJS.Timeout>();
    const watcher = watch(this.root, { recursive: true }, (_event, filename) => {
      if (!filename) return;
      const rel = filename.toString().split(path.sep).join('/');
      if (!rel.endsWith('.md') && rel !== 'log.config.yaml') return;
      if (rel.startsWith('.git/') || rel.startsWith('web/') || rel.startsWith('node_modules/'))
        return;
      const prev = pending.get(rel);
      if (prev) clearTimeout(prev);
      pending.set(
        rel,
        setTimeout(async () => {
          pending.delete(rel);
          const exists = await stat(path.join(this.root, rel)).then(
            () => true,
            () => false,
          );
          onChange(rel, exists ? 'change' : 'remove');
        }, 200),
      );
    });
    watcher.on('close', () => {
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    });
    return watcher;
  }
}

export async function listAttachments(root: string): Promise<string[]> {
  try {
    return (await readdir(path.join(root, 'attachments'))).filter((f) => !f.startsWith('.'));
  } catch {
    return [];
  }
}
