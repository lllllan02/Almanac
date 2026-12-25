import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  AiContext,
  AiDecision,
  AiEvent,
  AiMessage,
  AiModel,
  AiPermissionMode,
  AiStatus,
  AiTool,
} from '../core/ai.ts';

/**
 * 助手后端接口。页面和 HTTP 路由只认这一层，具体接 OpenCode 还是 ACP 由实现决定。
 */
export interface AiProvider {
  readonly name: string;
  status(): Promise<AiStatus>;
  create(input: { title?: string; model?: string; permissions: AiPermissionMode }): Promise<string>;
  configure?(
    sessionID: string,
    input: { model?: string; permissions?: AiPermissionMode },
  ): Promise<void>;
  prompt(sessionID: string, text: string, context?: AiContext): Promise<void>;
  interrupt(sessionID: string): Promise<void>;
  replyPermission(sessionID: string, requestID: string, decision: AiDecision): Promise<void>;
  messages(sessionID: string): Promise<AiMessage[]>;
  /** 订阅归一化事件；返回取消订阅函数 */
  subscribe(listener: (event: AiEvent) => void): () => void;
  closeSession?(sessionID: string): Promise<void>;
  close(): Promise<void>;
}

const DEFAULT_CONFIG_PATH = path.join(os.homedir(), '.config/opencode/service.json');
const DEFAULT_STATE_PATH = path.join(os.homedir(), '.local/state/opencode/service.json');

async function readJson(file: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** service.json 有两份：用户配置只有密码，`opencode service start` 写的状态里有 url */
export async function resolveServiceConfig(
  explicitPath?: string,
): Promise<{ url: string; password: string } | null> {
  const candidates = explicitPath
    ? [explicitPath]
    : [process.env.OPENCODE_SERVICE_JSON, DEFAULT_STATE_PATH, DEFAULT_CONFIG_PATH].filter(
        (p): p is string => Boolean(p),
      );
  let url = '';
  let password = '';
  for (const file of candidates) {
    const data = await readJson(file);
    if (!data) continue;
    if (typeof data.url === 'string' && data.url) url = data.url.replace(/\/+$/, '');
    if (typeof data.password === 'string' && data.password) password = data.password;
  }
  if (!url || !password) return null;
  return { url, password };
}

function authHeader(password: string): string {
  return `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`;
}

interface OpenCodeTool {
  type: 'tool';
  id: string;
  name: string;
  state?: {
    status?: string;
    input?: unknown;
    content?: { type?: string; text?: string }[];
    error?: { message?: string } | string;
  };
}

type OpenCodeContent =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | OpenCodeTool;

export interface OpenCodeMessage {
  id: string;
  type: 'user' | 'assistant' | 'idle';
  text?: string;
  content?: OpenCodeContent[];
}

function toolFromState(id: string, name: string, state: OpenCodeTool['state']): AiTool {
  const status = state?.status ?? 'running';
  const output = Array.isArray(state?.content)
    ? state.content
        .map((c) => (typeof c.text === 'string' ? c.text : ''))
        .filter(Boolean)
        .join('\n')
    : undefined;
  const errorValue = state?.error;
  const error =
    typeof errorValue === 'string'
      ? errorValue
      : errorValue && typeof errorValue === 'object' && typeof errorValue.message === 'string'
        ? errorValue.message
        : undefined;
  return {
    id,
    name,
    input: state?.input,
    status: status === 'completed' ? 'done' : status === 'error' ? 'error' : 'running',
    output: output || undefined,
    error,
  };
}

/** 把 OpenCode 的消息结构压成界面用的消息；消息接口按新到旧返回，这里反转成创建顺序 */
export function normalizeMessages(raw: OpenCodeMessage[]): AiMessage[] {
  const out: AiMessage[] = [];
  const ordered = [...raw].filter((m) => m.type !== 'idle').reverse();
  for (const m of ordered) {
    if (m.type === 'user') {
      out.push({ id: m.id, role: 'user', text: m.text ?? '' });
      continue;
    }
    if (m.type !== 'assistant') continue;
    const textParts: string[] = [];
    const reasoningParts: string[] = [];
    const tools: AiTool[] = [];
    for (const c of m.content ?? []) {
      if (c.type === 'text') textParts.push(c.text);
      else if (c.type === 'reasoning') reasoningParts.push(c.text);
      else if (c.type === 'tool') tools.push(toolFromState(c.id, c.name, c.state));
    }
    out.push({
      id: m.id,
      role: 'assistant',
      text: textParts.join(''),
      reasoning: reasoningParts.length ? reasoningParts.join('\n') : undefined,
      tools: tools.length ? tools : undefined,
    });
  }
  return out;
}

export function modelKey(m: { id: string; providerID: string }): string {
  return `${m.providerID}/${m.id}`;
}

export function parseModelKey(key: string): { id: string; providerID: string } | null {
  const i = key.indexOf('/');
  if (i <= 0 || i === key.length - 1) return null;
  return { providerID: key.slice(0, i), id: key.slice(i + 1) };
}

export interface OpenCodeOptions {
  cwd: string;
  /** 默认模型，格式 `providerID/modelID`；不传时取 OpenCode 的项目默认模型 */
  model?: string;
  serviceFile?: string;
  /** 测试用：直接指定服务地址和密码 */
  service?: { url: string; password: string };
  fetchImpl?: typeof fetch;
}

/**
 * OpenCode HTTP API 适配器：需要先 `opencode service start`。
 * 通过本机 HTTP API 创建/续聊会话，订阅 `/api/event` SSE 并归一化成 AiEvent。
 */
export class OpenCodeProvider implements AiProvider {
  readonly name = 'opencode';
  readonly cwd: string;
  private configuredModel: string;
  private serviceFile?: string;
  private explicitService?: { url: string; password: string };
  private fetchImpl: typeof fetch;
  private listeners = new Set<(event: AiEvent) => void>();
  private eventAbort: AbortController | null = null;
  private eventLoop: Promise<void> | null = null;
  /** tool.called 事件本身不带工具名，从先到的 tool.input.started 里记下来 */
  private toolNames = new Map<string, string>();

  constructor(options: OpenCodeOptions) {
    this.cwd = path.resolve(options.cwd);
    this.configuredModel = options.model ?? '';
    this.serviceFile = options.serviceFile;
    this.explicitService = options.service;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async connect(): Promise<{ url: string; password: string } | null> {
    const service = this.explicitService ?? (await resolveServiceConfig(this.serviceFile));
    if (!service) return null;
    try {
      const res = await this.fetchImpl(`${service.url}/api/info`, {
        headers: { authorization: authHeader(service.password) },
        signal: AbortSignal.timeout(3000),
      });
      return res.ok ? service : null;
    } catch {
      return null;
    }
  }

  private async request(
    pathname: string,
    init: { method?: string; body?: unknown; query?: Record<string, string> } = {},
  ): Promise<Response> {
    const service = await this.connect();
    if (!service) throw new Error('OpenCode 服务未启动（先执行 opencode service start）');
    const url = new URL(service.url + pathname);
    for (const [key, value] of Object.entries(init.query ?? {})) url.searchParams.set(key, value);
    const headers: Record<string, string> = { authorization: authHeader(service.password) };
    let body: string | undefined;
    if (init.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(init.body);
    }
    return this.fetchImpl(url, {
      method: init.method ?? 'GET',
      headers,
      body,
      signal: AbortSignal.timeout(15000),
    });
  }

  private async json<T>(pathname: string, init: Parameters<OpenCodeProvider['request']>[1] = {}) {
    const res = await this.request(pathname, init);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`OpenCode ${res.status}: ${text.slice(0, 240)}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  async status(): Promise<AiStatus> {
    const empty: AiStatus = {
      available: false,
      provider: this.name,
      cwd: this.cwd,
      model: this.configuredModel,
      models: [],
      permissions: 'ask',
    };
    const service = await this.connect();
    if (!service)
      return { ...empty, reason: 'OpenCode 服务未启动（先执行 opencode service start）' };
    try {
      const out = await this.json<{
        data?: {
          id?: string;
          modelID?: string;
          providerID?: string;
          name?: string;
          enabled?: boolean;
        }[];
      }>('/api/model', { query: { 'location[directory]': this.cwd } });
      const models: AiModel[] = (out.data ?? [])
        .filter((m) => m.enabled !== false && m.id && m.providerID)
        .map((m) => ({
          id: m.id ?? m.modelID ?? '',
          providerID: m.providerID ?? '',
          name: m.name ?? m.id ?? '',
        }));
      let model = this.configuredModel;
      if (!model) {
        try {
          const def = await this.json<{ data?: { id?: string; providerID?: string } }>(
            '/api/model/default',
            { query: { 'location[directory]': this.cwd } },
          );
          if (def.data?.id && def.data.providerID) {
            model = modelKey({ id: def.data.id, providerID: def.data.providerID });
          }
        } catch {
          // 取不到默认模型就用列表第一个
        }
      }
      if (!model && models[0]) model = modelKey(models[0]);
      return { ...empty, available: true, model, models };
    } catch (err) {
      return { ...empty, reason: err instanceof Error ? err.message : String(err) };
    }
  }

  private asModel(model?: string): { id: string; providerID: string } | undefined {
    const key = model || this.configuredModel;
    return key ? (parseModelKey(key) ?? undefined) : undefined;
  }

  private permissionRules(mode: AiPermissionMode) {
    if (mode === 'allow') return [{ action: '*', resource: '*', effect: 'allow' }];
    // 默认：只读直接放行，编辑、命令和其它动作在页面确认
    return [
      { action: 'read', resource: '*', effect: 'allow' },
      { action: '*', resource: '*', effect: 'ask' },
    ];
  }

  async create(input: {
    title?: string;
    model?: string;
    permissions: AiPermissionMode;
  }): Promise<string> {
    const model = this.asModel(input.model);
    const body: Record<string, unknown> = {
      title: input.title || 'Almanac 会话',
      location: { directory: this.cwd },
      metadata: { source: 'almanac' },
      permissions: this.permissionRules(input.permissions),
    };
    if (model) body.model = model;
    const out = await this.json<{ data?: { id?: string } }>('/api/session', {
      method: 'POST',
      body,
    });
    const id = out?.data?.id;
    if (!id) throw new Error('OpenCode 没有返回 session id');
    void this.ensureEvents();
    return id;
  }

  async configure(
    sessionID: string,
    input: { model?: string; permissions?: AiPermissionMode },
  ): Promise<void> {
    const sid = encodeURIComponent(sessionID);
    if (input.permissions) {
      await this.json(`/api/session/${sid}`, {
        method: 'PATCH',
        body: { permissions: this.permissionRules(input.permissions) },
      });
    }
    if (input.model) {
      const model = parseModelKey(input.model);
      if (!model) throw new Error(`模型格式应为 provider/model：${input.model}`);
      await this.json(`/api/session/${sid}/model`, { method: 'POST', body: { model } });
    }
  }

  private formatPrompt(text: string, context?: AiContext): string {
    const lines: string[] = [];
    if (context?.path) {
      lines.push(
        `- 当前文档：${context.title ? `${context.title}（${context.path}）` : context.path}`,
      );
    } else if (context?.route) {
      lines.push(`- 当前页面：${context.route}`);
    }
    if (context?.selection?.trim()) {
      const quote = context.selection.trim();
      lines.push(`- 选中的原文：\n> ${quote.replace(/\n/g, '\n> ')}`);
    }
    if (!lines.length) return text;
    return `【用户从 Almanac 页面提问，页面上下文如下】\n${lines.join('\n')}\n\n${text}`;
  }

  async prompt(sessionID: string, text: string, context?: AiContext): Promise<void> {
    await this.json(`/api/session/${encodeURIComponent(sessionID)}/prompt`, {
      method: 'POST',
      body: { text: this.formatPrompt(text, context) },
    });
    void this.ensureEvents();
  }

  async interrupt(sessionID: string): Promise<void> {
    await this.json(`/api/session/${encodeURIComponent(sessionID)}/interrupt`, { method: 'POST' });
  }

  async replyPermission(sessionID: string, requestID: string, decision: AiDecision): Promise<void> {
    const body: Record<string, unknown> = { decision };
    if (decision === 'reject') body.message = '用户拒绝了这次操作';
    await this.json(
      `/api/session/${encodeURIComponent(sessionID)}/permission/${encodeURIComponent(requestID)}/reply`,
      { method: 'POST', body },
    );
  }

  async messages(sessionID: string): Promise<AiMessage[]> {
    const out = await this.json<{ data?: OpenCodeMessage[] }>(
      `/api/session/${encodeURIComponent(sessionID)}/message`,
    );
    return normalizeMessages(out?.data ?? []);
  }

  subscribe(listener: (event: AiEvent) => void): () => void {
    this.listeners.add(listener);
    void this.ensureEvents();
    return () => {
      this.listeners.delete(listener);
      // 最后一个订阅者走了就别占着长连接
      if (!this.listeners.size) this.eventAbort?.abort();
    };
  }

  private emit(event: AiEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private ensureEvents(): Promise<void> {
    if (this.eventLoop) return this.eventLoop;
    this.eventLoop = this.runEvents().finally(() => {
      this.eventLoop = null;
      this.eventAbort = null;
    });
    return this.eventLoop;
  }

  private async runEvents(): Promise<void> {
    while (this.listeners.size) {
      const service = await this.connect();
      if (!service) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      const ctrl = new AbortController();
      this.eventAbort = ctrl;
      try {
        const res = await this.fetchImpl(`${service.url}/api/event`, {
          headers: { authorization: authHeader(service.password), accept: 'text/event-stream' },
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error(`event stream ${res.status}`);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let cut = buffer.indexOf('\n\n');
          while (cut >= 0) {
            const chunk = buffer.slice(0, cut);
            buffer = buffer.slice(cut + 2);
            cut = buffer.indexOf('\n\n');
            this.handleChunk(chunk);
          }
        }
      } catch {
        // 连接断开或服务重启：稍后重连
      }
      if (!this.listeners.size) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  private handleChunk(chunk: string): void {
    const data = chunk
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('');
    if (!data) return;
    let event: { type?: string; data?: Record<string, unknown> };
    try {
      event = JSON.parse(data) as { type?: string; data?: Record<string, unknown> };
    } catch {
      return;
    }
    const type = event.type ?? '';
    const d = (event.data ?? {}) as Record<string, unknown>;
    const sid = typeof d.sessionID === 'string' ? d.sessionID : '';
    if (!sid) return;
    const messageID = typeof d.assistantMessageID === 'string' ? d.assistantMessageID : '';
    const toolID = typeof d.id === 'string' ? d.id : '';
    if (type === 'session.execution.started' || type === 'session.execution.succeeded') {
      this.emit({
        type: 'execution',
        sessionID: sid,
        state: type === 'session.execution.started' ? 'started' : 'succeeded',
      });
    } else if (type === 'session.execution.failed' || type === 'session.execution.interrupted') {
      const err = d.error as { message?: string } | undefined;
      this.emit({
        type: 'execution',
        sessionID: sid,
        state: type === 'session.execution.failed' ? 'failed' : 'interrupted',
        error: err?.message,
      });
    } else if (type === 'session.text.delta' && typeof d.delta === 'string') {
      this.emit({ type: 'text', sessionID: sid, messageID, delta: d.delta });
    } else if (type === 'session.reasoning.delta' && typeof d.delta === 'string') {
      this.emit({ type: 'reasoning', sessionID: sid, messageID, delta: d.delta });
    } else if (type === 'session.tool.input.started') {
      if (toolID && typeof d.name === 'string') this.toolNames.set(toolID, d.name);
    } else if (type === 'session.tool.called') {
      this.emit({
        type: 'tool',
        sessionID: sid,
        messageID,
        id: toolID,
        name: this.toolNames.get(toolID) ?? 'tool',
        input: d.input ?? {},
      });
      this.toolNames.delete(toolID);
    } else if (type === 'session.tool.success') {
      const content = Array.isArray(d.content)
        ? d.content
            .map((c) => (c && typeof c === 'object' && 'text' in c ? String(c.text) : ''))
            .filter(Boolean)
            .join('\n')
        : '';
      this.emit({
        type: 'tool-done',
        sessionID: sid,
        messageID,
        id: toolID,
        ok: true,
        output: content,
      });
    } else if (type === 'session.tool.failed') {
      const err = d.error as { message?: string } | undefined;
      this.emit({
        type: 'tool-done',
        sessionID: sid,
        messageID,
        id: toolID,
        ok: false,
        error: err?.message ?? '工具执行失败',
      });
    } else if (type === 'permission.asked') {
      if (!toolID) return;
      this.emit({
        type: 'permission',
        sessionID: sid,
        permission: {
          id: toolID,
          sessionID: sid,
          action: String(d.action ?? ''),
          resources: Array.isArray(d.resources) ? d.resources.map(String) : [],
          message: typeof d.message === 'string' ? d.message : undefined,
          metadata:
            d.metadata && typeof d.metadata === 'object'
              ? (d.metadata as Record<string, unknown>)
              : undefined,
        },
      });
    } else if (type === 'permission.replied') {
      this.emit({
        type: 'permission-resolved',
        sessionID: sid,
        requestID: String(d.requestID ?? ''),
      });
    }
  }

  async closeSession(sessionID: string): Promise<void> {
    await this.request(`/api/session/${encodeURIComponent(sessionID)}`, { method: 'DELETE' });
  }

  async close(): Promise<void> {
    this.eventAbort?.abort();
    this.listeners.clear();
    await this.eventLoop?.catch(() => {});
  }
}
