/** 按 `## ` 二级标题切正文，保留每节在文件里的起始行号。 */
export interface Section {
  name: string;
  heading: string;
  /** 标题所在行（1 开始） */
  line: number;
  body: string;
  lines: string[];
}

export function sectionsOf(body: string, baseLine = 1): Section[] {
  const lines = String(body ?? '').split('\n');
  const out: Section[] = [];
  let cur: Section | null = null;
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (/^\s*(```|~~~)/.test(raw)) fence = !fence;
    const head = !fence && raw.match(/^##\s+(.*)$/);
    if (head) {
      cur = { name: head[1].trim(), heading: raw.trim(), line: baseLine + i, body: '', lines: [] };
      out.push(cur);
      continue;
    }
    if (cur) {
      cur.lines.push(raw);
      cur.body = cur.lines.join('\n');
    }
  }
  for (const s of out) s.body = s.body.trim();
  return out;
}

/** 取某一节；不存在时返回空节，line 指向正文开头。 */
export function sectionOf(body: string, name: string, baseLine = 1): Section {
  return (
    sectionsOf(body, baseLine).find((s) => s.name === name) ?? {
      name,
      heading: '',
      line: baseLine,
      body: '',
      lines: [],
    }
  );
}
