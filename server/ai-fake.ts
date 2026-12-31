import type {
  AiContext,
  AiDecision,
  AiEvent,
  AiMessage,
  AiPermissionMode,
  AiQuote,
  AiStatus,
} from '../core/ai.ts';
import type { AiProvider } from './ai.ts';

/**
 * 本地演示/测试用的假助手：不调任何模型，按固定剧本回话。
 *
 * - 默认流式回一段 Markdown，带上页面上下文里的文档路径
 * - 问题里带「写」「改」「命令」等字样时先发一条工具调用和权限请求，等页面回复
 * - 仅测试和 `ALMANAC_AI_FAKE=1` 时启用，不联网、不碰文件
 */
export class FakeAiProvider implements AiProvider {
  readonly name = 'fake';
  private listeners = new Set<(event: AiEvent) => void>();
  private sessions = new Map<
    string,
    {
      title: string;
      model: string;
      permissions: AiPermissionMode;
      messages: AiMessage[];
    }
  >();
  private seq = 0;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private pending = new Map<string, (decision: AiDecision) => void>();
  private cwd: string;
  private model: string;

  constructor(options: { cwd?: string; model?: string } = {}) {
    this.cwd = options.cwd ?? '';
    this.model = options.model ?? 'fake/fake-model';
  }

  private later(ms: number, fn: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      fn();
    }, ms);
    this.timers.add(timer);
  }

  private emit(event: AiEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  async status(): Promise<AiStatus> {
    return {
      available: true,
      provider: this.name,
      cwd: this.cwd,
      model: this.model,
      models: [
        { id: 'fake-model', providerID: 'fake', name: 'Fake 演示模型' },
        { id: 'fake-mini', providerID: 'fake', name: 'Fake 轻量模型' },
      ],
      permissions: 'ask',
    };
  }

  async create(input: { title?: string; model?: string; permissions: AiPermissionMode }) {
    const id = `fake-${++this.seq}`;
    this.sessions.set(id, {
      title: input.title || '假助手会话',
      model: input.model || this.model,
      permissions: input.permissions,
      messages: [],
    });
    return id;
  }

  async configure(
    sessionID: string,
    input: { model?: string; permissions?: AiPermissionMode },
  ): Promise<void> {
    const session = this.sessions.get(sessionID);
    if (!session) throw new Error('会话不存在');
    if (input.model) session.model = input.model;
    if (input.permissions) session.permissions = input.permissions;
  }

  private describe(context?: AiContext): string {
    const parts: string[] = [];
    if (context?.title || context?.path) {
      parts.push(`当前文档：${context.title ?? ''}（${context.path ?? ''}）`);
    } else if (context?.route) {
      parts.push(`当前页面：${context.route}`);
    }
    if (context?.selection) parts.push(`选中原文：${context.selection.slice(0, 40)}`);
    return parts.join('；');
  }

  async prompt(
    sessionID: string,
    text: string,
    context?: AiContext,
    quotes?: AiQuote[],
  ): Promise<void> {
    const session = this.sessions.get(sessionID);
    if (!session) throw new Error('会话不存在');
    const userID = `u-${++this.seq}`;
    const assistantID = `a-${++this.seq}`;
    session.messages.push({
      id: userID,
      role: 'user',
      text,
      quotes: quotes?.length ? quotes : undefined,
    });

    const needsApproval =
      session.permissions === 'ask' && /写|改|删除|运行|命令|shell|edit|write/i.test(text);
    const toolID = `t-${++this.seq}`;
    const where = this.describe(context);
    this.later(10, () => {
      this.emit({ type: 'execution', sessionID, state: 'started' });
    });

    const reply = async () => {
      const body = [
        `这是假助手的回答：**${text}**。`,
        '',
        where ? `> ${where}` : '',
        '',
        '| 项目 | 说明 |',
        '| --- | --- |',
        '| 模式 | 演示 |',
      ]
        .filter((line) => line !== '')
        .join('\n');
      const message: AiMessage = { id: assistantID, role: 'assistant', text: '' };
      session.messages.push(message);
      this.emit({ type: 'reasoning', sessionID, messageID: assistantID, delta: '假装思考一下…' });
      for (const chunk of body.match(/[\s\S]{1,8}/g) ?? []) {
        await new Promise((r) => setTimeout(r, 15));
        message.text += chunk;
        this.emit({ type: 'text', sessionID, messageID: assistantID, delta: chunk });
      }
      this.later(10, () => this.emit({ type: 'execution', sessionID, state: 'succeeded' }));
    };

    if (!needsApproval) {
      // 留一点空档，让页面先显示「正在思考」再流式回话（也供 e2e 断言）
      this.later(250, () => void reply());
      return;
    }

    const action = 'edit';
    const permissionID = `p-${++this.seq}`;
    const tool = {
      id: toolID,
      name: 'edit',
      input: { path: context?.path ?? 'demo.md' },
      status: 'running' as const,
    };
    this.later(30, () => {
      this.emit({
        type: 'tool',
        sessionID,
        messageID: assistantID,
        id: toolID,
        name: 'edit',
        input: tool.input,
      });
      this.emit({
        type: 'permission',
        sessionID,
        permission: {
          id: permissionID,
          sessionID,
          action,
          resources: [context?.path ?? 'demo.md'],
          message: '假助手想修改这个文件',
        },
      });
      this.pending.set(permissionID, (decision) => {
        this.emit({ type: 'permission-resolved', sessionID, requestID: permissionID });
        if (decision === 'reject') {
          this.emit({
            type: 'tool-done',
            sessionID,
            messageID: assistantID,
            id: toolID,
            ok: false,
            error: '用户拒绝了这次操作',
          });
          const message: AiMessage = { id: assistantID, role: 'assistant', text: '好的，不改了。' };
          session.messages.push(message);
          this.emit({ type: 'text', sessionID, messageID: assistantID, delta: '好的，不改了。' });
          this.later(10, () => this.emit({ type: 'execution', sessionID, state: 'succeeded' }));
          return;
        }
        this.emit({
          type: 'tool-done',
          sessionID,
          messageID: assistantID,
          id: toolID,
          ok: true,
          output: '已修改（演示）',
        });
        void reply();
      });
    });
  }

  async interrupt(sessionID: string): Promise<void> {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.pending.clear();
    this.emit({ type: 'execution', sessionID, state: 'interrupted' });
  }

  async replyPermission(sessionID: string, requestID: string, decision: AiDecision): Promise<void> {
    const resolve = this.pending.get(requestID);
    if (!resolve) throw new Error('权限请求不存在或已处理');
    this.pending.delete(requestID);
    resolve(decision);
    void sessionID;
  }

  async messages(sessionID: string): Promise<AiMessage[]> {
    return structuredClone(this.sessions.get(sessionID)?.messages ?? []);
  }

  hasSession(sessionID: string): boolean {
    return this.sessions.has(sessionID);
  }

  async resume(sessionID: string, seedMessages: AiMessage[] = [], model?: string): Promise<void> {
    if (this.sessions.has(sessionID)) return;
    this.sessions.set(sessionID, {
      title: '假助手会话',
      model: model || this.model,
      permissions: 'ask',
      messages: structuredClone(seedMessages),
    });
  }

  subscribe(listener: (event: AiEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async closeSession(sessionID: string): Promise<void> {
    this.sessions.delete(sessionID);
  }

  async close(): Promise<void> {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.pending.clear();
    this.listeners.clear();
  }
}
