/** 每日学习的问题分节：`## 1 标题`、`## 1. 标题`、`## 1、标题` 都算 */
const QUESTION_HEAD_RE = /^\d{1,3}(?:[.、]|\s)\s*(.+)$/;

export function isQuestionHead(head: string): boolean {
  return QUESTION_HEAD_RE.test(head.trim());
}

/** 去掉问题编号，只留问题本身 */
export function questionTitle(head: string): string {
  return head.trim().replace(/^\d{1,3}(?:[.、]|\s)\s*/, '');
}
