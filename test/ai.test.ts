import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { AiEvent } from '../core/ai.ts';
import {
  AcpProvider,
  type AiProvider,
  formatPrompt,
  modelKey,
  parseCommand,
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

test('ai：会话历史落盘，刷新或重启服务后仍能查看', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'almanac-ai-history-'));
  await cp(FIXTURE, root, { recursive: true });
  const historyPath = path.join(root, '..', `${path.basename(root)}.history.json`);
  const ai = new FakeAiProvider({ cwd: '/tmp/content' });
  const first = await startViewer({ root, port: 0, ai, historyPath });
  let sid = '';
  try {
    const created = await (
      await post(`${first.url}/api/ai/session`, { permissions: 'ask' })
    ).json();
    sid = created.id as string;
    const done = readAiEvents(
      `${first.url}/api/ai/events`,
      (e) => e.type === 'execution' && e.sessionID === sid && e.state === 'succeeded',
      5000,
    );
    await new Promise((r) => setTimeout(r, 50));
    await post(`${first.url}/api/ai/session/${sid}/prompt`, {
      text: '第一问：这份文档讲了什么',
      quote: { text: '引用原文', path: 'learning/notes/foo.md', title: '示例笔记' },
    });
    await done;
    await new Promise((r) => setTimeout(r, 100));
    const list = await (await fetch(`${first.url}/api/ai/sessions`)).json();
    assert.equal(list.sessions.length, 1);
    assert.match(list.sessions[0].title, /第一问/);
    assert.ok(list.sessions[0].messageCount >= 2);
    const messages = await (await fetch(`${first.url}/api/ai/session/${sid}/messages`)).json();
    assert.equal(messages.live, true);
    assert.equal(messages.messages[0].quotes[0].text, '引用原文');
  } finally {
    await first.close();
  }

  const second = await startViewer({
    root,
    port: 0,
    ai: new FakeAiProvider({ cwd: '/tmp/content' }),
    historyPath,
  });
  try {
    const list = await (await fetch(`${second.url}/api/ai/sessions`)).json();
    assert.equal(list.sessions.length, 1);
    assert.equal(list.sessions[0].id, sid);
    const messages = await (await fetch(`${second.url}/api/ai/session/${sid}/messages`)).json();
    assert.equal(messages.live, false);
    assert.equal(messages.resumable, true);
    assert.equal(messages.messages.length >= 2, true);
    assert.equal(messages.messages[0].quotes[0].title, '示例笔记');
    assert.match(messages.messages[1].text, /假助手的回答/);
    // 重启后继续提问：自动把历史会话接回来，旧消息还在，新回答追加在后面
    const done = readAiEvents(
      `${second.url}/api/ai/events`,
      (e) => e.type === 'execution' && e.sessionID === sid && e.state === 'succeeded',
      5000,
    );
    await new Promise((r) => setTimeout(r, 50));
    const res = await post(`${second.url}/api/ai/session/${sid}/prompt`, {
      text: '重启后的第二问',
    });
    assert.equal(res.status, 200);
    await done;
    const after = await (await fetch(`${second.url}/api/ai/session/${sid}/messages`)).json();
    assert.equal(after.live, true);
    assert.ok(after.messages.length >= 4);
    assert.equal(after.messages[0].quotes[0].title, '示例笔记');
    assert.match(after.messages[after.messages.length - 1].text, /重启后的第二问/);
  } finally {
    await second.close();
    await rm(root, { recursive: true, force: true });
    await rm(historyPath, { force: true });
  }
});

test('ai：一次提问可以带多条引用，历史里完整保留', async () => {
  const ai = new FakeAiProvider({ cwd: '/tmp/content' });
  await withViewer(ai, async (viewer) => {
    const created = await (
      await post(`${viewer.url}/api/ai/session`, { permissions: 'allow' })
    ).json();
    const sid = created.id as string;
    const done = readAiEvents(
      `${viewer.url}/api/ai/events`,
      (e) => e.type === 'execution' && e.sessionID === sid && e.state === 'succeeded',
      5000,
    );
    await new Promise((r) => setTimeout(r, 50));
    const res = await post(`${viewer.url}/api/ai/session/${sid}/prompt`, {
      text: '对比这两段',
      quotes: [
        { text: '第一段引用', path: 'learning/notes/foo.md', title: '笔记' },
        { text: '第二段引用', title: '助手回复' },
      ],
    });
    assert.equal(res.status, 200);
    await done;
    const messages = await (
      await fetch(`${viewer.url}/api/ai/session/${sid}/messages`)
    ).json();
    assert.equal(messages.messages[0].quotes.length, 2);
    assert.equal(messages.messages[0].quotes[0].text, '第一段引用');
    assert.equal(messages.messages[0].quotes[1].text, '第二段引用');
    await new Promise((r) => setTimeout(r, 100));
    const archived = await ai.messages(sid);
    assert.equal(archived[0].quotes?.length, 2);
  });
});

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

test('ai：模型键、上下文前缀和命令解析', async () => {
  assert.deepEqual(parseModelKey('my-relay/Lanz-Medium'), {
    providerID: 'my-relay',
    id: 'Lanz-Medium',
  });
  assert.deepEqual(parseModelKey('a/b/c'), { providerID: 'a', id: 'b/c' });
  assert.equal(parseModelKey('nope'), null);
  assert.equal(modelKey({ providerID: 'p', id: 'm' }), 'p/m');
  assert.equal(modelKey({ providerID: '', id: 'm', value: 'claude-sonnet' }), 'claude-sonnet');
  assert.deepEqual(parseCommand('opencode acp'), ['opencode', 'acp']);
  assert.deepEqual(parseCommand(`"my agent" '--x y' acp`), ['my agent', '--x y', 'acp']);

  const prompt = formatPrompt('这是什么？', {
    path: 'learning/notes/a.md',
    title: '笔记 A',
    selection: '第一行\n第二行',
    route: '#/doc/learning/notes/a.md',
  });
  assert.match(prompt, /当前文档：笔记 A（learning\/notes\/a\.md）/);
  assert.match(prompt, /> 第一行\n> 第二行/);
  assert.match(prompt, /这是什么？$/);
  assert.equal(formatPrompt('普通问题'), '普通问题');
  const withImage = formatPrompt('看看这张图', { path: 'docs/links.md' }, [
    {
      text: '',
      image: { src: '/attachments/2026-11-25-flow.png', alt: '图', path: 'attachments/2026-11-25-flow.png' },
    },
    { text: '第二张图', image: { src: '/attachments/other.png', alt: '图二', path: 'attachments/other.png' } },
  ]);
  assert.match(withImage, /用户引用的图片：attachments\/2026-11-25-flow\.png（图）/);
  assert.match(withImage, /用户引用的图片：attachments\/other\.png（图二）/);
  assert.match(withImage, /看看这张图$/);
});

const FAKE_AGENT = path.join(WEB, 'test/fixtures/fake-acp-agent.mjs');

/** 起一个假 ACP agent 的 provider；FAKE_ACP_LOG 记下 agent 收到的消息 */
async function startAcp(options: { model?: string; stallMs?: number } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'almanac-acp-'));
  const logFile = path.join(dir, 'log.jsonl');
  const provider = new AcpProvider({
    cwd: dir,
    command: `${process.execPath} ${FAKE_AGENT}`,
    model: options.model,
    stallMs: options.stallMs,
    env: { FAKE_ACP_LOG: logFile },
  });
  const readLog = async (): Promise<Record<string, unknown>[]> => {
    try {
      const raw = await readFile(logFile, 'utf8');
      return raw
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    } catch {
      return [];
    }
  };
  const cleanup = async () => {
    await provider.close();
    await rm(dir, { recursive: true, force: true });
  };
  return { provider, readLog, cleanup };
}

async function waitFor<T>(
  fn: () => Promise<T | undefined> | T | undefined,
  timeoutMs = 4000,
): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error('等待条件超时');
    await new Promise((r) => setTimeout(r, 20));
  }
}

test('ai：ACP 适配器按协议收发并归一化事件', async () => {
  const { provider, readLog, cleanup } = await startAcp({ model: 'p/m2' });
  try {
    const status = await provider.status();
    assert.equal(status.available, true);
    assert.equal(status.provider, 'node');
    assert.equal(status.model, 'p/m2');
    assert.deepEqual(
      status.models.map((m) => modelKey(m)),
      ['p/m1', 'p/m2'],
    );
    // 拿模型列表开的探测会话要删掉
    const probeLog = await readLog();
    assert.equal(probeLog.filter((e) => e.type === 'session/new').length, 1);
    assert.ok(probeLog.some((e) => e.type === 'session/delete'));

    const events: AiEvent[] = [];
    const unsubscribe = provider.subscribe((e) => events.push(e));

    const sid = await provider.create({ title: '测试', permissions: 'ask' });
    assert.ok(sid.startsWith('ses_'));
    let agentLog = await readLog();
    assert.ok(
      agentLog.some(
        (e) =>
          e.type === 'set_config_option' &&
          e.sessionId === sid &&
          e.configId === 'model' &&
          e.value === 'p/m2',
      ),
    );

    await provider.configure(sid, { model: 'p/m1', permissions: 'allow' });
    agentLog = await readLog();
    assert.ok(
      agentLog.some(
        (e) => e.type === 'set_config_option' && e.sessionId === sid && e.value === 'p/m1',
      ),
    );

    await provider.configure(sid, { permissions: 'ask' });
    await provider.prompt(sid, '这是什么？', {
      path: 'learning/notes/a.md',
      title: '笔记 A',
      selection: '第一行\n第二行',
      route: '#/doc/learning/notes/a.md',
    });
    await waitFor(() =>
      events.find(
        (e) =>
          e.type === 'execution' &&
          e.sessionID === sid &&
          (e.state === 'succeeded' || e.state === 'failed'),
      ),
    );
    agentLog = await readLog();
    const promptEntry = agentLog.find((e) => e.type === 'prompt' && e.sessionId === sid);
    const promptText = String(promptEntry?.text ?? '');
    assert.match(promptText, /当前文档：笔记 A（learning\/notes\/a\.md）/);
    assert.match(promptText, /> 第一行\n> 第二行/);
    assert.match(promptText, /这是什么？$/);

    const mine = events.filter((e) => e.sessionID === sid);
    assert.equal(mine[0]?.type === 'execution' && mine[0].state, 'started');
    assert.ok(mine.some((e) => e.type === 'reasoning' && e.delta === '想'));
    assert.ok(mine.some((e) => e.type === 'text' && e.delta === '你好'));
    assert.ok(mine.some((e) => e.type === 'tool' && e.id === 't1' && e.name === 'read'));
    assert.ok(
      mine.some(
        (e) =>
          e.type === 'tool' &&
          e.id === 't1' &&
          typeof e.input === 'object' &&
          e.input !== null &&
          (e.input as { path?: string }).path === 'a.md',
      ),
    );
    assert.ok(mine.some((e) => e.type === 'tool-done' && e.id === 't1' && e.output === '内容'));
    const done = mine.at(-1);
    assert.ok(done && done.type === 'execution' && done.state === 'succeeded');

    const msgs = await provider.messages(sid);
    assert.deepEqual(
      msgs.map((m) => [m.role, m.text]),
      [
        ['user', '这是什么？'],
        ['assistant', '你好'],
      ],
    );
    assert.equal(msgs[1].reasoning, '想');
    assert.deepEqual(msgs[1].tools, [
      { id: 't1', name: 'read', input: { path: 'a.md' }, status: 'done', output: '内容' },
    ]);

    await provider.closeSession(sid);
    agentLog = await readLog();
    assert.ok(agentLog.some((e) => e.type === 'session/delete' && e.sessionId === sid));
    assert.deepEqual(await provider.messages(sid), []);
    unsubscribe();
  } finally {
    await cleanup();
  }
});

test('ai：ACP 权限请求走卡片确认，拒绝和全部允许都能跑通', async () => {
  const { provider, readLog, cleanup } = await startAcp();
  const events: AiEvent[] = [];
  provider.subscribe((e) => events.push(e));
  try {
    // ask：弹卡片，批准一次
    const sid = await provider.create({ permissions: 'ask' });
    await provider.prompt(sid, '帮我改一下这个文件', { path: 'daily/2026/2026-12-01.md' });
    const permission = await waitFor(() =>
      events.find(
        (e): e is Extract<AiEvent, { type: 'permission' }> =>
          e.type === 'permission' && e.sessionID === sid,
      ),
    );
    assert.equal(permission.permission.action, 'edit');
    assert.deepEqual(permission.permission.resources, ['a.md']);
    const input = permission.permission.metadata?.input as { content?: string } | undefined;
    assert.equal(input?.content, 'x');
    assert.ok(events.some((e) => e.type === 'tool' && e.id === 't2'));

    await provider.replyPermission(sid, permission.permission.id, 'once');
    await waitFor(() =>
      events.find((e) => e.type === 'execution' && e.sessionID === sid && e.state === 'succeeded'),
    );
    assert.ok(
      events.some(
        (e) =>
          e.type === 'permission-resolved' &&
          e.sessionID === sid &&
          e.requestID === permission.permission.id,
      ),
    );
    let agentLog = await readLog();
    assert.ok(
      agentLog.some(
        (e) => e.type === 'permission-reply' && e.sessionId === sid && e.optionId === 'allow_once',
      ),
    );
    assert.match(((await provider.messages(sid)).at(-1) ?? { text: '' }).text, /好的，已改/);
    await assert.rejects(
      () => provider.replyPermission(sid, permission.permission.id, 'reject'),
      /不存在或已处理/,
    );

    // ask：拒绝
    const sidReject = await provider.create({ permissions: 'ask' });
    await provider.prompt(sidReject, '帮我改一下');
    const permReject = await waitFor(() =>
      events.find(
        (e): e is Extract<AiEvent, { type: 'permission' }> =>
          e.type === 'permission' && e.sessionID === sidReject,
      ),
    );
    await provider.replyPermission(sidReject, permReject.permission.id, 'reject');
    await waitFor(() =>
      events.find(
        (e) => e.type === 'execution' && e.sessionID === sidReject && e.state === 'succeeded',
      ),
    );
    agentLog = await readLog();
    assert.ok(
      agentLog.some(
        (e) =>
          e.type === 'permission-reply' &&
          e.sessionId === sidReject &&
          e.optionId === 'reject_once',
      ),
    );
    assert.match(((await provider.messages(sidReject)).at(-1) ?? { text: '' }).text, /不改了/);

    // allow：不弹卡片，直接 allow_always
    const sidAllow = await provider.create({ permissions: 'allow' });
    await provider.prompt(sidAllow, '帮我改一下');
    await waitFor(() =>
      events.find(
        (e) => e.type === 'execution' && e.sessionID === sidAllow && e.state === 'succeeded',
      ),
    );
    assert.ok(!events.some((e) => e.type === 'permission' && e.sessionID === sidAllow));
    agentLog = await readLog();
    assert.ok(
      agentLog.some(
        (e) =>
          e.type === 'permission-reply' &&
          e.sessionId === sidAllow &&
          e.optionId === 'allow_always',
      ),
    );
  } finally {
    await cleanup();
  }
});

test('ai：模型长时间没有输出时判卡住并中止，等权限确认时不算卡住', async () => {
  const { provider, readLog, cleanup } = await startAcp({ stallMs: 150 });
  const events: AiEvent[] = [];
  provider.subscribe((e) => events.push(e));
  try {
    // 模型一直不吐任何事件：超时后要变成 failed，并通知 agent 取消
    const sid = await provider.create({ permissions: 'ask' });
    await provider.prompt(sid, '慢一点回答');
    const failed = await waitFor(() =>
      events.find(
        (e): e is Extract<AiEvent, { type: 'execution' }> =>
          e.type === 'execution' && e.sessionID === sid && e.state === 'failed',
      ),
    );
    assert.match(failed.error ?? '', /没有任何响应/);
    await waitFor(async () =>
      (await readLog()).some((e) => e.type === 'cancel' && e.sessionId === sid),
    );
    // 卡住后还能继续问
    await provider.prompt(sid, '再问一次');
    await waitFor(() =>
      events.find((e) => e.type === 'execution' && e.sessionID === sid && e.state === 'succeeded'),
    );

    // 弹了权限卡片后用户思考时间再长也不能判卡住
    const sidPerm = await provider.create({ permissions: 'ask' });
    await provider.prompt(sidPerm, '帮我改一下');
    const permission = await waitFor(() =>
      events.find(
        (e): e is Extract<AiEvent, { type: 'permission' }> =>
          e.type === 'permission' && e.sessionID === sidPerm,
      ),
    );
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(
      !events.some(
        (e) => e.type === 'execution' && e.sessionID === sidPerm && e.state === 'failed',
      ),
    );
    await provider.replyPermission(sidPerm, permission.permission.id, 'once');
    await waitFor(() =>
      events.find(
        (e) => e.type === 'execution' && e.sessionID === sidPerm && e.state === 'succeeded',
      ),
    );
  } finally {
    await cleanup();
  }
});

test('ai：ACP 中断、失败和不可用', async () => {
  const { provider, readLog, cleanup } = await startAcp();
  const events: AiEvent[] = [];
  provider.subscribe((e) => events.push(e));
  try {
    const sid = await provider.create({ permissions: 'ask' });
    await provider.prompt(sid, '慢一点回答');
    await waitFor(() => events.find((e) => e.type === 'execution' && e.sessionID === sid));
    await provider.interrupt(sid);
    await waitFor(() =>
      events.find(
        (e) => e.type === 'execution' && e.sessionID === sid && e.state === 'interrupted',
      ),
    );
    assert.ok((await readLog()).some((e) => e.type === 'cancel' && e.sessionId === sid));

    // 中断后还能继续问
    await provider.prompt(sid, '再问一次');
    await waitFor(() =>
      events.find((e) => e.type === 'execution' && e.sessionID === sid && e.state === 'succeeded'),
    );

    // agent 返回错误：发成 execution failed
    const sidFail = await provider.create({ permissions: 'ask' });
    await provider.prompt(sidFail, '这次崩一下');
    const failed = await waitFor(() =>
      events.find(
        (e): e is Extract<AiEvent, { type: 'execution' }> =>
          e.type === 'execution' && e.sessionID === sidFail && e.state === 'failed',
      ),
    );
    assert.match(failed.error ?? '', /假装失败/);
  } finally {
    await cleanup();
  }

  // 命令不存在：状态里带原因，创建会话也报错
  const broken = new AcpProvider({
    cwd: '/tmp/content',
    command: '/nonexistent/almanac-acp-agent-xyz',
  });
  const status = await broken.status();
  assert.equal(status.available, false);
  assert.equal(status.provider, 'almanac-acp-agent-xyz');
  assert.ok(status.reason, '不可用时要有原因');
  assert.match(status.reason ?? '', /启动 agent 失败|ENOENT/);
  await assert.rejects(() => broken.create({ permissions: 'ask' }), /启动 agent 失败|ENOENT/);
  await broken.close();
});
