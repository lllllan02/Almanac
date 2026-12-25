#!/usr/bin/env node
// 测试用的假 ACP agent：stdin/stdout 按行收发 JSON-RPC，不联网、不碰内容文件。
// 把收到的会话/配置/提示/权限回复写到 FAKE_ACP_LOG 指定的 jsonl 文件，供测试断言。
import { appendFileSync } from 'node:fs';

const logFile = process.env.FAKE_ACP_LOG || '';
const log = (entry) => {
  if (logFile) appendFileSync(logFile, `${JSON.stringify(entry)}\n`);
};

let buffer = '';
let sessionSeq = 0;
let rpcSeq = 1000;
const sessions = new Map();
const clientPending = new Map();

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

function requestClient(method, params) {
  const id = ++rpcSeq;
  return new Promise((resolve) => {
    clientPending.set(id, resolve);
    send({ jsonrpc: '2.0', id, method, params });
  });
}

const update = (sessionId, payload) =>
  send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: payload } });

function configOptions(model) {
  return [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: model,
      options: [
        { value: 'p/m1', name: '模型一' },
        { value: 'p/m2', name: '模型二' },
      ],
    },
    {
      id: 'mode',
      name: 'Mode',
      category: 'mode',
      type: 'select',
      currentValue: 'build',
      options: [{ value: 'build', name: 'Build' }],
    },
  ];
}

async function respondPrompt(sessionId, id, text) {
  const s = sessions.get(sessionId);
  update(sessionId, {
    sessionUpdate: 'agent_thought_chunk',
    messageId: 'm1:r',
    content: { type: 'text', text: '想' },
  });
  update(sessionId, {
    sessionUpdate: 'tool_call',
    toolCallId: 't1',
    name: 'read',
    title: 'read',
    kind: 'read',
    status: 'pending',
    rawInput: {},
  });
  update(sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId: 't1',
    status: 'in_progress',
    rawInput: { path: 'a.md' },
  });
  update(sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId: 't1',
    status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text: '内容' } }],
  });

  if (text.includes('改')) {
    update(sessionId, {
      sessionUpdate: 'tool_call',
      toolCallId: 't2',
      name: 'edit',
      title: 'edit a.md',
      kind: 'edit',
      status: 'pending',
      rawInput: { path: 'a.md', content: 'x' },
    });
    const response = await requestClient('session/request_permission', {
      sessionId,
      toolCall: {
        toolCallId: 't2',
        title: 'edit a.md',
        kind: 'edit',
        status: 'pending',
        rawInput: { path: 'a.md', content: 'x' },
        locations: [{ path: 'a.md' }],
      },
      options: [
        { optionId: 'allow_once', name: '允许一次', kind: 'allow_once' },
        { optionId: 'allow_always', name: '总是允许', kind: 'allow_always' },
        { optionId: 'reject_once', name: '拒绝', kind: 'reject_once' },
      ],
    });
    const outcome = response.result?.outcome;
    const chosen =
      outcome?.outcome === 'selected' ? outcome.optionId : outcome?.outcome || 'cancelled';
    log({ type: 'permission-reply', sessionId, optionId: chosen, sessionModel: s?.model });
    const reply =
      typeof chosen === 'string' && chosen.startsWith('allow') ? '好的，已改。' : '好的，不改了。';
    update(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      messageId: 'm1',
      content: { type: 'text', text: reply },
    });
  } else if (text.includes('崩')) {
    send({ jsonrpc: '2.0', id, error: { code: -32000, message: '假装失败' } });
    return;
  } else {
    update(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      messageId: 'm1',
      content: { type: 'text', text: '你好' },
    });
  }
  send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
}

function handle(message) {
  if (message.id !== undefined && message.method === undefined) {
    const resolve = clientPending.get(message.id);
    if (resolve) {
      clientPending.delete(message.id);
      resolve(message);
    }
    return;
  }
  const { id, method, params = {} } = message;
  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: 1,
        agentCapabilities: {
          promptCapabilities: { embeddedContext: true },
          sessionCapabilities: { close: {}, delete: {} },
        },
      },
    });
    return;
  }
  if (method === 'session/new') {
    const sessionId = `ses_${++sessionSeq}`;
    sessions.set(sessionId, { model: 'p/m1', pendingPrompt: null });
    log({ type: 'session/new', sessionId, cwd: params.cwd });
    send({
      jsonrpc: '2.0',
      id,
      result: { sessionId, configOptions: configOptions('p/m1') },
    });
    return;
  }
  if (method === 'session/set_config_option') {
    log({
      type: 'set_config_option',
      sessionId: params.sessionId,
      configId: params.configId,
      value: params.value,
    });
    const s = sessions.get(params.sessionId);
    if (s && params.configId === 'model') s.model = params.value;
    send({
      jsonrpc: '2.0',
      id,
      result: { configOptions: configOptions(s?.model ?? 'p/m1') },
    });
    return;
  }
  if (method === 'session/prompt') {
    const sessionId = params.sessionId;
    const text = (params.prompt ?? []).map((part) => part.text ?? '').join('');
    log({ type: 'prompt', sessionId, text });
    const s = sessions.get(sessionId);
    if (text.includes('慢')) {
      if (s) s.pendingPrompt = { id };
      return;
    }
    void respondPrompt(sessionId, id, text);
    return;
  }
  if (method === 'session/cancel') {
    log({ type: 'cancel', sessionId: params.sessionId });
    const s = sessions.get(params.sessionId);
    if (s?.pendingPrompt) {
      send({ jsonrpc: '2.0', id: s.pendingPrompt.id, result: { stopReason: 'cancelled' } });
      s.pendingPrompt = null;
    }
    return;
  }
  if (method === 'session/delete' || method === 'session/close') {
    log({ type: method, sessionId: params.sessionId });
    sessions.delete(params.sessionId);
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `unknown ${method}` } });
  }
}

process.stdin.on('data', (chunk) => {
  buffer += chunk.toString();
  let cut = buffer.indexOf('\n');
  while (cut >= 0) {
    const line = buffer.slice(0, cut).trim();
    buffer = buffer.slice(cut + 1);
    cut = buffer.indexOf('\n');
    if (!line) continue;
    handle(JSON.parse(line));
  }
});
