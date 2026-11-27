// 学习路线：按「第 N 步」切成大步骤，步骤里的复选框是知识点节点。
// 只展开当前步骤，后面的步骤保持锁定——浏览器和 node 共用这份解析。

// 去掉公共缩进：步骤里的说明通常跟着列表缩进，交给 markdown 渲染前要先左移
function dedent(text) {
  const lines = String(text).replace(/\s+$/, '').split('\n');
  const ind = lines.filter((l) => l.trim()).map((l) => (l.match(/^\s*/) || [''])[0].length);
  const min = ind.length ? Math.min(...ind) : 0;
  return min ? lines.map((l) => l.slice(min)).join('\n').trim() : lines.join('\n').trim();
}

const STEP_HEAD = /^(?:第\s*(\d+)\s*步|步骤\s*(\d+)|阶段\s*(\d+))\s*[:：、.．\-—]?\s*(.*)$/;

export function parseRoadmap(body) {
  const steps = [];
  const extras = []; // 非步骤的二级小节（附录速查之类）
  let intro = '';
  let step = null;
  let extra = null;
  let fence = false;

  for (const raw of String(body || '').split('\n')) {
    if (/^\s*```/.test(raw)) fence = !fence;
    const head = !fence && raw.match(/^##\s+(.*)$/);
    if (head) {
      const t = head[1].trim();
      const m = t.match(STEP_HEAD);
      if (m) {
        step = { index: Number(m[1] || m[2] || m[3]) || steps.length + 1, title: m[4].trim(), nodes: [], notes: [] };
        steps.push(step);
        extra = null;
      } else {
        extra = { title: t, lines: [] };
        extras.push(extra);
        step = null;
      }
      continue;
    }
    if (step) {
      const n = raw.match(/^(\s*)[-*]\s+\[([ xX-])\]\s+(.*)$/);
      const deep = /^\s{4,}\S/.test(raw);
      if (n && !deep) {
        // 顶格的复选框是知识点：[x] 会了 · [-] 判断过、不学（也算这一步完成）
        const mark = n[2].toLowerCase();
        step.nodes.push({ text: n[3].trim(), done: mark === 'x' || mark === '-', skipped: mark === '-', notes: [], res: [] });
        step.last = step.nodes[step.nodes.length - 1];
      } else if (n && step.last) {
        // 缩进的复选框是这个知识点下的资料：[x] 看过 · [-] 跳过
        const mark = n[2].toLowerCase();
        step.last.res.push({ text: n[3].trim(), done: mark === 'x' || mark === '-', skipped: mark === '-' });
      } else if (step.last && deep) {
        // 其余缩进行是知识点的说明
        step.last.notes.push(raw);
      } else {
        step.notes.push(raw);
      }
    } else if (extra) {
      extra.lines.push(raw);
    } else {
      intro += `${raw}\n`;
    }
  }

  for (const st of steps) for (const n of st.nodes) n.notes = dedent((n.notes || []).join('\n'));
  for (const s of [...steps, ...extras]) {
    if (s.notes) s.notes = dedent(s.notes.join('\n'));
    if (s.lines) s.lines = dedent(s.lines.join('\n'));
  }
  return { intro: intro.trim(), steps, extras };
}

// 步骤状态：整步的节点全部勾完才算完成，完成后才解锁下一步。
//   done 已完成 · current 进行中 · locked 还没轮到 · unplanned 轮到了但还没展开
export function stepStates(steps) {
  let open = true;
  return steps.map((s, i) => {
    const total = s.nodes.length;
    const done = s.nodes.reduce((a, n) => a + (n.done ? 1 : 0), 0);
    const complete = total > 0 && done === total;
    let state;
    if (total === 0) state = open ? 'unplanned' : 'locked';
    else if (complete) state = 'done';
    else state = open ? 'current' : 'locked';
    open = complete;
    return { ...s, order: i + 1, total, done, complete, state };
  });
}

// 进度 = 步骤（大模块）+ 知识点，不数最底层的资料。
//   done/total 是知识点（只有已展开的步骤才有）；stepsDone/stepsTotal 是步骤；
//   steps 给进度条用：每步一段，段内填充 = 这一步知识点的完成比例（锁定、未展开的步骤为空段）。
export function roadmapProgress(states) {
  const total = states.reduce((a, s) => a + s.total, 0);
  const done = states.reduce((a, s) => a + s.done, 0);
  return {
    done,
    total,
    stepsDone: states.filter((s) => s.complete).length,
    stepsTotal: states.length,
    steps: states.map((s) => ({ done: s.done, total: s.total, state: s.state })),
  };
}

export const STEP_LABEL = {
  done: '已完成', current: '进行中', locked: '未解锁', unplanned: '待展开',
};
