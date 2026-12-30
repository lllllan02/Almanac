/** 助手前后端共用的数据类型与事件协议 */

export type AiPermissionMode = 'ask' | 'allow';

export interface AiModel {
  id: string;
  providerID: string;
  name: string;
  /** agent 认的原样模型值（ACP 的 model 选项）；不填时用 providerID/id */
  value?: string;
}

export interface AiAgent {
  id: string;
  name: string;
}

export interface AiStatus {
  available: boolean;
  provider: string;
  /** 当前选中的 agent（opencode / codex / claude…） */
  agent?: string;
  agents?: AiAgent[];
  reason?: string;
  cwd: string;
  model: string;
  models: AiModel[];
  permissions: AiPermissionMode;
}

/** 提问时附带的页面上下文 */
export interface AiContext {
  path?: string;
  title?: string;
  selection?: string;
  route?: string;
}

export interface AiTool {
  id: string;
  name: string;
  input?: unknown;
  status: 'running' | 'done' | 'error';
  output?: string;
  error?: string;
}

export interface AiQuoteImage {
  /** 浏览器可直接显示的地址（通常是 /attachments/... 或外部图片 URL） */
  src: string;
  alt?: string;
  /** 内容仓库里的相对路径，交给助手读取原图 */
  path?: string;
}

export interface AiQuote {
  text: string;
  path?: string;
  title?: string;
  image?: AiQuoteImage;
}

export interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** 这条提问附带的正文/对话/图片引用，可有多条，发出去后在气泡里保留 */
  quotes?: AiQuote[];
  reasoning?: string;
  tools?: AiTool[];
}

export interface AiPermission {
  id: string;
  sessionID: string;
  action: string;
  resources: string[];
  message?: string;
  metadata?: Record<string, unknown>;
}

export type AiDecision = 'once' | 'always' | 'reject';

/** 服务端推给浏览器的事件（经 provider 适配层归一化） */
export type AiEvent =
  | {
      type: 'execution';
      sessionID: string;
      state: 'started' | 'succeeded' | 'failed' | 'interrupted';
      error?: string;
    }
  | { type: 'text'; sessionID: string; messageID: string; delta: string }
  | { type: 'reasoning'; sessionID: string; messageID: string; delta: string }
  | {
      type: 'tool';
      sessionID: string;
      messageID: string;
      id: string;
      name: string;
      input: unknown;
    }
  | {
      type: 'tool-done';
      sessionID: string;
      messageID: string;
      id: string;
      ok: boolean;
      output?: string;
      error?: string;
    }
  | { type: 'permission'; sessionID: string; permission: AiPermission }
  | { type: 'permission-resolved'; sessionID: string; requestID: string };
