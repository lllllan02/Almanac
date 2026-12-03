import { readFile } from 'node:fs/promises';
import type { Problem } from '../model.ts';

/** 基线里同一类问题的标识：文件名 + 规则 + 消息，不含行号（行号会随编辑移动） */
export function problemKey(problem: Pick<Problem, 'file' | 'rule' | 'message'>): string {
  return `${problem.file}\0${problem.rule}\0${problem.message}`;
}

const LINE = /^(.+?):\d+ (?:error|warn) (\S+) (.*)$/;

/** 解析 `log lint` 的文本输出，得到「已知问题 → 出现次数」 */
export function parseBaseline(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of text.split('\n')) {
    const match = LINE.exec(line.trimEnd());
    if (!match) continue;
    const key = problemKey({ file: match[1], rule: match[2], message: match[3] });
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** 按基线里的次数放行旧问题，多出来的同款问题照样报 */
export function filterBaseline(problems: Problem[], baseline: Map<string, number>): Problem[] {
  const used = new Map<string, number>();
  const kept: Problem[] = [];
  for (const problem of problems) {
    const key = problemKey(problem);
    const allowed = baseline.get(key) ?? 0;
    const seen = used.get(key) ?? 0;
    if (seen < allowed) {
      used.set(key, seen + 1);
      continue;
    }
    kept.push(problem);
  }
  return kept;
}

export async function loadBaseline(file: string): Promise<Map<string, number>> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw new Error(`找不到 lint 基线文件：${file}`);
  }
  return parseBaseline(text);
}
