import assert from 'node:assert/strict';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { AiEvent } from '../core/ai.ts';
import {
  type AiProvider,
  modelKey,
  normalizeMessages,
  OpenCodeProvider,
  parseModelKey,
} from '../server/ai.ts';
import { FakeAiProvider } from '../server/ai-fake.ts';
import { startViewer, type Viewer } from '../server/main.ts';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(WEB, 'test/fixtures/repo');

async function withViewer(
  ai: AiProvider | false,
  fn: (viewer: Viewer, root: string) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), 'almanac-ai-'));
  await cp(FIXTURE, root, { recursive: true });
  const viewer = await startViewer({ root, port: 0, ai });
  try {
    await fn(viewer, root);
  } finally {
    await viewer.close();
    await rm(root, { recursive: true, force: true });
  }
}

/** 读 SSE 直到收到满足条件的 ai 事件 */
async function readAiEvents(
  url: string,
  match: (event: AiEvent) => boolean,
  timeoutMs = 3000,
): Promise<AiEvent[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const res = await fetch(url, { signal: ctrl.signal });
  assert.equal(res.status, 200);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const events: AiEvent[] = [];
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut = buffer.indexOf('\n\n');
      while (cut >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        cut = buffer.indexOf('\n\n');
        if (!block.includes('event: ai')) continue;
        const data = block
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim())
          .join('');
        const event = JSON.parse(data) as AiEvent;
        events.push(event);
        if (match(event)) {
          ctrl.abort();
          return events;
        }
      }
    }
  } catch {
    // 超时或主动 abort：返回已收到的事件，由调用方判断
  } finally {
    clearTimeout(timer);
  }
  return events;
}

async function post(url: string, body: unknown, method = 'POST') {
  return fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('ai：状态、创建会话并流式收到回答', async () => {
  const ai = new FakeAiProvider({ cwd: '/tmp/content' });
  await withViewer(ai, async (viewer) => {
    const status = await (await fetch(`${viewer.url}/api/ai/status`)).json();
    assert.equal(status.available, true);
    assert.equal(status.provider, 'fake');
    assert.equal(status.cwd, '/tmp/content');
    assert.ok(status.models.length >= 1);

    const created = await (
      await post(`${viewer.url}/api/ai/session`, { permissions: 'ask' })
    ).json();
    assert.ok(created.id);
    const sid = created.id as string;

    const eventsPromise = readAiEvents(
      `${viewer.url}/api/ai/events`,
      (e) => e.type === 'execution' && e.sessionID === sid && e.state === 'succeeded',
    );
    // 稍等 SSE 连上再发问题
    await new Promise((r) => setTimeout(r, 50));
    const promptRes = await post(`${viewer.url}/api/ai/session/${sid}/prompt`, {
      text: '总结一下',
      context: { path: 'learning/notes/foo.md', title: '示例笔记' },
    });
    assert.equal(promptRes.status, 200);
    const events = await eventsPromise;
    const text = events
      .filter(
        (e): e is Extract<AiEvent, { type: 'text' }> => e.type === 'text' && e.sessionID === sid,
      )
      .map((e) => e.delta)
      .join('');
    assert.match(text, /假助手/);
    const reasoning = events.filter((e) => e.type === 'reasoning' && e.sessionID === sid);
    assert.ok(reasoning.length >= 1);

    const messages = await (await fetch(`${viewer.url}/api/ai/session/${sid}/messages`)).json();
    assert.equal(messages.messages.length, 2);
    assert.equal(messages.messages[0].role, 'user');
    assert.equal(messages.messages[1].role, 'assistant');
    assert.match(messages.messages[1].text, /示例笔记/);

    // 助手回复按站点 Markdown 渲染
    const rendered = await (
      await post(`${viewer.url}/api/ai/session/${sid}/render`, { text: '**加粗**' })
    ).json();
    assert.match(rendered.html, /<strong>加粗<\/strong>/);
  });
});

test('ai：需要写文件时弹出权限请求，批准后继续', async () => {
  const ai = new FakeAiProvider();
  await withViewer(ai, async (viewer) => {
    const sid = ((await (await post(`${viewer.url}/api/ai/session`, { permissions: 'ask' })).json())
      .id ?? '') as string;
    const eventsPromise = readAiEvents(
      `${viewer.url}/api/ai/events`,
      (e) => e.type === 'permission' && e.sessionID === sid,
    );
    await new Promise((r) => setTimeout(r, 50));
    await post(`${viewer.url}/api/ai/session/${sid}/prompt`, {
      text: '帮我改一下这个文件',
      context: { path: 'daily/2026/2026-12-01.md' },
    });
    const events = await eventsPromise;
    const permission = events.find(
      (e): e is Extract<AiEvent, { type: 'permission' }> => e.type === 'permission',
    );
    assert.ok(permission);
    assert.equal(permission.permission.action, 'edit');
    assert.deepEqual(permission.permission.resources, ['daily/2026/2026-12-01.md']);
    assert.ok(events.some((e) => e.type === 'tool' && e.id));

    const replyRes = await post(`${viewer.url}/api/ai/session/${sid}/permission`, {
      requestID: permission.permission.id,
      decision: 'once',
    });
    assert.equal(replyRes.status, 200);
    assert.equal(
      (await post(`${viewer.url}/api/ai/session/${sid}/permission`, { decision: 'once' })).status,
      400,
    );
    // 回复已处理：再回一次是 502
    const again = await post(`${viewer.url}/api/ai/session/${sid}/permission`, {
      requestID: permission.permission.id,
      decision: 'reject',
    });
    assert.equal(again.status, 502);

    // 拒绝路径也能跑通
    const sid2 = ((
      await (await post(`${viewer.url}/api/ai/session`, { permissions: 'ask' })).json()
    ).id ?? '') as string;
    const ask2 = readAiEvents(
      `${viewer.url}/api/ai/events`,
      (e) => e.type === 'permission' && e.sessionID === sid2,
    );
    await new Promise((r) => setTimeout(r, 50));
    await post(`${viewer.url}/api/ai/session/${sid2}/prompt`, { text: '运行一个命令' });
    const second = await ask2;
    const perm2 = second.find((e) => e.type === 'permission');
    assert.ok(perm2 && perm2.type === 'permission');
    await post(`${viewer.url}/api/ai/session/${sid2}/permission`, {
      requestID: perm2.permission.id,
      decision: 'reject',
    });
    const done = await readAiEvents(
      `${viewer.url}/api/ai/events`,
      (e) => e.type === 'execution' && e.sessionID === sid2 && e.state === 'succeeded',
    );
    const msgs = (await (await fetch(`${viewer.url}/api/ai/session/${sid2}/messages`)).json())
      .messages;
    assert.match(msgs.at(-1).text, /不改了/);
    void done;
  });
});

test('ai：关闭助手时返回 503，空问题返回 400', async () => {
  await withViewer(false, async (viewer) => {
    assert.equal((await fetch(`${viewer.url}/api/ai/status`)).status, 503);
    assert.equal((await post(`${viewer.url}/api/ai/session`, { permissions: 'ask' })).status, 503);
  });
  const ai = new FakeAiProvider();
  await withViewer(ai, async (viewer) => {
    const sid = ((await (await post(`${viewer.url}/api/ai/session`, { permissions: 'ask' })).json())
      .id ?? '') as string;
    assert.equal(
      (await post(`${viewer.url}/api/ai/session/${sid}/prompt`, { text: '  ' })).status,
      400,
    );
    assert.equal(
      (await fetch(`${viewer.url}/api/ai/session/${sid}`, { method: 'DELETE' })).status,
      200,
    );
    assert.equal((await fetch(`${viewer.url}/api/ai/session/${sid}/messages`)).status, 200);
  });
});

test('ai：消息归一化、模型键和上下文前缀', async () => {
  assert.deepEqual(parseModelKey('my-relay/Lanz-Medium'), {
    providerID: 'my-relay',
    id: 'Lanz-Medium',
  });
  assert.deepEqual(parseModelKey('a/b/c'), { providerID: 'a', id: 'b/c' });
  assert.equal(parseModelKey('nope'), null);
  assert.equal(modelKey({ providerID: 'p', id: 'm' }), 'p/m');

  // OpenCode 按新到旧返回，回答里的文本 / 思考 / 工具要合并到一条助手消息里
  const messages = normalizeMessages([
    { id: 'm3', type: 'idle' },
    {
      id: 'm2',
      type: 'assistant',
      content: [
        { type: 'reasoning', text: '先看看' },
        {
          type: 'tool',
          id: 't1',
          name: 'read',
          state: {
            status: 'completed',
            content: [{ text: 'a' }, { text: 'b' }],
            input: { path: 'x.md' },
          },
        },
        {
          type: 'tool',
          id: 't2',
          name: 'edit',
          state: { status: 'error', error: { message: '失败' } },
        },
        { type: 'text', text: '答案' },
      ],
    },
    { id: 'm1', type: 'user', text: '问题' },
  ]);
  assert.deepEqual(messages, [
    { id: 'm1', role: 'user', text: '问题' },
    {
      id: 'm2',
      role: 'assistant',
      text: '答案',
      reasoning: '先看看',
      tools: [
        {
          id: 't1',
          name: 'read',
          input: { path: 'x.md' },
          status: 'done',
          output: 'a\nb',
          error: undefined,
        },
        {
          id: 't2',
          name: 'edit',
          input: undefined,
          status: 'error',
          output: undefined,
          error: '失败',
        },
      ],
    },
  ]);
});

/** 一个极简的假 OpenCode HTTP 服务：只实现适配器用到的接口，记录收到的请求 */
async function startFakeOpenCode(): Promise<{
  server: Server;
  url: string;
  seen: { method: string; path: string; body: Record<string, unknown> | null }[];
  emit: (event: Record<string, unknown>) => void;
}> {
  const seen: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  const streams = new Set<{ write: (chunk: string) => void }>();
  const server = createServer(async (req, res) => {
    const expectAuth = `Basic ${Buffer.from('opencode:secret').toString('base64')}`;
    if (req.headers.authorization !== expectAuth) {
      res.writeHead(401).end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://x');
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    seen.push({ method: req.method ?? 'GET', path: url.pathname + url.search, body });
    const json = (data: unknown, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    const p = url.pathname;
    if (p === '/api/info') return json({ ok: true });
    if (p === '/api/model') {
      return json({
        data: [
          { id: 'm1', providerID: 'p', name: '模型一', enabled: true },
          { id: 'off', providerID: 'p', name: '停用', enabled: false },
          { id: 'secret', providerID: 'p', apiKey: 'should-not-leak' },
        ],
      });
    }
    if (p === '/api/model/default') return json({ data: { id: 'm1', providerID: 'p' } });
    if (p === '/api/event') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const stream = { write: (chunk: string) => res.write(chunk) };
      streams.add(stream);
      req.on('close', () => streams.delete(stream));
      return;
    }
    if (p === '/api/session' && req.method === 'POST') return json({ data: { id: 'ses_1' } });
    if (p === '/api/session/ses_1' && req.method === 'PATCH') return json({ data: {} });
    if (p === '/api/session/ses_1/model' && req.method === 'POST') return json({ data: {} });
    if (p === '/api/session/ses_1/prompt' && req.method === 'POST') {
      res.writeHead(204).end();
      return;
    }
    if (p === '/api/session/ses_1/interrupt' && req.method === 'POST') {
      res.writeHead(204).end();
      return;
    }
    if (p === '/api/session/ses_1/permission/r1/reply' && req.method === 'POST') {
      res.writeHead(204).end();
      return;
    }
    if (p === '/api/session/ses_1/message') {
      return json({
        data: [
          { id: 'a1', type: 'assistant', content: [{ type: 'text', text: '你好' }] },
          { id: 'u1', type: 'user', text: '问' },
        ],
      });
    }
    if (p === '/api/session/ses_1' && req.method === 'DELETE') {
      res.writeHead(204).end();
      return;
    }
    json({ error: 'not found' }, 404);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    server,
    url: `http://127.0.0.1:${port}`,
    seen,
    emit: (event) => {
      const chunk = `data: ${JSON.stringify(event)}\n\n`;
      for (const stream of streams) stream.write(chunk);
    },
  };
}

test('ai：OpenCode 适配器按协议收发并归一化事件', async () => {
  const fake = await startFakeOpenCode();
  const provider = new OpenCodeProvider({
    cwd: '/tmp/content',
    service: { url: fake.url, password: 'secret' },
    model: 'p/m2',
  });
  try {
    const status = await provider.status();
    assert.equal(status.available, true);
    assert.equal(status.model, 'p/m2');
    // 停用的模型不列出来；只给界面 id / providerID / name，不透传 apiKey 等敏感字段
    assert.deepEqual(
      status.models.map((m) => modelKey(m)),
      ['p/m1', 'p/secret'],
    );
    assert.ok(!JSON.stringify(status).includes('should-not-leak'));

    const events: AiEvent[] = [];
    const unsubscribe = provider.subscribe((e) => events.push(e));

    const sid = await provider.create({ title: '测试', permissions: 'ask' });
    assert.equal(sid, 'ses_1');
    const createReq = fake.seen.find((s) => s.path === '/api/session' && s.method === 'POST');
    assert.ok(createReq?.body);
    assert.deepEqual((createReq.body as { model: unknown }).model, { id: 'm2', providerID: 'p' });
    assert.deepEqual(createReq.body.permissions, [
      { action: 'read', resource: '*', effect: 'allow' },
      { action: '*', resource: '*', effect: 'ask' },
    ]);

    await provider.configure(sid, { permissions: 'allow', model: 'q/m9' });
    const patch = fake.seen.find((s) => s.method === 'PATCH');
    assert.deepEqual(patch?.body?.permissions, [{ action: '*', resource: '*', effect: 'allow' }]);
    const modelReq = fake.seen.find((s) => s.path === '/api/session/ses_1/model');
    assert.deepEqual(modelReq?.body?.model, { id: 'm9', providerID: 'q' });

    await provider.prompt(sid, '这是什么？', {
      path: 'learning/notes/a.md',
      title: '笔记 A',
      selection: '第一行\n第二行',
      route: '#/doc/learning/notes/a.md',
    });
    const promptReq = fake.seen.find((s) => s.path === '/api/session/ses_1/prompt');
    const promptText = String(promptReq?.body?.text ?? '');
    assert.match(promptText, /当前文档：笔记 A（learning\/notes\/a\.md）/);
    assert.match(promptText, /> 第一行\n> 第二行/);
    assert.match(promptText, /这是什么？$/);

    // 等 SSE 连上
    for (let i = 0; i < 20 && !fake.seen.some((s) => s.path === '/api/event'); i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    fake.emit({
      type: 'session.execution.started',
      data: { sessionID: 'ses_1' },
    });
    fake.emit({
      type: 'session.reasoning.delta',
      data: { sessionID: 'ses_1', assistantMessageID: 'a1', delta: '想' },
    });
    fake.emit({
      type: 'session.text.delta',
      data: { sessionID: 'ses_1', assistantMessageID: 'a1', delta: '你好' },
    });
    fake.emit({
      type: 'session.tool.input.started',
      data: { sessionID: 'ses_1', id: 't1', name: 'read' },
    });
    fake.emit({
      type: 'session.tool.called',
      data: { sessionID: 'ses_1', assistantMessageID: 'a1', id: 't1', input: { path: 'a.md' } },
    });
    fake.emit({
      type: 'session.tool.success',
      data: { sessionID: 'ses_1', id: 't1', content: [{ type: 'text', text: '内容' }] },
    });
    fake.emit({
      type: 'permission.asked',
      data: {
        sessionID: 'ses_1',
        id: 'r1',
        action: 'edit',
        resources: ['a.md'],
        message: '要改文件',
      },
    });
    fake.emit({
      type: 'permission.replied',
      data: { sessionID: 'ses_1', requestID: 'r1' },
    });
    fake.emit({ type: 'session.execution.succeeded', data: { sessionID: 'ses_1' } });
    // 别的会话的事件不能混进来
    fake.emit({
      type: 'session.text.delta',
      data: { sessionID: 'other', assistantMessageID: 'x', delta: '噪声' },
    });
    for (let i = 0; i < 30 && events.length < 9; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.deepEqual(
      events.map((e) => e.type),
      [
        'execution',
        'reasoning',
        'text',
        'tool',
        'tool-done',
        'permission',
        'permission-resolved',
        'execution',
        'text',
      ],
    );
    assert.equal(events[0].type === 'execution' && events[0].state, 'started');
    assert.equal(events[3].type === 'tool' && events[3].name, 'read');
    assert.equal(events[4].type === 'tool-done' && events[4].output, '内容');
    assert.equal(events[5].type === 'permission' && events[5].permission.action, 'edit');
    assert.equal(events[8].type === 'text' && events[8].delta, '噪声');

    await provider.replyPermission(sid, 'r1', 'always');
    const reply = fake.seen.find((s) => s.path.endsWith('/permission/r1/reply'));
    assert.equal(reply?.body?.decision, 'always');

    const msgs = await provider.messages(sid);
    assert.deepEqual(
      msgs.map((m) => [m.role, m.text]),
      [
        ['user', '问'],
        ['assistant', '你好'],
      ],
    );

    await provider.closeSession(sid);
    unsubscribe();
    await provider.close();
  } finally {
    await new Promise<void>((resolve) => fake.server.close(() => resolve()));
  }
});

test('ai：OpenCode 服务不可用时状态里带原因', async () => {
  const provider = new OpenCodeProvider({
    cwd: '/tmp/content',
    service: { url: 'http://127.0.0.1:1', password: 'x' },
  });
  const status = await provider.status();
  assert.equal(status.available, false);
  assert.equal(status.provider, 'opencode');
  assert.match(status.reason ?? '', /未启动/);
  await assert.rejects(() => provider.create({ permissions: 'ask' }), /未启动/);
  await provider.close();
});
