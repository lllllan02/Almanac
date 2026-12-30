import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import type {
  AiContext,
  AiDecision,
  AiEvent,
  AiMessage,
  AiModel,
  AiPermissionMode,
  AiQuote,
  AiQuoteImage,
  AiStatus,
  AiTool,
} from '../core/ai.ts';

/**
 * 助手后端接口。页面和 HTTP 路由只认这一层，具体是哪个 agent 由 provider 决定。
 * 默认实现是 AcpProvider：通过 Agent Client Protocol 启一个 agent 子进程（OpenCode / Codex / Claude Code 等）。
 */
export interface AiProvider {
  readonly name: string;
  status(agent?: string): Promise<AiStatus>;
  create(input: {
    title?: string;
    model?: string;
    permissions: AiPermissionMode;
    agent?: string;
  }): Promise<string>;
  configure?(
    sessionID: string,
    input: { model?: string; permissions?: AiPermissionMode },
  ): Promise<void>;
  prompt(sessionID: string, text: string, context?: AiContext, quotes?: AiQuote[]): Promise<void>;
  interrupt(sessionID: string): Promise<void>;
  replyPermission(sessionID: string, requestID: string, decision: AiDecision): Promise<void>;
  messages(sessionID: string): Promise<AiMessage[]>;
  /** provider 进程里是否还留着这个会话（重启后历史会话需要 resume 才能继续） */
  hasSession?(sessionID: string): boolean;
  /** 把历史会话重新接回 provider 进程；seed 是已落盘的消息，用于补全上下文展示 */
  resume?(
    sessionID: string,
    seedMessages?: AiMessage[],
    model?: string,
    agent?: string,
  ): Promise<void>;
  /** 订阅归一化事件；返回取消订阅函数 */
  subscribe(listener: (event: AiEvent) => void): () => void;
  closeSession?(sessionID: string): Promise<void>;
  close(): Promise<void>;
}

export function modelKey(m: { id: string; providerID: string; value?: string }): string {
  return m.value ?? `${m.providerID}/${m.id}`;
}

export function parseModelKey(key: string): { id: string; providerID: string } | null {
  const i = key.indexOf('/');
  if (i <= 0 || i === key.length - 1) return null;
  return { providerID: key.slice(0, i), id: key.slice(i + 1) };
}

/** 把当前页面的路径、标题、选中原文和引用图片拼进问题，所有 agent 共用 */
export function formatPrompt(text: string, context?: AiContext, quotes?: AiQuote[]): string {
  const lines: string[] = [];
  if (context?.path) {
    lines.push(
      `- 当前文档：${context.title ? `${context.title}（${context.path}）` : context.path}`,
    );
  } else if (context?.route) {
    lines.push(`- 当前页面：${context.route}`);
  }
  if (context?.selection?.trim()) {
    const quoteText = context.selection.trim();
    lines.push(`- 选中的原文：\n> ${quoteText.replace(/\n/g, '\n> ')}`);
  }
  for (const quote of quotes ?? []) {
    if (!quote.image) continue;
    const where = quote.image.path ?? quote.image.src;
    lines.push(`- 用户引用的图片：${where}${quote.image.alt ? `（${quote.image.alt}）` : ''}`);
  }
  const quotedTexts = (quotes ?? []).map((q) => q.text.trim()).filter(Boolean);
  if (quotedTexts.length && !context?.selection?.trim()) {
    lines.push(`- 用户引用的原文：\n${quotedTexts.map((t) => `> ${t.replace(/\n/g, '\n> ')}`).join('\n>\n')}`);
  }
  if (!lines.length) return text;
  return `【用户从 Almanac 页面提问，页面上下文如下】\n${lines.join('\n')}\n\n${text}`;
}

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

/** 把引用的本地图片读成 ACP image 内容块；读不到就只保留文字里的图片路径 */
async function quoteImageBlock(
  cwd: string,
  image: AiQuoteImage,
): Promise<{ type: 'image'; data: string; mimeType: string } | null> {
  if (image.src.startsWith('data:image/')) {
    const match = image.src.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
    if (match) return { type: 'image', mimeType: match[1], data: match[2] };
  }
  if (!image.path) return null;
  const abs = path.resolve(cwd, image.path);
  const inside = path.relative(cwd, abs);
  if (inside.startsWith('..') || path.isAbsolute(inside)) return null;
  const mimeType = IMAGE_MIME[path.extname(abs).toLowerCase()];
  if (!mimeType) return null;
  try {
    const data = (await readFile(abs)).toString('base64');
    return { type: 'image', data, mimeType };
  } catch {
    return null;
  }
}

async function quoteImageBlocks(
  cwd: string,
  quotes?: AiQuote[],
): Promise<Array<{ type: 'image'; data: string; mimeType: string }>> {
  const blocks: Array<{ type: 'image'; data: string; mimeType: string }> = [];
  for (const quote of quotes ?? []) {
    if (!quote.image) continue;
    const block = await quoteImageBlock(cwd, quote.image);
    if (block) blocks.push(block);
  }
  return blocks;
}

/** 把 `opencode acp` 这类命令行拆成 argv，支持单双引号 */
export function parseCommand(input: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (let m = re.exec(input); m; m = re.exec(input)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

// ---------- ACP 协议里用到的最小结构 ----------

interface AcpOption {
  value: string;
  name?: string;
  description?: string;
}

interface AcpConfigOption {
  id: string;
  name?: string;
  category?: string;
  type?: string;
  currentValue?: string;
  options?: AcpOption[];
}

interface AcpPermissionOption {
  optionId: string;
  name?: string;
  kind?: string;
}

interface AcpToolCall {
  toolCallId?: string;
  title?: string;
  name?: string;
  kind?: string;
  status?: string;
  rawInput?: Record<string, unknown>;
  rawOutput?: unknown;
  locations?: { path?: string }[];
  content?: unknown;
}

interface AcpUpdate {
  sessionUpdate?: string;
  messageId?: string;
  content?: unknown;
  toolCallId?: string;
  title?: string;
  name?: string;
  kind?: string;
  status?: string;
  rawInput?: Record<string, unknown>;
  rawOutput?: unknown;
  locations?: { path?: string }[];
  configOptions?: AcpConfigOption[];
}

interface AcpRpcMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

interface PendingRequest {
  resolve: (value: Record<string, unknown> | undefined) => void;
  reject: (err: Error) => void;
}

interface PendingPermission {
  rpcID: number | string;
  sessionID: string;
  options: AcpPermissionOption[];
}

interface Turn {
  id: string;
  created: boolean;
}

interface AcpSession {
  id: string;
  title: string;
  permissions: AiPermissionMode;
  model: string;
  messages: AiMessage[];
  turn: Turn | null;
  active: boolean;
  cancelled: boolean;
  cancelTimer: ReturnType<typeof setTimeout> | null;
  stallTimer: ReturnType<typeof setTimeout> | null;
}

/** 从启动命令推断 agent 标识（ACP 只是协议名，不是 agent 名） */
export function agentIdFromCommand(command: string): string {
  const argv = parseCommand(command);
  const bin = path.basename(argv[0] ?? '').replace(/\.exe$/i, '');
  const id = bin.replace(/-agent-acp$|-acp$/, '');
  return id || 'agent';
}

export interface AcpOptions {
  cwd: string;
  /** agent 标识，如 opencode / codex / claude；不填则从命令推断 */
  name?: string;
  /** agent 启动命令，默认 `opencode acp`；接别的 agent 换成它的 ACP 适配器命令 */
  command?: string;
  /** 默认模型（就是 ACP `session/new` 返回的 configOptions 里的 model 值） */
  model?: string;
  /** 追加给 agent 子进程的环境变量 */
  env?: Record<string, string>;
  /** 模型多久没有任何输出就判为卡住（毫秒），默认 60000，可用 AI_STALL_MS 改 */
  stallMs?: number;
}

function textFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => textFromContent(item))
      .filter(Boolean)
      .join('\n');
  }
  if (content && typeof content === 'object') {
    const record = content as Record<string, unknown>;
    if (record.type === 'text' && typeof record.text === 'string') return record.text;
    if ('content' in record) return textFromContent(record.content);
  }
  return '';
}

function toAiModel(option: AcpOption): AiModel {
  const parsed = parseModelKey(option.value);
  return {
    id: parsed?.id ?? option.value,
    providerID: parsed?.providerID ?? '',
    name: option.name || option.value,
    value: option.value,
  };
}

function pickPermissionOption(
  options: AcpPermissionOption[],
  decision: AiDecision,
): AcpPermissionOption | undefined {
  const byKind = (kind: string) => options.find((o) => o.kind === kind);
  if (decision === 'once')
    return (
      byKind('allow_once') ??
      byKind('allow_always') ??
      options.find((o) => o.kind?.startsWith('allow'))
    );
  if (decision === 'always')
    return (
      byKind('allow_always') ??
      byKind('allow_once') ??
      options.find((o) => o.kind?.startsWith('allow'))
    );
  return (
    byKind('reject_once') ??
    byKind('reject_always') ??
    options.find((o) => o.kind?.startsWith('reject'))
  );
}

const NO_TIMEOUT = 0;

/**
 * ACP 客户端 provider：启动一个说 ACP（stdio 换行分隔 JSON-RPC）的 agent 子进程，
 * 把 `session/update`、`session/request_permission` 归一化成 AiEvent。
 *
 * 一个 provider 管一个 agent 进程，进程里可以开多个会话；agent 退出后下次请求会自动重启。
 */
export class AcpProvider implements AiProvider {
  readonly name: string;
  readonly cwd: string;
  private command: string[];
  private commandLabel: string;
  private env: Record<string, string>;
  private configuredModel: string;
  private stallMs: number;
  private child: ChildProcessWithoutNullStreams | null = null;
  private starting: Promise<void> | null = null;
  private initialized = false;
  private agentCapabilities: Record<string, unknown> = {};
  private nextId = 0;
  private seq = 0;
  private stderrTail = '';
  private pending = new Map<number, PendingRequest>();
  private pendingPermissions = new Map<string, PendingPermission>();
  private listeners = new Set<(event: AiEvent) => void>();
  private sessions = new Map<string, AcpSession>();
  private modelOptions: AcpOption[] = [];
  private agentModel = '';

  constructor(options: AcpOptions) {
    this.cwd = path.resolve(options.cwd);
    const cmd = options.command || process.env.AI_ACP_CMD || 'opencode acp';
    this.commandLabel = cmd;
    this.command = parseCommand(cmd);
    if (!this.command.length) {
      this.command = ['opencode', 'acp'];
      this.commandLabel = 'opencode acp';
    }
    this.name = options.name || agentIdFromCommand(this.commandLabel);
    this.env = options.env ?? {};
    this.configuredModel = options.model ?? '';
    const envStall = Number(process.env.AI_STALL_MS);
    this.stallMs = options.stallMs ?? (envStall > 0 ? envStall : 60000);
  }

  // ---------- 模型无响应看门狗 ----------

  private clearStall(session: AcpSession): void {
    if (session.stallTimer) clearTimeout(session.stallTimer);
    session.stallTimer = null;
  }

  /** 每一轮等模型时有输出重置计时；一直没输出就判卡住，避免界面无声挂死 */
  private armStall(session: AcpSession): void {
    this.clearStall(session);
    if (this.stallMs <= 0) return;
    session.stallTimer = setTimeout(() => {
      session.stallTimer = null;
      if (!session.active) return;
      session.active = false;
      session.cancelled = false;
      if (session.cancelTimer) clearTimeout(session.cancelTimer);
      session.cancelTimer = null;
      try {
        this.notify('session/cancel', { sessionId: session.id });
      } catch {
        // 进程已退出
      }
      const seconds = Math.round(this.stallMs / 1000);
      const detail = this.stderrTail.trim().split('\n').slice(-3).join(' ').slice(0, 300);
      this.emit({
        type: 'execution',
        sessionID: session.id,
        state: 'failed',
        error: `模型在 ${seconds} 秒内没有任何响应，已中止（当前模型：${session.model || '未知'}）${detail ? `。agent 输出：${detail}` : ''}`,
      });
    }, this.stallMs);
  }

  // ---------- 进程与 JSON-RPC ----------

  private ensureStarted(): Promise<void> {
    if (this.child && this.initialized) return Promise.resolve();
    if (this.starting) return this.starting;
    this.starting = this.start().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private start(): Promise<void> {
    const [bin, ...args] = this.command;
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      let child: ChildProcessWithoutNullStreams;
      try {
        child = spawn(bin, args, {
          cwd: this.cwd,
          env: { ...process.env, ...this.env },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (err) {
        reject(
          new Error(`启动 agent 失败：${err instanceof Error ? err.message : String(err)}`),
        );
        return;
      }
      this.child = child;
      this.initialized = false;
      this.stderrTail = '';

      const rl = readline.createInterface({ input: child.stdout });
      rl.on('line', (line) => this.handleLine(line));
      child.stderr.on('data', (chunk: Buffer) => {
        this.stderrTail = (this.stderrTail + chunk.toString()).slice(-600);
      });
      child.on('error', (err) => {
        fail(
          new Error(
            `启动 agent 失败：${err.message}（命令：${this.commandLabel}，可用 AI_ACP_CMD 指定）`,
          ),
        );
        this.handleExit(child, `agent 启动失败：${err.message}`);
      });
      child.on('exit', (code, signal) => {
        const detail = this.stderrTail.trim();
        const reason = `agent 已退出（${signal ?? `code ${code}`}）${detail ? `：${detail.slice(0, 300)}` : ''}`;
        fail(new Error(reason));
        this.handleExit(child, reason);
      });

      this.request<Record<string, unknown>>(
        'initialize',
        { protocolVersion: 1, clientCapabilities: {} },
        15000,
      )
        .then((result) => {
          if (settled) return;
          settled = true;
          this.initialized = true;
          this.agentCapabilities =
            (result?.agentCapabilities as Record<string, unknown> | undefined) ?? {};
          resolve();
        })
        .catch((err: Error) => {
          fail(err);
          try {
            child.kill();
          } catch {
            // 已退出
          }
        });
    });
  }

  private handleExit(child: ChildProcessWithoutNullStreams, reason: string): void {
    if (this.child !== child) return;
    this.child = null;
    this.initialized = false;
    const err = new Error(reason);
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      pending.reject(err);
    }
    for (const pending of this.pendingPermissions.values()) {
      this.emit({
        type: 'permission-resolved',
        sessionID: pending.sessionID,
        requestID: String(pending.rpcID),
      });
    }
    this.pendingPermissions.clear();
    for (const session of this.sessions.values()) {
      if (!session.active) continue;
      session.active = false;
      if (session.cancelTimer) clearTimeout(session.cancelTimer);
      session.cancelTimer = null;
      this.clearStall(session);
      this.emit({ type: 'execution', sessionID: session.id, state: 'failed', error: reason });
    }
  }

  private write(message: Record<string, unknown>): void {
    const child = this.child;
    if (!child || !child.stdin.writable) throw new Error('agent 未运行');
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private request<T = Record<string, unknown>>(
    method: string,
    params: unknown,
    timeoutMs = 15000,
  ): Promise<T | undefined> {
    const id = ++this.nextId;
    return new Promise<T | undefined>((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(new Error(`ACP ${method} 超时（${timeoutMs}ms）`));
            }, timeoutMs)
          : null;
      this.pending.set(id, {
        resolve: (value) => {
          if (timer) clearTimeout(timer);
          resolve(value as T | undefined);
        },
        reject: (err) => {
          if (timer) clearTimeout(timer);
          reject(err);
        },
      });
      try {
        this.write({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        if (timer) clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private notify(method: string, params: unknown): void {
    this.write({ jsonrpc: '2.0', method, params });
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message: AcpRpcMessage;
    try {
      message = JSON.parse(trimmed) as AcpRpcMessage;
    } catch {
      return;
    }
    if (message.method && message.id !== undefined) {
      this.handleAgentRequest(message);
      return;
    }
    if (message.method) {
      if (message.method === 'session/update') {
        const params = (message.params ?? {}) as { sessionId?: string; update?: AcpUpdate };
        if (params.sessionId && params.update) this.handleUpdate(params.sessionId, params.update);
      }
      return;
    }
    if (message.id === undefined) return;
    const pending = this.pending.get(Number(message.id));
    if (!pending) return;
    this.pending.delete(Number(message.id));
    if (message.error) {
      pending.reject(new Error(message.error.message || `ACP 错误 ${message.error.code ?? ''}`));
    } else {
      pending.resolve(message.result);
    }
  }

  // ---------- 会话与配置 ----------

  private applyConfigOptions(session: AcpSession | null, configOptions?: AcpConfigOption[]): void {
    for (const option of configOptions ?? []) {
      const isModel = option.category === 'model' || option.id === 'model';
      if (!isModel) continue;
      this.modelOptions = Array.isArray(option.options) ? option.options : [];
      if (typeof option.currentValue === 'string') {
        this.agentModel = option.currentValue;
        if (session && !session.model) session.model = option.currentValue;
      }
    }
  }

  private async setModel(sessionID: string, model: string): Promise<void> {
    const result = await this.request<{ configOptions?: AcpConfigOption[] }>(
      'session/set_config_option',
      { sessionId: sessionID, configId: 'model', value: model },
    );
    const session = this.sessions.get(sessionID);
    if (session) session.model = model;
    this.agentModel = model;
    this.applyConfigOptions(session ?? null, result?.configOptions);
  }

  private canDeleteSession(): boolean {
    const caps = this.agentCapabilities.sessionCapabilities as Record<string, unknown> | undefined;
    return Boolean(caps && 'delete' in caps);
  }

  private canCloseSession(): boolean {
    const caps = this.agentCapabilities.sessionCapabilities as Record<string, unknown> | undefined;
    return Boolean(caps && 'close' in caps);
  }

  private async endAgentSession(sessionID: string): Promise<void> {
    if (this.canDeleteSession()) {
      await this.request('session/delete', { sessionId: sessionID }, 3000);
    } else if (this.canCloseSession()) {
      await this.request('session/close', { sessionId: sessionID }, 3000);
    }
  }

  /** 只为拿模型列表开一个探测会话；支持的 agent 会立刻删掉 */
  private async loadModels(): Promise<void> {
    const created = await this.request<{
      sessionId?: string;
      configOptions?: AcpConfigOption[];
    }>('session/new', { cwd: this.cwd, mcpServers: [] });
    const probeID = created?.sessionId;
    this.applyConfigOptions(null, created?.configOptions);
    if (probeID) await this.endAgentSession(probeID).catch(() => {});
  }

  async status(_agent?: string): Promise<AiStatus> {
    const base: AiStatus = {
      available: false,
      provider: this.name,
      cwd: this.cwd,
      model: this.configuredModel,
      models: [],
      permissions: 'ask',
    };
    try {
      await this.ensureStarted();
      if (!this.modelOptions.length) await this.loadModels();
      const models = this.modelOptions.map(toAiModel);
      const model = this.configuredModel || this.agentModel || models[0]?.value || '';
      return { ...base, available: true, model, models };
    } catch (err) {
      return { ...base, reason: err instanceof Error ? err.message : String(err) };
    }
  }

  async create(input: {
    title?: string;
    model?: string;
    permissions: AiPermissionMode;
  }): Promise<string> {
    await this.ensureStarted();
    const created = await this.request<{
      sessionId?: string;
      configOptions?: AcpConfigOption[];
    }>('session/new', { cwd: this.cwd, mcpServers: [] });
    const sid = created?.sessionId;
    if (!sid) throw new Error('agent 没有返回 session id');
    const session: AcpSession = {
      id: sid,
      title: input.title || 'Almanac 会话',
      permissions: input.permissions,
      model: '',
      messages: [],
      turn: null,
      active: false,
      cancelled: false,
      cancelTimer: null,
      stallTimer: null,
    };
    this.sessions.set(sid, session);
    this.applyConfigOptions(session, created?.configOptions);
    const model = input.model || this.configuredModel || session.model;
    if (model) await this.setModel(sid, model);
    return sid;
  }

  async resume(sessionID: string, seedMessages: AiMessage[] = [], model?: string): Promise<void> {
    await this.ensureStarted();
    const result = await this.request<{ configOptions?: AcpConfigOption[] }>(
      'session/load',
      { sessionId: sessionID, cwd: this.cwd, mcpServers: [] },
      30000,
    );
    if (this.sessions.has(sessionID)) return;
    const session: AcpSession = {
      id: sessionID,
      title: 'Almanac 会话',
      permissions: 'ask',
      model: '',
      messages: structuredClone(seedMessages),
      turn: null,
      active: false,
      cancelled: false,
      cancelTimer: null,
      stallTimer: null,
    };
    // 恢复的旧消息带 u-N / a-N 编号，新进程的 seq 要越过它们，否则新轮次会复用旧 id、
    // 前端会把流式内容更新到旧的助手消息上，新一轮只剩「正在思考」
    for (const message of session.messages) {
      const match = /^[ua]-(\d+)$/.exec(message.id);
      if (match) this.seq = Math.max(this.seq, Number(match[1]));
    }
    this.sessions.set(sessionID, session);
    this.applyConfigOptions(session, result?.configOptions);
    if (model && model !== session.model) {
      await this.setModel(sessionID, model).catch(() => {});
    }
  }

  async configure(
    sessionID: string,
    input: { model?: string; permissions?: AiPermissionMode },
  ): Promise<void> {
    const session = this.sessions.get(sessionID);
    if (!session) throw new Error('会话不存在');
    if (input.permissions) session.permissions = input.permissions;
    if (input.model && input.model !== session.model) await this.setModel(sessionID, input.model);
  }

  // ---------- 提问与事件 ----------

  private emit(event: AiEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private ensureAssistantMessage(session: AcpSession): AiMessage {
    if (!session.turn) {
      session.turn = { id: `a-${++this.seq}`, created: false };
    }
    if (!session.turn.created) {
      session.messages.push({ id: session.turn.id, role: 'assistant', text: '' });
      session.turn.created = true;
    }
    return session.messages[session.messages.length - 1];
  }

  private findTool(message: AiMessage, toolID: string): AiTool | undefined {
    return message.tools?.find((tool) => tool.id === toolID);
  }

  private handleUpdate(sessionID: string, update: AcpUpdate): void {
    const session = this.sessions.get(sessionID);
    if (!session) return;
    if (session.active) this.armStall(session);
    const kind = update.sessionUpdate;
    if (kind === 'config_option_update') {
      this.applyConfigOptions(session, update.configOptions);
      return;
    }
    if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
      const delta = textFromContent(update.content);
      if (!delta) return;
      const message = this.ensureAssistantMessage(session);
      const messageID = session.turn?.id ?? message.id;
      if (kind === 'agent_message_chunk') {
        message.text += delta;
        this.emit({ type: 'text', sessionID, messageID, delta });
      } else {
        message.reasoning = (message.reasoning ?? '') + delta;
        this.emit({ type: 'reasoning', sessionID, messageID, delta });
      }
      return;
    }
    if (kind === 'tool_call' || kind === 'tool_call_update') {
      const toolID = update.toolCallId;
      if (!toolID) return;
      const message = this.ensureAssistantMessage(session);
      const messageID = session.turn?.id ?? message.id;
      let tool = this.findTool(message, toolID);
      const status = update.status;
      const name = update.title || update.name || update.kind || tool?.name || 'tool';
      if (!tool) {
        tool = { id: toolID, name, input: update.rawInput ?? {}, status: 'running' };
        message.tools = [...(message.tools ?? []), tool];
      } else {
        tool.name = kind === 'tool_call' ? tool.name : name;
        if (update.rawInput !== undefined) tool.input = update.rawInput;
      }
      if (status === 'completed') {
        const output = textFromContent(update.content) || textFromContent(update.rawOutput);
        tool.status = 'done';
        if (output) tool.output = output;
        this.emit({
          type: 'tool-done',
          sessionID,
          messageID,
          id: toolID,
          ok: true,
          output: output || undefined,
        });
      } else if (status === 'failed' || status === 'error') {
        const error = textFromContent(update.content) || textFromContent(update.rawOutput);
        tool.status = 'error';
        tool.error = error || '工具执行失败';
        this.emit({
          type: 'tool-done',
          sessionID,
          messageID,
          id: toolID,
          ok: false,
          error: tool.error,
        });
      } else {
        this.emit({
          type: 'tool',
          sessionID,
          messageID,
          id: toolID,
          name: tool.name,
          input: tool.input,
        });
      }
    }
  }

  private handleAgentRequest(message: AcpRpcMessage): void {
    if (message.method === 'session/request_permission') {
      const params = (message.params ?? {}) as {
        sessionId?: string;
        toolCall?: AcpToolCall;
        options?: AcpPermissionOption[];
      };
      const sid = params.sessionId ?? '';
      const session = this.sessions.get(sid);
      const options = Array.isArray(params.options) ? params.options : [];
      if (!session) {
        this.write({
          jsonrpc: '2.0',
          id: message.id,
          result: { outcome: { outcome: 'cancelled' } },
        });
        return;
      }
      // 全部允许：不弹卡片，直接挑允许项回复
      if (session.permissions === 'allow') {
        const option = pickPermissionOption(options, 'always') ?? options[0];
        this.write({
          jsonrpc: '2.0',
          id: message.id,
          result: option
            ? { outcome: { outcome: 'selected', optionId: option.optionId } }
            : { outcome: { outcome: 'cancelled' } },
        });
        return;
      }
      // 等用户点卡片不算模型卡住
      this.clearStall(session);
      const requestID = String(message.id);
      this.pendingPermissions.set(requestID, {
        rpcID: message.id as number | string,
        sessionID: sid,
        options,
      });
      const toolCall = params.toolCall ?? {};
      const resources = (toolCall.locations ?? [])
        .map((loc) => loc.path)
        .filter((p): p is string => Boolean(p));
      if (!resources.length && typeof toolCall.rawInput?.path === 'string') {
        resources.push(toolCall.rawInput.path);
      }
      const action = toolCall.kind || toolCall.title || toolCall.name || 'tool';
      this.emit({
        type: 'permission',
        sessionID: sid,
        permission: {
          id: requestID,
          sessionID: sid,
          action,
          resources,
          message: toolCall.title && toolCall.title !== action ? toolCall.title : undefined,
          metadata: {
            tool: toolCall.title || toolCall.name || action,
            input: toolCall.rawInput,
            options: options.map((o) => ({ id: o.optionId, name: o.name, kind: o.kind })),
          },
        },
      });
      return;
    }
    this.write({
      jsonrpc: '2.0',
      id: message.id,
      error: { code: -32601, message: `客户端未实现 ${message.method ?? '请求'}` },
    });
  }

  async prompt(
    sessionID: string,
    text: string,
    context?: AiContext,
    quotes?: AiQuote[],
  ): Promise<void> {
    const session = this.sessions.get(sessionID);
    if (!session) throw new Error('会话不存在');
    if (session.active) throw new Error('上一条消息还在回答，先停止或等它结束');
    await this.ensureStarted();
    const userText = formatPrompt(text, context, quotes);
    const imageBlocks = await quoteImageBlocks(this.cwd, quotes);
    const userID = `u-${++this.seq}`;
    session.messages.push({
      id: userID,
      role: 'user',
      text,
      quotes: quotes?.length ? quotes : undefined,
    });
    const turn: Turn = { id: `a-${++this.seq}`, created: false };
    session.turn = turn;
    session.active = true;
    session.cancelled = false;
    this.emit({ type: 'execution', sessionID, state: 'started' });
    this.armStall(session);
    // session/prompt 一直到这一轮结束才返回（可能几分钟），所以不 await
    const promptBlocks: Array<Record<string, unknown>> = [{ type: 'text', text: userText }];
    promptBlocks.push(...imageBlocks);
    void this.request<{ stopReason?: string }>(
      'session/prompt',
      { sessionId: sessionID, prompt: promptBlocks },
      NO_TIMEOUT,
    )
      .then((result) => {
        // 已经被中断/超时后又开了新一轮时，旧请求的返回不能再改状态
        if (!session.active || session.turn !== turn) return;
        session.active = false;
        if (session.cancelTimer) clearTimeout(session.cancelTimer);
        session.cancelTimer = null;
        this.clearStall(session);
        const cancelled = session.cancelled || result?.stopReason === 'cancelled';
        session.cancelled = false;
        this.emit({
          type: 'execution',
          sessionID,
          state: cancelled ? 'interrupted' : 'succeeded',
        });
      })
      .catch((err: Error) => {
        if (!session.active || session.turn !== turn) return;
        session.active = false;
        if (session.cancelTimer) clearTimeout(session.cancelTimer);
        session.cancelTimer = null;
        this.clearStall(session);
        const cancelled = session.cancelled;
        session.cancelled = false;
        this.emit({
          type: 'execution',
          sessionID,
          state: cancelled ? 'interrupted' : 'failed',
          error: cancelled ? undefined : err.message,
        });
      });
  }

  async interrupt(sessionID: string): Promise<void> {
    const session = this.sessions.get(sessionID);
    if (!session) throw new Error('会话不存在');
    if (!session.active) return;
    session.cancelled = true;
    this.clearStall(session);
    const turn = session.turn;
    try {
      this.notify('session/cancel', { sessionId: sessionID });
    } catch {
      // 进程没了，handleExit 已经发过失败事件
      return;
    }
    // agent 不响应取消时的兜底
    if (session.cancelTimer) clearTimeout(session.cancelTimer);
    session.cancelTimer = setTimeout(() => {
      if (!session.active || session.turn !== turn) return;
      session.active = false;
      session.cancelled = false;
      session.cancelTimer = null;
      this.clearStall(session);
      this.emit({ type: 'execution', sessionID, state: 'interrupted' });
    }, 3000);
  }

  async replyPermission(sessionID: string, requestID: string, decision: AiDecision): Promise<void> {
    const pending = this.pendingPermissions.get(requestID);
    if (!pending || pending.sessionID !== sessionID) throw new Error('权限请求不存在或已处理');
    const option = pickPermissionOption(pending.options, decision);
    this.write({
      jsonrpc: '2.0',
      id: pending.rpcID,
      result: option
        ? { outcome: { outcome: 'selected', optionId: option.optionId } }
        : { outcome: { outcome: 'cancelled' } },
    });
    this.pendingPermissions.delete(requestID);
    this.emit({ type: 'permission-resolved', sessionID, requestID });
    const session = this.sessions.get(sessionID);
    if (session?.active) this.armStall(session);
  }

  async messages(sessionID: string): Promise<AiMessage[]> {
    return structuredClone(this.sessions.get(sessionID)?.messages ?? []);
  }

  hasSession(sessionID: string): boolean {
    return this.sessions.has(sessionID);
  }

  subscribe(listener: (event: AiEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async closeSession(sessionID: string): Promise<void> {
    const session = this.sessions.get(sessionID);
    this.sessions.delete(sessionID);
    for (const [requestID, pending] of this.pendingPermissions) {
      if (pending.sessionID !== sessionID) continue;
      this.pendingPermissions.delete(requestID);
      this.emit({ type: 'permission-resolved', sessionID, requestID });
    }
    if (!session) return;
    if (session.cancelTimer) clearTimeout(session.cancelTimer);
    this.clearStall(session);
    if (session.active) {
      try {
        this.notify('session/cancel', { sessionId: sessionID });
      } catch {
        // 进程已退出
      }
    }
    if (this.child && this.initialized) await this.endAgentSession(sessionID).catch(() => {});
  }

  async close(): Promise<void> {
    const child = this.child;
    this.child = null;
    this.initialized = false;
    for (const session of this.sessions.values()) {
      if (session.cancelTimer) clearTimeout(session.cancelTimer);
      this.clearStall(session);
    }
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      pending.reject(new Error('助手已关闭'));
    }
    this.pendingPermissions.clear();
    this.sessions.clear();
    this.listeners.clear();
    if (child) {
      try {
        child.kill();
      } catch {
        // 已退出
      }
      await new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // 已退出
          }
          resolve();
        }, 1500);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
}
