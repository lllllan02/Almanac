import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startViewer, type Viewer } from '../server/main.ts';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(WEB, 'test/fixtures/repo');

async function withViewer(fn: (viewer: Viewer, root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), 'almanac-api-'));
  await cp(FIXTURE, root, { recursive: true });
  const viewer = await startViewer({ root, port: 0 });
  try {
    await fn(viewer, root);
  } finally {
    await viewer.close();
    await rm(root, { recursive: true, force: true });
  }
}

function doc(viewer: Viewer, p: string) {
  return fetch(`${viewer.url}/api/doc?path=${encodeURIComponent(p)}`);
}

test('api：索引、日期范围和本地文档', async () => {
  await withViewer(async (viewer) => {
    const index = await (await fetch(`${viewer.url}/api/index`)).json();
    assert.equal(index.days.length, 2);
    const day = index.days.find((d: { date: string }) => d.date === '2026-12-01');
    assert.equal(day.tags.done, 2);
    assert.equal(day.tags.work, 3);
    assert.equal(day.tags.study, 1);
    assert.equal(index.tasks[0].id, 'T-001');
    assert.ok(index.learning.notes.length >= 1);

    const days = await (await fetch(`${viewer.url}/api/days?from=2026-12-02&to=2026-12-31`)).json();
    assert.equal(days.days.length, 1);
    assert.equal(days.days[0].date, '2026-12-02');

    const res = await doc(viewer, 'daily/2026/2026-12-01.md');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.exists, true);
    assert.equal(body.kind, 'day');
    assert.equal(body.data.flat.length, 9);
    assert.match(body.data.summary[0].body, /整理后的几句话/);
  });
});

test('api：搜索和问题', async () => {
  await withViewer(async (viewer) => {
    const search = await (await fetch(`${viewer.url}/api/search?q=CMDB`)).json();
    assert.ok(search.results.length >= 1);
    assert.ok(search.results.some((r: { path: string }) => r.path.includes('cmdb')));
    assert.ok(
      search.results.some(
        (r: { path: string; snippet: string }) => r.path.includes('cmdb') && /CMDB/.test(r.snippet),
      ),
    );
    assert.ok(
      search.results.some(
        (r: { path: string; snippet: string }) =>
          r.path.startsWith('daily/') && /CMDB/.test(r.snippet),
      ),
    );

    const problems = await (await fetch(`${viewer.url}/api/problems`)).json();
    assert.ok(problems.problems.some((p: { rule: string }) => p.rule === 'entry-domain'));
    // 附件索引里的非 Markdown 链接不能被补成 .md，否则会误报 link-missing
    assert.ok(
      !problems.problems.some(
        (p: { rule: string; file: string }) =>
          p.rule === 'link-missing' && p.file === 'attachments/README.md',
      ),
    );
  });
});

test('api：路径越界返回 403，目标缺失返回 exists:false', async () => {
  await withViewer(async (viewer) => {
    assert.equal((await doc(viewer, '../../etc/passwd')).status, 403);
    assert.equal((await doc(viewer, 'daily/../CLAUDE.md')).status, 403);
    assert.equal((await doc(viewer, 'daily/2026')).status, 403);
    assert.equal((await doc(viewer, 'learning/notes/nope.md')).status, 200);
    const missing = await (await doc(viewer, 'learning/notes/nope.md')).json();
    assert.equal(missing.exists, false);
  });
});

test('api：跨仓库文档只读，越界 403', async () => {
  await withViewer(async (viewer) => {
    const ok = await doc(viewer, 'demo:docs/x.md');
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.exists, true);
    assert.equal(body.foreign, true);
    assert.match(body.html, /只读的跨仓库文档/);

    assert.equal((await doc(viewer, 'demo:../CLAUDE.md')).status, 403);
    assert.equal((await doc(viewer, 'demo:docs/nope.md')).status, 200);
    assert.equal((await (await doc(viewer, 'demo:docs/nope.md')).json()).exists, false);
    assert.equal((await doc(viewer, 'unknown:docs/x.md')).status, 200);
  });
});

test('api：标记阅读完成后写入 frontmatter，可筛选且可取消', async () => {
  await withViewer(async (viewer, root) => {
    const rel = 'learning/notes/cmdb-boundary.md';
    const file = path.join(root, rel);
    const before = await (await doc(viewer, rel)).json();
    assert.equal(before.meta.read, undefined);
    const res = await fetch(`${viewer.url}/api/read`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: rel, read: true }),
    });
    assert.equal(res.status, 200);
    const text = await readFile(file, 'utf8');
    assert.match(text, /^read: true$/m);
    const index = await (await fetch(`${viewer.url}/api/index`)).json();
    const note = index.learning.notes.find((n: { path: string }) => n.path === rel);
    assert.equal(note.read, true);

    const unread = await fetch(`${viewer.url}/api/read`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: rel, read: false }),
    });
    assert.equal(unread.status, 200);
    assert.doesNotMatch(await readFile(file, 'utf8'), /^read:/m);
  });
});

test('api：勾选任务子任务写回完成日期、父项和状态', async () => {
  await withViewer(async (viewer, root) => {
    const rel = 'tasks/audit.md';
    const file = path.join(root, rel);
    const before = await (await doc(viewer, rel)).json();
    const leaf = before.data.subtasks[2].children[1];
    assert.equal(leaf.text, '导出接口');
    const res = await fetch(`${viewer.url}/api/task/subtask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: rel, line: leaf.line, done: true }),
    });
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.equal(out.status, '已完成');
    assert.deepEqual(out.progress, { done: 4, total: 4 });
    const text = await readFile(file, 'utf8');
    assert.match(text, /- \[x\] 接口开发\n/);
    assert.match(text, /- \[x\] 导出接口 @\d{4}-\d{2}-\d{2}\n/);
    assert.match(text, /^status: 已完成$/m);
    assert.doesNotMatch(text, /^updated: 2026-12-03 11:00:00$/m);

    const after = await (await doc(viewer, rel)).json();
    assert.equal(after.data.progress.done, 4);
    assert.equal(after.data.status, '已完成');

    // 取消勾选会去掉日期、退回父项和状态
    const undo = await fetch(`${viewer.url}/api/task/subtask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: rel, line: leaf.line, done: false }),
    });
    assert.equal(undo.status, 200);
    const undoneText = await readFile(file, 'utf8');
    assert.match(undoneText, /- \[ \] 接口开发\n/);
    assert.match(undoneText, /- \[ \] 导出接口\n/);
    assert.match(undoneText, /^status: 进行中$/m);

    // 非任务路径和父项都拒绝
    const wrongPath = await fetch(`${viewer.url}/api/task/subtask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'daily/2026/2026-12-01.md', line: 1, done: true }),
    });
    assert.equal(wrongPath.status, 400);
    const parentLine = before.data.subtasks[2].line;
    const parent = await fetch(`${viewer.url}/api/task/subtask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: rel, line: parentLine, done: true }),
    });
    assert.equal(parent.status, 400);
  });
});

test('api：附件图片和静态文件', async () => {
  await withViewer(async (viewer) => {
    const image = await fetch(`${viewer.url}/attachments/2026-11-25-flow.png`);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');

    assert.equal((await fetch(`${viewer.url}/attachments/README.md`)).status, 404);
    assert.equal((await fetch(`${viewer.url}/attachments/%2e%2e%2fCLAUDE.md`)).status, 404);

    const home = await fetch(`${viewer.url}/`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /id="root"/);
    assert.equal((await fetch(`${viewer.url}/..%2fserver.mjs`)).status, 403);
  });
});

test('api：改文件后 SSE 推送新版本', async () => {
  await withViewer(async (viewer, root) => {
    const controller = new AbortController();
    const res = await fetch(`${viewer.url}/api/events`, { signal: controller.signal });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
    const reader = res.body?.getReader();
    assert.ok(reader);

    const decoder = new TextDecoder();
    let buffer = '';
    const first = await reader.read();
    buffer += decoder.decode(first.value, { stream: true });
    assert.match(buffer, /retry: 1000/);

    const before = viewer.store.rev;
    const day = path.join(root, 'daily/2026/2026-12-02.md');
    await writeFile(day, `${await readFile(day, 'utf8')}\n- 16:00 #work #done 新记一条\n`, 'utf8');

    // 只等一次：超时的 read 会一直挂着，下一轮再发 read 会等下一个分片，把这次的数据丢掉
    const chunk = await Promise.race([
      reader.read(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
    ]);
    controller.abort();
    assert.ok(chunk?.value, '没有收到 SSE 推送');
    buffer += decoder.decode(chunk.value, { stream: true });
    const payload = buffer.slice(buffer.indexOf('event: change'));
    assert.match(payload, /^event: change\ndata: \{/);
    assert.match(payload, /"path":"daily\/2026\/2026-12-02\.md"/);
    assert.notEqual(viewer.store.rev, before);
    assert.equal(viewer.store.days().find((d) => d.date === '2026-12-02')?.flat.length, 3);
  });
});

test('api：同一批新建的多个文件都进索引，不用重启', async () => {
  await withViewer(async (viewer, root) => {
    // 新建笔记和问题经常连着写，200ms 的防抖窗口里会有多条变化
    await Promise.all([
      writeFile(
        path.join(root, 'issues/2026-12-09-probe.md'),
        '---\ntitle: 同批新建的问题\ntype: issue\nstatus: 进行中\ncreated: 2026-12-09 10:00:00\nupdated: 2026-12-09 10:00:00\ntags: []\n---\n\n## 现象\n\n探针。\n',
        'utf8',
      ),
      writeFile(
        path.join(root, 'learning/notes/probe.md'),
        '---\ntitle: 同批新建的笔记\ntype: note\ncreated: 2026-12-09 10:00:00\nupdated: 2026-12-09 10:00:00\ntags: []\n---\n\n## 一句话\n\n探针。\n',
        'utf8',
      ),
    ]);

    const issuePath = 'issues/2026-12-09-probe.md';
    const notePath = 'learning/notes/probe.md';
    const deadline = Date.now() + 8000;
    let index = await (await fetch(`${viewer.url}/api/index`)).json();
    while (
      Date.now() < deadline &&
      !(viewer.store.docs.has(issuePath) && viewer.store.docs.has(notePath))
    ) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      index = await (await fetch(`${viewer.url}/api/index`)).json();
    }

    assert.ok(
      index.issues.some((i: { path: string }) => i.path === issuePath),
      '新建的问题没有进索引',
    );
    assert.ok(
      index.learning.notes.some((n: { path: string }) => n.path === notePath),
      '新建的笔记没有进索引',
    );
    assert.equal((await (await doc(viewer, issuePath)).json()).exists, true);
    assert.equal((await (await doc(viewer, notePath)).json()).exists, true);
  });
});

test('api：新增、更新、删除学习笔记的批注', async () => {
  await withViewer(async (viewer, root) => {
    const file = path.join(root, 'learning/notes/cmdb-boundary.md');
    const post = (body: Record<string, unknown>) =>
      fetch(`${viewer.url}/api/annotations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    const added = await post({
      path: 'learning/notes/cmdb-boundary.md',
      op: 'add',
      quote: '是否描述配置',
      note: '这句的判断标准是什么？',
      before: '边界在于',
      after: '。',
    });
    assert.equal(added.status, 200);
    const { id } = (await added.json()) as { id: string };
    assert.equal(id, '1');

    let text = await readFile(file, 'utf8');
    assert.match(text, /==是否描述配置==\[\^1\]/);
    assert.match(text, /\[\^1\]: 这句的判断标准是什么？/);

    const docBody = await (await doc(viewer, 'learning/notes/cmdb-boundary.md')).json();
    assert.match(docBody.html, /<mark class="annot-mark" data-note="1">/);
    assert.match(docBody.html, /class="annot-ref" data-note="1"/);

    const updated = await post({
      path: 'learning/notes/cmdb-boundary.md',
      op: 'update',
      id,
      note: '改成新的说明',
    });
    assert.equal(updated.status, 200);
    text = await readFile(file, 'utf8');
    assert.match(text, /\[\^1\]: 改成新的说明/);

    const removed = await post({
      path: 'learning/notes/cmdb-boundary.md',
      op: 'remove',
      id,
    });
    assert.equal(removed.status, 200);
    text = await readFile(file, 'utf8');
    assert.doesNotMatch(text, /\[\^1\]/);
    assert.match(text, /边界在于是否描述配置。/);
  });
});

test('api：批注只写 learning/ 下的文档', async () => {
  await withViewer(async (viewer) => {
    const res = await fetch(`${viewer.url}/api/annotations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        path: 'daily/2026/2026-12-01.md',
        op: 'add',
        quote: 'x',
        note: 'y',
      }),
    });
    assert.equal(res.status, 403);
  });
});

test('api：网页新建、改字段、子任务增删改、软删除与并发冲突', async () => {
  await withViewer(async (viewer, root) => {
    const post = (url: string, body: unknown) =>
      fetch(`${viewer.url}${url}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    // 新建
    const created = await post('/api/task', {
      op: 'create',
      title: '网页新任务',
      project: '培训',
      due: '2027-01-20',
      background: '测试背景',
    });
    assert.equal(created.status, 200);
    const createdOut = await created.json();
    assert.equal(createdOut.id, 'T-002');
    assert.equal(createdOut.path.startsWith('tasks/'), true);
    const rel = createdOut.path;
    const file = path.join(root, rel);
    assert.match(await readFile(file, 'utf8'), /^id: T-002$/m);
    assert.match(await readFile(file, 'utf8'), /^title: 网页新任务$/m);

    const before = await (await doc(viewer, rel)).json();
    assert.ok(before.hash);

    // 改字段，带正确 base
    const updated = await post('/api/task', {
      op: 'update',
      path: rel,
      base: before.hash,
      fields: { title: '改名任务', status: '进行中', background: '新背景' },
    });
    assert.equal(updated.status, 200);
    assert.match(await readFile(file, 'utf8'), /^title: 改名任务$/m);
    assert.match(await readFile(file, 'utf8'), /^status: 进行中$/m);

    // 拿旧 base 再写：409
    const stale = await post('/api/task', {
      op: 'update',
      path: rel,
      base: before.hash,
      fields: { status: '已完成' },
    });
    assert.equal(stale.status, 409);

    // 加子任务、再加子项、改名、删除
    let cur = await (await doc(viewer, rel)).json();
    let res = await post('/api/task/subtask', {
      action: 'add',
      path: rel,
      base: cur.hash,
      text: '第一项',
    });
    assert.equal(res.status, 200);
    cur = await (await doc(viewer, rel)).json();
    const rootLine = cur.data.subtasks[0].line;
    res = await post('/api/task/subtask', {
      action: 'add',
      path: rel,
      base: cur.hash,
      parentLine: rootLine,
      text: '子项',
    });
    assert.equal(res.status, 200);
    cur = await (await doc(viewer, rel)).json();
    assert.equal(cur.data.subtasks[0].children[0].text, '子项');
    const childLine = cur.data.subtasks[0].children[0].line;
    res = await post('/api/task/subtask', {
      action: 'edit',
      path: rel,
      base: cur.hash,
      line: childLine,
      text: '子项改名',
    });
    assert.equal(res.status, 200);
    cur = await (await doc(viewer, rel)).json();
    res = await post('/api/task/subtask', {
      action: 'delete',
      path: rel,
      base: cur.hash,
      line: cur.data.subtasks[0].children[0].line,
    });
    assert.equal(res.status, 200);
    cur = await (await doc(viewer, rel)).json();
    assert.equal(cur.data.subtasks[0].children.length, 0);

    // 软删除必须写原因，然后可从索引和文档读到 deleted
    const noReason = await post('/api/task', {
      op: 'delete',
      path: rel,
      base: cur.hash,
      reason: '',
    });
    assert.equal(noReason.status, 400);
    res = await post('/api/task', {
      op: 'delete',
      path: rel,
      base: cur.hash,
      reason: '不再需要',
    });
    assert.equal(res.status, 200);
    const deletedOut = await res.json();
    const index = await (await fetch(`${viewer.url}/api/index`)).json();
    const summary = index.tasks.find((t: { path: string }) => t.path === rel);
    assert.equal(summary.deleted, true);
    assert.equal(summary.deletedReason, '不再需要');

    res = await post('/api/task', { op: 'restore', path: rel, base: deletedOut.hash });
    assert.equal(res.status, 200);
    const restored = await (await doc(viewer, rel)).json();
    assert.equal(restored.data.deleted, false);
  });
});

test('api：子任务软删除/恢复与任务硬删除', async () => {
  await withViewer(async (viewer, root) => {
    const post = (url: string, body: unknown) =>
      fetch(`${viewer.url}${url}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const rel = 'tasks/audit.md';
    const file = path.join(root, rel);
    let cur = await (await doc(viewer, rel)).json();
    const leaf = cur.data.subtasks[2].children[1];
    let res = await post('/api/task/subtask', {
      action: 'softDelete',
      path: rel,
      base: cur.hash,
      line: leaf.line,
    });
    assert.equal(res.status, 200);
    const text = await readFile(file, 'utf8');
    assert.match(text, /- \[-\] 导出接口 @\d{4}-\d{2}-\d{2}/);
    cur = await (await doc(viewer, rel)).json();
    assert.equal(cur.data.subtasks[2].children[1].deleted, true);
    assert.equal(cur.data.progress.total, 3);
    assert.equal(cur.data.status, '已完成');

    res = await post('/api/task/subtask', {
      action: 'restore',
      path: rel,
      base: cur.hash,
      line: cur.data.subtasks[2].children[1].line,
    });
    assert.equal(res.status, 200);
    cur = await (await doc(viewer, rel)).json();
    assert.equal(cur.data.subtasks[2].children[1].deleted, false);
    assert.equal(cur.data.progress.total, 4);
    assert.equal(cur.data.status, '进行中');

    const stale = await post('/api/task', {
      op: 'hardDelete',
      path: rel,
      base: 'stale',
    });
    assert.equal(stale.status, 409);
    res = await post('/api/task', { op: 'hardDelete', path: rel, base: cur.hash });
    assert.equal(res.status, 200);
    await assert.rejects(readFile(file, 'utf8'));
    const index = await (await fetch(`${viewer.url}/api/index`)).json();
    assert.equal(
      index.tasks.some((t: { path: string }) => t.path === rel),
      false,
    );
    assert.equal((await (await doc(viewer, rel)).json()).exists, false);
  });
});
