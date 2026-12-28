/**
 * 阅读标识的源文件操作：在所有文档的 frontmatter 里写入 / 移除 `read: true`。
 *
 * 只做字符串层面的修改，不重排其他字段、不改正文；调用方负责读写文件。
 */

const FRONT_MATTER = /^---(\r?\n)([\s\S]*?)(\r?\n)---([ \t]*(?:\r?\n|$))/;

export function hasReadMark(md: string): boolean {
  const m = md.match(FRONT_MATTER);
  if (!m) return false;
  return /^read[ \t]*:[ \t]*true[ \t]*$/m.test(m[2]);
}

export function setReadMark(md: string, read: boolean): string {
  const m = md.match(FRONT_MATTER);
  if (!m) {
    if (!read) return md;
    return `---\nread: true\n---\n${md}`;
  }
  const nl = m[1];
  const lines = m[2].split(/\r?\n/).filter((line) => !/^read[ \t]*:/.test(line));
  if (read) lines.push('read: true');
  if (!lines.length) return md.slice(m[0].length);
  const inside = lines.join(nl);
  const next = `---${nl}${inside}${nl}---${m[4]}`;
  return next + md.slice(m[0].length);
}
