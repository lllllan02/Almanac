import { docTitle, list, parseFrontMatter, str } from '../frontmatter.ts';
import { linksOf } from '../links.ts';
import type { Config, Knowledge, Roadmap, RoadmapStep } from '../model.ts';

const STEP_HEAD = /^(?:第\s*(\d+)\s*步|步骤\s*(\d+)|阶段\s*(\d+))\s*[:：、.．\-—]?\s*(.*)$/;
const CHECK_RE = /^(\s*)[-*]\s+\[([ xX-])\]\s+(.*)$/;

/** 步骤说明按模板写成 `> 范围：…`，渲染前去掉引用块标记 */
function unquote(text: string): string {
  return text
    .split('\n')
    .map((l) => l.replace(/^\s*>\s?/, ''))
    .join('\n');
}

function dedent(text: string): string {
  const lines = String(text).replace(/\s+$/, '').split('\n');
  const indents = lines.filter((l) => l.trim()).map((l) => (l.match(/^\s*/) ?? [''])[0].length);
  const min = indents.length ? Math.min(...indents) : 0;
  return min
    ? lines
        .map((l) => l.slice(min))
        .join('\n')
        .trim()
    : lines.join('\n').trim();
}

type StepDraft = Omit<RoadmapStep, 'state' | 'total' | 'done' | 'complete' | 'order'> & {
  notesRaw: string[];
};
type KnowledgeDraft = Knowledge & { _noteLines?: string[] };

export function stepStates(steps: StepDraft[]): RoadmapStep[] {
  let open = true;
  return steps.map((s, i) => {
    const total = s.nodes.length;
    const done = s.nodes.filter((n) => n.done).length;
    const complete = total > 0 && done === total;
    let state: RoadmapStep['state'];
    if (total === 0) state = open ? 'unplanned' : 'locked';
    else if (complete) state = 'done';
    else state = open ? 'current' : 'locked';
    open = complete;
    return { ...s, order: i + 1, total, done, complete, state } as RoadmapStep;
  });
}

export function parseRoadmap(md: string, filePath: string, config: Config): Roadmap {
  const { meta, body, bodyLine } = parseFrontMatter(md);
  const lines = body.split('\n');
  const draft: StepDraft[] = [];
  const extras: { title: string; body: string; lines: string[] }[] = [];
  let intro = '';
  let step: StepDraft | null = null;
  let extra: (typeof extras)[number] | null = null;
  let last: KnowledgeDraft | null = null;
  const noteLines = new Map<KnowledgeDraft, string[]>();
  let fence = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (/^\s*(```|~~~)/.test(raw)) fence = !fence;
    const head = !fence && raw.match(/^##\s+(.*)$/);
    if (head) {
      const t = head[1].trim();
      const m = t.match(STEP_HEAD);
      if (m) {
        step = {
          index: Number(m[1] ?? m[2] ?? m[3]) || draft.length + 1,
          title: m[4].trim(),
          nodes: [],
          notes: '',
          line: bodyLine + i,
          notesRaw: [],
        };
        draft.push(step);
        extra = null;
        last = null;
      } else {
        extra = { title: t, body: '', lines: [] };
        extras.push(extra);
        step = null;
        last = null;
      }
      continue;
    }
    if (step) {
      const n = raw.match(CHECK_RE);
      const deep = /^\s{4,}\S/.test(raw);
      if (n && !deep) {
        const mark = n[2].toLowerCase();
        last = {
          text: n[3].trim(),
          done: mark === 'x' || mark === '-',
          skipped: mark === '-',
          notes: '',
          resources: [],
          line: bodyLine + i,
        };
        step.nodes.push(last);
      } else if (n && last) {
        const mark = n[2].toLowerCase();
        last.resources.push({
          text: n[3].trim(),
          done: mark === 'x' || mark === '-',
          skipped: mark === '-',
        });
      } else if (last && deep) {
        noteLines.set(last, [...(noteLines.get(last) ?? []), raw]);
      } else {
        step.notesRaw.push(raw);
      }
    } else if (extra) {
      extra.lines.push(raw);
    } else {
      intro += `${raw}\n`;
    }
  }

  for (const s of draft) {
    for (const n of s.nodes) n.notes = dedent((noteLines.get(n) ?? []).join('\n'));
    s.notes = dedent(unquote(s.notesRaw.join('\n')));
  }
  const steps = stepStates(draft);

  const total = steps.reduce((a, s) => a + s.total, 0);
  const done = steps.reduce((a, s) => a + s.done, 0);

  return {
    kind: 'roadmap',
    path: filePath,
    title: docTitle(meta, body, filePath),
    created: str(meta, 'created'),
    updated: str(meta, 'updated'),
    tags: list(meta, 'tags'),
    intro: intro.trim(),
    steps,
    extras: extras.map((e) => ({ title: e.title, body: dedent(e.lines.join('\n')) })),
    progress: {
      done,
      total,
      stepsDone: steps.filter((s) => s.complete).length,
      stepsTotal: steps.length,
      steps: steps.map((s) => ({ done: s.done, total: s.total, state: s.state })),
    },
    links: linksOf(body, config, bodyLine),
    frontmatter: meta,
    body,
  };
}
