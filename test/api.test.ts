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
  const root = await mkdtemp(path.join(tmpdir(), 'hik-log-api-'));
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
    assert.equal(index.learning.roadmaps[0].progress.total, 2);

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
