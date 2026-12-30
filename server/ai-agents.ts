import { existsSync } from 'node:fs';
import path from 'node:path';
import type {
  AiContext,
  AiDecision,
  AiEvent,
  AiMessage,
  AiPermissionMode,
  AiQuote,
  AiStatus,
} from '../core/ai.ts';
import { type AiProvider, parseCommand } from './ai.ts';

export interface AgentSpec {
  id: string;
  name: string;
  command: string;
}

const AGENT_LABELS: Record<string, string> = {
  opencode: 'OpenCode',
  codex: 'Codex',
  claude: 'Claude Code',
};

/** 从 PATH 找可执行文件；找不到时返回 false，用于隐藏没装的 agent */
export function commandExists(command: string): boolean {
  const argv = parseCommand(command);
  const bin = argv[0];
  if (!bin) return false;
  if (bin.includes('/')) return existsSync(bin);
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  return dirs.some((dir) => existsSync(path.join(dir, bin)));
}

/**
 * 解析可用的 ACP agent 列表：
 * AI_ACP_AGENTS 形如 `opencode=opencode acp;codex=codex-acp`，显式指定时全部保留；
 * 未配置时探测常见 ACP agent（opencode / codex / claude），只保留命令存在的。
 */
export function resolveAgentSpecs(env = process.env): AgentSpec[] {
  const raw = env.AI_ACP_AGENTS?.trim();
  if (raw) {
    const specs: AgentSpec[] = [];
    for (const part of raw.split(';')) {
      const item = part.trim();
      if (!item) continue;
      const i = item.indexOf('=');
      const id = (i > 0 ? item.slice(0, i) : item).trim();
      const command = (i > 0 ? item.slice(i + 1) : item).trim();
      if (!id || !command) continue;
      specs.push({ id, name: AGENT_LABELS[id] ?? id, command });
    }
    if (specs.length) return specs;
  }
  const candidates: AgentSpec[] = [
    { id: 'opencode', name: 'OpenCode', command: env.AI_ACP_CMD || 'opencode acp' },
    { id: 'codex', name: 'Codex', command: 'codex-acp' },
    { id: 'claude', name: 'Claude Code', command: 'claude-agent-acp' },
  ];
  const found = candidates.filter((spec) => commandExists(spec.command));
  return found.length ? found : [candidates[0]];
}

/**
 * 多 agent 路由：每个 agent 一个独立 provider 进程，会话记住自己属于哪个 agent。
 * 没选过 agent 时用列表里第一个；模型和模型 key 由各自 agent 自己提供。
 */
export class AgentPool implements AiProvider {
  readonly name = 'agents';
  private providers = new Map<string, AiProvider>();
  private sessions = new Map<string, string>();
  private listeners = new Set<(event: AiEvent) => void>();
  private unsubs = new Map<string, () => void>();

  private readonly specs: AgentSpec[];
  private readonly make: (spec: AgentSpec) => AiProvider;

  constructor(specs: AgentSpec[], make: (spec: AgentSpec) => AiProvider) {
    if (!specs.length) throw new Error('没有可用的 agent');
    this.specs = specs;
    this.make = make;
  }

  private spec(id?: string): AgentSpec {
    const found = id ? this.specs.find((s) => s.id === id) : undefined;
    if (id && !found) throw new Error(`未知 agent：${id}`);
    return found ?? this.specs[0];
  }

  private provider(id?: string): AiProvider {
    const spec = this.spec(id);
    let provider = this.providers.get(spec.id);
    if (!provider) {
      provider = this.make(spec);
      this.providers.set(spec.id, provider);
      const off = provider.subscribe((event) => {
        for (const listener of this.listeners) listener(event);
      });
      this.unsubs.set(spec.id, off);
    }
    return provider;
  }

  private forSession(sessionID: string): AiProvider {
    const id = this.sessions.get(sessionID);
    if (!id) throw new Error('会话不存在');
    return this.provider(id);
  }

  async status(agent?: string): Promise<AiStatus> {
    const spec = this.spec(agent);
    const st = await this.provider(spec.id).status();
    return {
      ...st,
      provider: spec.id,
      agent: spec.id,
      agents: this.specs.map((s) => ({ id: s.id, name: s.name })),
    };
  }

  async create(input: {
    title?: string;
    model?: string;
    permissions: AiPermissionMode;
    agent?: string;
  }): Promise<string> {
    const spec = this.spec(input.agent);
    const id = await this.provider(spec.id).create(input);
    this.sessions.set(id, spec.id);
    return id;
  }

  configure(
    sessionID: string,
    input: { model?: string; permissions?: AiPermissionMode },
  ): Promise<void> {
    return this.forSession(sessionID).configure!(sessionID, input);
  }

  prompt(sessionID: string, text: string, context?: AiContext, quotes?: AiQuote[]): Promise<void> {
    return this.forSession(sessionID).prompt(sessionID, text, context, quotes);
  }

  interrupt(sessionID: string): Promise<void> {
    return this.forSession(sessionID).interrupt(sessionID);
  }

  replyPermission(
    sessionID: string,
    requestID: string,
    decision: AiDecision,
  ): Promise<void> {
    return this.forSession(sessionID).replyPermission(sessionID, requestID, decision);
  }

  messages(sessionID: string): Promise<AiMessage[]> {
    const id = this.sessions.get(sessionID);
    return id ? this.provider(id).messages(sessionID) : Promise.resolve([]);
  }

  hasSession(sessionID: string): boolean {
    const id = this.sessions.get(sessionID);
    if (!id) return false;
    return this.provider(id).hasSession?.(sessionID) ?? true;
  }

  async resume(
    sessionID: string,
    seedMessages?: AiMessage[],
    model?: string,
    agent?: string,
  ): Promise<void> {
    const spec = this.spec(agent);
    await this.provider(spec.id).resume?.(sessionID, seedMessages, model);
    this.sessions.set(sessionID, spec.id);
  }

  subscribe(listener: (event: AiEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async closeSession(sessionID: string): Promise<void> {
    const id = this.sessions.get(sessionID);
    this.sessions.delete(sessionID);
    if (id) await this.provider(id).closeSession?.(sessionID);
  }

  async close(): Promise<void> {
    for (const unsub of this.unsubs.values()) unsub();
    for (const provider of this.providers.values()) await provider.close();
  }
}
