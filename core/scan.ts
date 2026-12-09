import type { Dirent } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Config, ParsedDoc } from './model.ts';
import { parseDoc } from './parse/doc.ts';

/** 内容目录：Almanac 只看这些，工具代码、模板、附件二进制不算 */
const CONTENT_DIRS = ['daily', 'tasks', 'issues', 'learning', 'reports', 'docs', 'attachments'];

/** 递归列出内容层里的 Markdown，返回相对仓库根的路径 */
export async function listContentFiles(root: string): Promise<string[]> {
  const out: string[] = [];

  async function walk(dir: string) {
    let entries: Dirent<string>[];
    try {
      entries = await readdir(path.join(root, dir), { withFileTypes: true, encoding: 'utf8' });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(rel);
      else if (entry.name.endsWith('.md')) out.push(rel);
    }
  }

  for (const dir of CONTENT_DIRS) await walk(dir);
  for (const name of ['README.md', 'CLAUDE.md']) {
    try {
      await readFile(path.join(root, name));
      out.push(name);
    } catch {
      /* 没有就算了 */
    }
  }
  return out.sort();
}

export async function loadRepo(root: string, config: Config): Promise<ParsedDoc[]> {
  const files = await listContentFiles(root);
  const docs: ParsedDoc[] = [];
  for (const file of files) {
    const md = await readFile(path.join(root, file), 'utf8');
    docs.push(parseDoc(md, file, config));
  }
  return docs;
}
