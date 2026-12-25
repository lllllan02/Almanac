/** 路径相关的纯函数，浏览器和 Node 共用；不依赖 fs。 */

const DAY_PATH_RE = /^daily\/\d{4}\/(\d{4}-\d{2}-\d{2})\.md$/;
const DAILY_PATH_RE = /^learning\/daily\/(\d{4}-\d{2}-\d{2})\.md$/;
const LEGACY_DAILY_PATH_RE = /^learning\/notes\/practice-(\d{4}-\d{2}-\d{2})\.md$/;

/** 文档路径如果指向某一天的流水，取出日期；其他路径返回 null */
export function dayOfDocPath(path: string): string | null {
  return path.replace(/^\.?\//, '').match(DAY_PATH_RE)?.[1] ?? null;
}

/** 每日学习文件（新目录或旧 practice-*.md）对应的开发日期；其他路径返回 null */
export function dailyDateOfPath(path: string): string | null {
  const file = path.replace(/^\.?\//, '');
  const m = file.match(DAILY_PATH_RE) ?? file.match(LEGACY_DAILY_PATH_RE);
  const date = m?.[1];
  return date && !Number.isNaN(new Date(`${date}T00:00:00`).getTime()) ? date : null;
}

/** 文件名完整匹配每日学习约定且日期有效，才是每日开发学习笔记 */
export function isDailyNotePath(file: string): boolean {
  return dailyDateOfPath(file) !== null;
}

/** 把路径编码进 #/doc/ URL：保留 /，只编码各段里的特殊字符 */
export function encodeDocPath(path: string): string {
  return path
    .replace(/^\.?\//, '')
    .split('/')
    .map(encodeURIComponent)
    .join('/');
}
