import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AiMessage, AiPermissionMode } from '../core/ai.ts';
import type { AiProvider } from './ai.ts';

/** 助手会话历史：列表页和刷新页面后都能找回之前问过什么 */
export interface AiHistorySummary {
  id: string;
  title: string;
  created: string;
  updated: string;
  messageCount: number;
  archived?: boolean;
}

interface HistorySession {
  id: string;
  title: string;
  created: string;
  updated: string;
  model?: string;
  agent?: string;
  permissions: AiPermissionMode;
  messages: AiMessage[];
  /** 首次提问后替换掉默认标题 */
  titled: boolean;
  /** 归档后默认不出现在历史列表里，可切回查看 */
  archived?: boolean;
}

interface HistoryFile {
  root: string;
  sessions: HistorySession[];
}

const DEFAULT_TITLES = new Set(['', '新对话', 'Almanac 助手', 'Almanac 会话', '假助手会话']);

function now(): string {
  return new Date().toISOString();
}

function snippet(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 32 ? `${flat.slice(0, 32)}…` : flat || '新对话';
}

/**
 * 助手历史落盘在工具层之外的状态目录（不写内容仓库）。
 * 写文件走临时文件 + rename，避免进程中断留下半个 JSON。
 */
export class AiHistory {
  private file: string;
  private root: string;
  private sessions = new Map<string, HistorySession>();
  private writeTimer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> | null = null;
  private dirty = false;
  private pending = new Map<string, ReturnType<typeof setTimeout>>();
  private providers = new WeakSet<AiProvider>();
  private unsubscribe = new WeakMap<AiProvider, () => void>();

  private constructor(file: string, root: string) {
    this.file = file;
    this.root = root;
  }

  static async open(file: string, root: string): Promise<AiHistory> {
    const history = new AiHistory(file, root);
    try {
      const raw = JSON.parse(await readFile(file, 'utf8')) as Partial<HistoryFile>;
      if (raw && Array.isArray(raw.sessions)) {
        for (const session of raw.sessions) {
          if (!session || typeof session.id !== 'string') continue;
          history.sessions.set(session.id, {
            id: session.id,
            title: typeof session.title === 'string' ? session.title : '新对话',
            created: typeof session.created === 'string' ? session.created : now(),
            updated: typeof session.updated === 'string' ? session.updated : now(),
            model: typeof session.model === 'string' ? session.model : undefined,
            agent: typeof session.agent === 'string' ? session.agent : undefined,
            permissions: session.permissions === 'allow' ? 'allow' : 'ask',
            messages: Array.isArray(session.messages)
              ? session.messages.map((message) => {
                  // 旧版本只存单条 quote，读回来统一成 quotes 数组
                  const legacy = message as AiMessage & { quote?: AiMessage['quotes'] extends Array<infer Q> ? Q : never };
                  const { quote, ...rest } = legacy;
                  if (!Array.isArray(rest.quotes) && quote) rest.quotes = [quote];
                  return rest;
                })
              : [],
            titled: Boolean(session.titled),
            archived: Boolean(session.archived),
          });
        }
      }
    } catch {
      // 文件不存在或损坏就当没有历史
    }
    return history;
  }

  /** 订阅 provider 事件，在一轮结束或流式过程中给会话补快照 */
  attach(ai: AiProvider): void {
    if (this.providers.has(ai)) return;
    this.providers.add(ai);
    this.unsubscribe.set(
      ai,
      ai.subscribe((event) => {
        if (!event.sessionID) return;
        const terminal =
          event.type === 'execution' &&
          (event.state === 'succeeded' ||
            event.state === 'failed' ||
            event.state === 'interrupted');
        if (terminal) void this.snapshot(ai, event.sessionID);
        else this.scheduleSnapshot(ai, event.sessionID);
      }),
    );
  }

  detach(ai: AiProvider): void {
    const off = this.unsubscribe.get(ai);
    if (off) off();
    this.providers.delete(ai);
  }

  private scheduleSnapshot(ai: AiProvider, sessionID: string): void {
    const old = this.pending.get(sessionID);
    if (old) clearTimeout(old);
    this.pending.set(
      sessionID,
      setTimeout(() => {
        this.pending.delete(sessionID);
        void this.snapshot(ai, sessionID);
      }, 250),
    );
  }

  private async snapshot(ai: AiProvider, sessionID: string): Promise<void> {
    if (!this.sessions.has(sessionID)) return;
    try {
      const messages = await ai.messages(sessionID);
      this.setMessages(sessionID, messages);
    } catch {
      // provider 已关闭时忽略
    }
  }

  ensure(
    id: string,
    input: { title?: string; model?: string; agent?: string; permissions: AiPermissionMode },
  ): void {
    const existing = this.sessions.get(id);
    if (existing) {
      if (input.model) existing.model = input.model;
      if (input.agent) existing.agent = input.agent;
      existing.permissions = input.permissions;
      this.touch(existing);
      return;
    }
    const t = now();
    const title = input.title?.trim() || '新对话';
    this.sessions.set(id, {
      id,
      title,
      created: t,
      updated: t,
      model: input.model || undefined,
      agent: input.agent || undefined,
      permissions: input.permissions,
      messages: [],
      titled: !DEFAULT_TITLES.has(title),
    });
    this.persist();
  }

  configure(id: string, input: { model?: string; permissions?: AiPermissionMode }): void {
    const session = this.sessions.get(id);
    if (!session) return;
    if (input.model) session.model = input.model;
    if (input.permissions) session.permissions = input.permissions;
    this.touch(session);
  }

  retitle(id: string, text: string): void {
    const session = this.sessions.get(id);
    if (!session || session.titled) return;
    session.title = snippet(text);
    session.titled = true;
    this.touch(session);
  }

  private touch(session: HistorySession): void {
    session.updated = now();
    this.persist();
  }

  setMessages(id: string, messages: AiMessage[]): void {
    const session = this.sessions.get(id);
    if (!session) return;
    session.messages = messages;
    session.updated = now();
    this.persist();
  }

  list(): AiHistorySummary[] {
    return [...this.sessions.values()]
      .sort((a, b) => b.updated.localeCompare(a.updated))
      .map((s) => ({
        id: s.id,
        title: s.title,
        created: s.created,
        updated: s.updated,
        messageCount: s.messages.length,
        archived: Boolean(s.archived),
      }));
  }

  /** 归档 / 取消归档历史会话 */
  setArchived(id: string, archived: boolean): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;
    session.archived = archived;
    this.touch(session);
    return true;
  }

  /** 永久删除历史会话 */
  remove(id: string): boolean {
    const removed = this.sessions.delete(id);
    if (removed) this.persist();
    return removed;
  }

  messages(id: string): AiMessage[] {
    return structuredClone(this.sessions.get(id)?.messages ?? []);
  }

  has(id: string): boolean {
    return this.sessions.has(id);
  }

  model(id: string): string | undefined {
    return this.sessions.get(id)?.model;
  }

  agent(id: string): string | undefined {
    return this.sessions.get(id)?.agent;
  }

  private persist(): void {
    this.dirty = true;
    if (this.writeTimer) return;
    this.writeTimer = setTimeout(() => {
      this.writeTimer = null;
      void this.flush();
    }, 100);
  }

  async flush(): Promise<void> {
    if (!this.dirty) {
      if (this.writing) await this.writing;
      return;
    }
    if (this.writing) {
      await this.writing;
      return this.flush();
    }
    this.dirty = false;
    const payload: HistoryFile = {
      root: this.root,
      sessions: [...this.sessions.values()],
    };
    const text = `${JSON.stringify(payload, null, 2)}\n`;
    this.writing = (async () => {
      await mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await writeFile(tmp, text, 'utf8');
      await rename(tmp, this.file);
    })()
      .catch(() => {
        // 状态目录不可写时不影响助手对话
      })
      .finally(() => {
        this.writing = null;
      });
    await this.writing;
  }

  async close(): Promise<void> {
    if (this.writeTimer) {
      clearTimeout(this.writeTimer);
      this.writeTimer = null;
    }
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
    await this.flush();
  }
}
