import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import type {
  AiContext,
  AiQuoteImage,
  AiDecision,
  AiEvent,
  AiMessage,
  AiPermission,
  AiPermissionMode,
  AiStatus,
  AiTool,
} from '../../core/ai.ts';
import { route } from '../router.ts';

const OPEN_STORAGE_KEY = 'almanac.ai.open';

function loadAiOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveAiOpen(open: boolean): void {
  try {
    if (open) localStorage.setItem(OPEN_STORAGE_KEY, '1');
    else localStorage.setItem(OPEN_STORAGE_KEY, '0');
  } catch {
    // 隐私模式等读不到 localStorage
  }
}

/** 助手抽屉开关；顶栏按钮和快捷键都改这里，状态记在本地，刷新后沿用 */
export const aiOpen = signal(loadAiOpen());
aiOpen.subscribe(saveAiOpen);

/** 显式「引用」的一段原文；发送时优先于默认选区。source=chat 表示引用自助手对话 */
export type QuoteSource = {
  text: string;
  path?: string;
  title?: string;
  source?: 'content' | 'chat';
  image?: AiQuoteImage;
};

export const aiQuote = signal<QuoteSource[]>([]);

/** 追加一条引用；完全相同的引用不重复添加，最多保留 20 条 */
export function addAiQuote(item: QuoteSource): void {
  const quotes = aiQuote.value;
  const same = (a: QuoteSource, b: QuoteSource) =>
    a.text === b.text &&
    a.path === b.path &&
    a.title === b.title &&
    a.source === b.source &&
    a.image?.src === b.image?.src &&
    a.image?.alt === b.image?.alt;
  if (quotes.some((q) => same(q, item))) return;
  aiQuote.value = [...quotes, item].slice(-20);
}

const DEFAULT_WIDTH = 520;
const MIN_WIDTH = 400;
const MAX_WIDTH = 760;
/** 停靠时正文至少留出的宽度 */
const MIN_PAGE_WIDTH = 640;
const WIDTH_STORAGE_KEY = 'almanac.ai.width';
const SESSION_STORAGE_KEY = 'almanac.ai.session';

interface AiSessionSummary {
  id: string;
  title: string;
  updated: string;
  messageCount: number;
  archived?: boolean;
}

function loadStoredSession(): string {
  try {
    return localStorage.getItem(SESSION_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function storeSession(id: string): void {
  try {
    if (id) localStorage.setItem(SESSION_STORAGE_KEY, id);
    else localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // 隐私模式等读不到 localStorage
  }
}

function formatHistoryTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const modelKey = (m: { providerID: string; id: string; value?: string }) =>
  m.value ?? `${m.providerID}/${m.id}`;

function AiPicker({
  agent,
  agents,
  model,
  models,
  permission,
  onAgent,
  onModel,
  onPermission,
  disabled,
  agentDisabled,
}: {
  agent: string;
  agents: { id: string; name: string }[];
  model: string;
  models: { value: string; label: string; group?: string }[];
  permission: AiPermissionMode;
  onAgent: (next: string) => void;
  onModel: (next: string) => void;
  onPermission: (next: AiPermissionMode) => void;
  disabled?: boolean;
  agentDisabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    searchRef.current?.focus();
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const agentName =
    agents.find((a) => a.id === agent)?.name || (agent ? agent[0].toUpperCase() + agent.slice(1) : '');
  const current = models.find((m) => m.value === model);
  const fullLabel = current?.label || model || '选择模型';
  const shortLabel = (() => {
    const i = fullLabel.indexOf(' / ');
    return i > 0 ? fullLabel.slice(i + 3) : fullLabel;
  })();
  const permLabel = permission === 'allow' ? '全部允许' : '改动前询问';
  const q = query.trim().toLowerCase();
  const filtered = q
    ? models.filter((m) => `${m.group ?? ''} ${m.label} ${m.value}`.toLowerCase().includes(q))
    : models;

  return (
    <div class="ai-picker" ref={rootRef}>
      <button
        type="button"
        class="ai-picker-btn"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`助手配置：${agentName}，${shortLabel}，${permLabel}`}
        title={`${agentName} · ${fullLabel} · ${permLabel}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span class="ai-picker-sum">
          {agentName ? <span class="ai-picker-agent">{agentName}</span> : null}
          {agentName ? <span class="ai-picker-dot" aria-hidden="true" /> : null}
          <span class="ai-picker-model">{shortLabel}</span>
          <span class="ai-picker-perm">{permLabel}</span>
        </span>
      </button>
      {open ? (
        <div class="ai-picker-panel" role="dialog" aria-label="助手配置">
          <div class="ai-picker-body">
            <div class="ai-picker-agents" role="group" aria-label="Agent">
              {agents.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  class={`ai-picker-agent-item${a.id === agent ? ' selected' : ''}`}
                  disabled={agentDisabled}
                  aria-pressed={a.id === agent}
                  onClick={() => {
                    if (a.id !== agent) onAgent(a.id);
                  }}
                >
                  {a.name}
                </button>
              ))}
            </div>
            <div class="ai-picker-models">
              <div class="ai-picker-search">
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  placeholder="搜索模型…"
                  aria-label="搜索模型"
                  onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
                />
              </div>
              <div class="ai-picker-list" role="listbox" aria-label="模型">
                {filtered.length ? (
                  filtered.map((m) => {
                    const selected = m.value === model;
                    const i = m.label.indexOf(' / ');
                    const group = m.group ?? (i > 0 ? m.label.slice(0, i) : '');
                    const name = i > 0 ? m.label.slice(i + 3) : m.label;
                    return (
                      <button
                        key={m.value}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        class={`ai-picker-opt${selected ? ' selected' : ''}`}
                        onClick={() => {
                          setOpen(false);
                          if (!selected) onModel(m.value);
                        }}
                      >
                        <span class="ai-picker-opt-name">{name}</span>
                        {group ? <span class="ai-picker-opt-group">{group}</span> : null}
                      </button>
                    );
                  })
                ) : (
                  <div class="ai-picker-empty">没有匹配的模型</div>
                )}
              </div>
            </div>
          </div>
          <div class="ai-picker-foot">
            <span class="ai-picker-foot-label">权限</span>
            <div class="ai-picker-perms" role="group" aria-label="权限">
              <button
                type="button"
                class={`ai-picker-chip${permission === 'ask' ? ' selected' : ''}`}
                aria-pressed={permission === 'ask'}
                onClick={() => onPermission('ask')}
              >
                改动前询问
              </button>
              <button
                type="button"
                class={`ai-picker-chip${permission === 'allow' ? ' selected' : ''}`}
                aria-pressed={permission === 'allow'}
                onClick={() => onPermission('allow')}
              >
                全部允许
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function loadWidth(): number {
  try {
    const saved = Number(localStorage.getItem(WIDTH_STORAGE_KEY));
    if (saved >= MIN_WIDTH && saved <= MAX_WIDTH) return saved;
  } catch {
    // 隐私模式等读不到 localStorage
  }
  return DEFAULT_WIDTH;
}

function saveWidth(width: number): void {
  try {
    localStorage.setItem(WIDTH_STORAGE_KEY, String(Math.round(width)));
  } catch {
    // 忽略
  }
}

function clampWidth(width: number): number {
  const max = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - MIN_PAGE_WIDTH));
  return Math.max(MIN_WIDTH, Math.min(max, width));
}

/** 当前页面能提供的上下文：文档路径、标题和选中的原文 */
export function currentContext(): AiContext {
  const r = route.value;
  const path =
    r.name === 'doc' || r.name === 'task'
      ? r.path
      : r.name === 'day'
        ? `daily/${r.date.slice(0, 4)}/${r.date}.md`
        : undefined;
  const title =
    (document.querySelector('#pagehead h1') as HTMLElement | null)?.textContent?.trim() ||
    undefined;
  let selection: string | undefined;
  const sel = window.getSelection();
  const content = document.getElementById('content');
  if (sel && !sel.isCollapsed && content && sel.anchorNode && content.contains(sel.anchorNode)) {
    const text = sel.toString().trim();
    if (text) selection = text.slice(0, 4000);
  }
  let routeLabel = location.hash || '#/';
  if (r.name === 'doc' && r.path.startsWith('learning/')) routeLabel = '文档阅读页';
  else if (r.name === 'day') routeLabel = `工作日志 ${r.date}`;
  return { path, title, selection, route: routeLabel };
}

async function postJson<T>(url: string, body: unknown, method = 'POST'): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
  return data;
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // 非安全上下文或没有权限时退回选中复制
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

/** 助手回复按站点 Markdown 样式渲染；流式时防抖，失败退回纯文本 */
function AssistantText({ sessionID, text }: { sessionID: string; text: string }) {
  const [html, setHtml] = useState('');
  useEffect(() => {
    if (!sessionID || !text) {
      setHtml('');
      return;
    }
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        const out = await postJson<{ html?: string }>(
          `/api/ai/session/${encodeURIComponent(sessionID)}/render`,
          { text },
        );
        if (alive && out.html) setHtml(out.html);
      } catch {
        if (alive) setHtml('');
      }
    }, 220);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [sessionID, text]);
  if (!html && !text) return null;
  if (!html) return <div class="ai-text plain">{text}</div>;
  return <div class="md ai-text" dangerouslySetInnerHTML={{ __html: html }} />;
}

function toolSummary(tool: AiTool): string {
  const input = tool.input as Record<string, unknown> | undefined;
  if (!input || typeof input !== 'object') return '';
  for (const key of ['filePath', 'path', 'command', 'pattern', 'query', 'url', 'description']) {
    const value = input[key];
    if (typeof value === 'string' && value)
      return value.length > 120 ? `${value.slice(0, 120)}…` : value;
  }
  return '';
}

function ToolCard({ tool }: { tool: AiTool }) {
  const detail = JSON.stringify(tool.input ?? {}, null, 2);
  const output = tool.output ?? tool.error ?? '';
  return (
    <details class={`ai-tool ${tool.status}`}>
      <summary>
        <span class="ai-tool-dot" aria-hidden="true" />
        <span class="ai-tool-name">{tool.name}</span>
        <span class="ai-tool-brief">{toolSummary(tool)}</span>
        <span class="ai-tool-state">
          {tool.status === 'running' ? '执行中…' : tool.status === 'done' ? '完成' : '失败'}
        </span>
      </summary>
      {detail !== '{}' ? <pre class="ai-tool-pre">{detail}</pre> : null}
      {output ? <pre class="ai-tool-pre">{output.slice(0, 4000)}</pre> : null}
    </details>
  );
}

/** 思考与执行过程：默认折叠，标题行只显示最新进展，点开才看完整内容 */
function ProcessBlock({
  reasoning,
  tools,
  streaming,
}: {
  reasoning?: string;
  tools?: AiTool[];
  streaming: boolean;
}) {
  const [open, setOpen] = useState(false);
  const tos = tools ?? [];
  const runningTool = tos.find((t) => t.status === 'running');
  const lastTool = tos[tos.length - 1];
  const lastReasoningLine = (reasoning ?? '').trim().split(/\r?\n/).filter(Boolean).pop() ?? '';
  let summary: string;
  if (runningTool) {
    const brief = toolSummary(runningTool);
    summary = `${runningTool.name}${brief ? ` ${brief}` : ''} · 执行中…`;
  } else if (lastTool && lastTool.status !== 'running') {
    const brief = toolSummary(lastTool);
    summary = `${lastTool.name}${brief ? ` ${brief}` : ''} · ${lastTool.status === 'done' ? '完成' : '失败'}`;
  } else if (lastReasoningLine) {
    summary = lastReasoningLine;
  } else {
    summary = streaming ? '正在思考…' : '完成';
  }
  return (
    <div class={`ai-process${streaming ? ' running' : ''}${open ? ' open' : ''}`}>
      <button
        type="button"
        class="ai-process-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span class="ai-tool-dot" aria-hidden="true" />
        <span class="ai-process-label">思考与执行</span>
        <span class="ai-process-brief" title={summary}>
          {summary}
        </span>
        <span class="ai-process-chevron" aria-hidden="true">
          ▸
        </span>
      </button>
      <div class="ai-process-collapse" aria-hidden={!open}>
        <div class="ai-process-body">
          {reasoning ? <div class="ai-reasoning-text">{reasoning}</div> : null}
          {tos.map((tool) => (
            <ToolCard key={tool.id} tool={tool} />
          ))}
        </div>
      </div>
    </div>
  );
}

function MessageView({
  sessionID,
  message,
  streaming,
  onQuote,
}: {
  sessionID: string;
  message: AiMessage;
  streaming: boolean;
  onQuote: (text: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await copyText(message.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const userActions = message.text ? (
    <div class="ai-msg-actions">
      <button type="button" class="ai-msg-act" onClick={() => onQuote(message.text)}>
        引用
      </button>
      <button type="button" class="ai-msg-act" onClick={() => void copy()}>
        {copied ? '已复制' : '复制'}
      </button>
    </div>
  ) : null;
  if (message.role === 'user') {
    return (
      <div class="ai-msg user">
        <div class="ai-bubble">
          {message.quotes?.length ? (
            <div class="ai-msg-quotes">
              {message.quotes.map((item, index) => (
                <div
                  class="ai-msg-quote"
                  key={`${item.path ?? ''}-${item.image?.src ?? ''}-${index}`}
                  title={item.title || item.path}
                >
                  <span class="ai-quote-tag">引用</span>
                  {item.image ? (
                    <span class="ai-quote-image">
                      <img
                        src={item.image.src}
                        alt={item.image.alt || '引用图片'}
                        loading="lazy"
                      />
                      {item.image.alt ? (
                        <span class="ai-quote-image-alt">{item.image.alt}</span>
                      ) : null}
                    </span>
                  ) : null}
                  {item.text ? <span class="ai-msg-quote-text">{item.text}</span> : null}
                </div>
              ))}
            </div>
          ) : null}
          {message.text}
        </div>
        {userActions}
      </div>
    );
  }
  const actions = message.text ? (
    <div class="ai-msg-actions">
      <button type="button" class="ai-msg-act" onClick={() => onQuote(message.text)}>
        引用
      </button>
      <button type="button" class="ai-msg-act" onClick={() => void copy()}>
        {copied ? '已复制' : '复制'}
      </button>
    </div>
  ) : null;
  return (
    <div class="ai-msg assistant">
      {message.reasoning || message.tools?.length ? (
        <ProcessBlock reasoning={message.reasoning} tools={message.tools} streaming={streaming} />
      ) : null}
      {message.text ? <AssistantText sessionID={sessionID} text={message.text} /> : null}
      {streaming && !message.text && !message.tools?.length && !message.reasoning ? (
        <div class="ai-typing" role="status" aria-label="助手正在思考">
          <span />
          <span />
          <span />
        </div>
      ) : null}
      {!streaming ? actions : null}
    </div>
  );
}

function PermissionCard({
  permission,
  onDecide,
}: {
  permission: AiPermission;
  onDecide: (decision: AiDecision) => void;
}) {
  const detail = permission.metadata ? JSON.stringify(permission.metadata, null, 2) : '';
  return (
    <div class="ai-perm" role="alert">
      <div class="ai-perm-head">
        <strong>需要确认</strong>
        <span class="ai-perm-action">{permission.action || '操作'}</span>
      </div>
      {permission.resources.length ? (
        <div class="ai-perm-res">{permission.resources.join('\n')}</div>
      ) : null}
      {permission.message ? <p class="ai-perm-msg">{permission.message}</p> : null}
      {detail && detail !== '{}' ? (
        <details class="ai-perm-more">
          <summary>详细信息</summary>
          <pre class="ai-tool-pre">{detail}</pre>
        </details>
      ) : null}
      <div class="ai-perm-actions">
        <button type="button" class="ai-btn primary" onClick={() => onDecide('once')}>
          允许一次
        </button>
        <button type="button" class="ai-btn" onClick={() => onDecide('always')}>
          始终允许
        </button>
        <button type="button" class="ai-btn danger" onClick={() => onDecide('reject')}>
          拒绝
        </button>
      </div>
    </div>
  );
}

/** 正文或助手对话选区旁的「引用到助手」：点一下把选中原文带进输入框，打开助手 */
export function QuotePicker() {
  const [pick, setPick] = useState<{
    text: string;
    rect: DOMRect;
    source: 'content' | 'chat';
    title?: string;
  } | null>(null);

  useEffect(() => {
    /** 选区落在正文里，或助手对话的消息气泡里 */
    const locateSelection = (): {
      source: 'content' | 'chat';
      title?: string;
      rect: DOMRect;
      text: string;
    } | null => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
      const range = sel.getRangeAt(0);
      const container =
        range.commonAncestorContainer.nodeType === 1
          ? (range.commonAncestorContainer as Element)
          : range.commonAncestorContainer.parentElement;
      if (!container) return null;
      const text = sel.toString().trim();
      if (!text) return null;
      const content = document.getElementById('content');
      if (content?.contains(range.commonAncestorContainer)) {
        return { source: 'content', rect: range.getBoundingClientRect(), text };
      }
      const msg = container.closest('.ai-panel .ai-msg');
      if (msg) {
        return {
          source: 'chat',
          title: msg.classList.contains('user') ? '我的提问' : '助手回复',
          rect: range.getBoundingClientRect(),
          text,
        };
      }
      return null;
    };
    const onSelection = () => {
      const found = locateSelection();
      if (!found) {
        setPick(null);
        return;
      }
      setPick({ ...found, text: found.text.slice(0, 4000) });
    };
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.ai-quote-pick')) return;
      // 拖选 / 双击选词后浏览器还会补一个 click，别马上把刚出现的按钮清掉
      if (locateSelection()) return;
      setPick(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPick(null);
    };
    const onScroll = () => setPick(null);
    document.addEventListener('mouseup', onSelection);
    document.addEventListener('keyup', onSelection);
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      document.removeEventListener('mouseup', onSelection);
      document.removeEventListener('keyup', onSelection);
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  if (!pick) return null;
  const left = Math.max(60, Math.min(pick.rect.left + pick.rect.width / 2, window.innerWidth - 60));
  const top = Math.min(pick.rect.bottom + 10, window.innerHeight - 44);
  const quote = () => {
    const text = pick.text;
    setPick(null);
    if (pick.source === 'chat') {
      addAiQuote({ text, title: pick.title, source: 'chat' });
    } else {
      const ctx = currentContext();
      addAiQuote({ text, path: ctx.path, title: ctx.title, source: 'content' });
    }
    aiOpen.value = true;
    window.setTimeout(() => {
      document
        .querySelector<HTMLTextAreaElement>('.ai-panel textarea, .ai-compose-dock textarea')
        ?.focus();
    }, 0);
  };
  return (
    <button
      type="button"
      class="ai-quote-pick"
      style={{ left: `${left}px`, top: `${top}px` }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={quote}
    >
      引用到助手
    </button>
  );
}

const SUGGESTIONS = ['总结这篇文档的要点', '这个仓库最近改了什么？', '帮我找相关的日志和任务'];

export function Assistant() {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [sessionID, setSessionID] = useState('');
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [permissions, setPermissions] = useState<AiPermission[]>([]);
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [permissionMode, setPermissionMode] = useState<AiPermissionMode>('ask');
  const [model, setModel] = useState('');
  const [agent, setAgent] = useState('');
  const [context, setContext] = useState<AiContext | null>(null);
  const [contextDismissed, setContextDismissed] = useState(false);
  const [width, setWidth] = useState(loadWidth);
  const [expanded, setExpanded] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [history, setHistory] = useState<AiSessionSummary[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [liveSession, setLiveSession] = useState(true);
  const [resumable, setResumable] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const sessionRef = useRef('');
  const runningSessionRef = useRef('');
  const atBottomRef = useRef(true);
  const forceScrollRef = useRef(false);

  const open = aiOpen.value;
  const quote = aiQuote.value;

  useEffect(() => {
    sessionRef.current = sessionID;
    runningSessionRef.current = sessionID;
  }, [sessionID]);

  // 给 html 加状态类：宽屏停靠右侧并推开正文，放大时独占整页
  useEffect(() => {
    const rootEl = document.documentElement;
    rootEl.classList.toggle('ai-open', open && !expanded);
    rootEl.classList.toggle('ai-expanded', open && expanded);
    rootEl.style.setProperty('--ai-w', `${width}px`);
    return () => {
      rootEl.classList.remove('ai-open', 'ai-expanded');
    };
  }, [open, expanded, width]);

  // 窗口变窄时把存下来的宽度压回到正文留得下的范围
  useEffect(() => {
    if (!open) return;
    const onResize = () => setWidth((w) => clampWidth(w));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open]);

  // 把底部输入框（含引用/上下文卡片）的实际高度暴露给 CSS，正文留出等量空白避免被压住
  useEffect(() => {
    const dock = dockRef.current;
    const rootEl = document.documentElement;
    if (!dock) return;
    const update = () => rootEl.style.setProperty('--ai-dock-h', `${dock.getBoundingClientRect().height}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(dock);
    return () => {
      observer.disconnect();
      rootEl.style.removeProperty('--ai-dock-h');
    };
  }, []);

  // 页面加载时就取一次服务状态，底部输入框无需先打开助手
  useEffect(() => {
    if (status) return;
    let alive = true;
    fetch('/api/ai/status')
      .then((res) => res.json() as Promise<AiStatus>)
      .then((st) => {
        if (!alive) return;
        setStatus(st);
        setAgent(st.agent || st.provider);
        setModel((prev) => prev || st.model);
        setPermissionMode(st.permissions);
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, [status]);

  const loadHistory = async () => {
    try {
      const out = await fetch('/api/ai/sessions').then(
        (res) => res.json() as Promise<{ sessions?: AiSessionSummary[] }>,
      );
      setHistory(Array.isArray(out.sessions) ? out.sessions : []);
    } catch {
      // 历史加载失败不挡住当前对话
    }
  };

  // 启动时恢复上次会话，并拉一次历史列表
  useEffect(() => {
    let alive = true;
    void loadHistory();
    if (sessionRef.current) return;
    const saved = loadStoredSession();
    if (!saved) return;
    fetch(`/api/ai/session/${encodeURIComponent(saved)}/messages`)
      .then(
        (res) => res.json() as Promise<{ messages?: AiMessage[]; live?: boolean; resumable?: boolean; error?: string }>,
      )
      .then((out) => {
        if (!alive || sessionRef.current) return;
        const msgs = Array.isArray(out.messages) ? out.messages : [];
        if (!msgs.length) {
          storeSession('');
          return;
        }
        sessionRef.current = saved;
        runningSessionRef.current = saved;
        setSessionID(saved);
        setMessages(msgs);
        setLiveSession(out.live !== false);
        setResumable(Boolean(out.resumable));
        forceScrollRef.current = true;
      })
      .catch(() => {
        // 读不到就保持空对话
      });
    return () => {
      alive = false;
    };
  }, []);

  // 事件流：只认当前会话
  useEffect(() => {
    const source = new EventSource('/api/ai/events');
    source.addEventListener('ai', (raw) => {
      const event = JSON.parse((raw as MessageEvent<string>).data) as AiEvent;
      const sid = runningSessionRef.current;
      if (!sid || event.sessionID !== sid) return;
      if (event.type === 'execution') {
        if (event.state === 'started') {
          setRunning(true);
          setError('');
        } else {
          setRunning(false);
          if (event.state === 'failed') setError(event.error || '助手执行失败');
          void loadHistory();
        }
      } else if (event.type === 'text' || event.type === 'reasoning') {
        setMessages((prev) => {
          const next = [...prev];
          let i = next.findIndex((m) => m.id === event.messageID);
          if (i < 0) {
            next.push({ id: event.messageID || `live-${Date.now()}`, role: 'assistant', text: '' });
            i = next.length - 1;
          }
          const msg = next[i];
          next[i] =
            event.type === 'text'
              ? { ...msg, text: msg.text + event.delta }
              : { ...msg, reasoning: (msg.reasoning ?? '') + event.delta };
          return next;
        });
      } else if (event.type === 'tool') {
        setMessages((prev) => {
          const next = [...prev];
          let i = next.findIndex((m) => m.id === event.messageID);
          if (i < 0) {
            next.push({ id: event.messageID || `live-${Date.now()}`, role: 'assistant', text: '' });
            i = next.length - 1;
          }
          const msg = next[i];
          const tools = [...(msg.tools ?? [])];
          const tool: AiTool = {
            id: event.id,
            name: event.name,
            input: event.input,
            status: 'running',
          };
          const at = tools.findIndex((t) => t.id === event.id);
          if (at >= 0) tools[at] = tool;
          else tools.push(tool);
          next[i] = { ...msg, tools };
          return next;
        });
      } else if (event.type === 'tool-done') {
        setMessages((prev) =>
          prev.map((msg) =>
            msg.role !== 'assistant' || !msg.tools?.some((t) => t.id === event.id)
              ? msg
              : {
                  ...msg,
                  tools: msg.tools.map((t) =>
                    t.id === event.id
                      ? {
                          ...t,
                          status: event.ok ? 'done' : 'error',
                          output: event.output ? (t.output ?? '') + event.output : t.output,
                          error: event.error,
                        }
                      : t,
                  ),
                },
          ),
        );
      } else if (event.type === 'permission') {
        setPermissions((prev) =>
          prev.some((p) => p.id === event.permission.id) ? prev : [...prev, event.permission],
        );
      } else if (event.type === 'permission-resolved') {
        setPermissions((prev) => prev.filter((p) => p.id !== event.requestID));
      }
    });
    return () => source.close();
  }, []);

  // 自动滚到底部：只在用户本来就在底部或刚发送时跟随；展开执行记录或往上翻时不打扰
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const readingProcess = Boolean(el.querySelector('.ai-process.open'));
    if (forceScrollRef.current || (atBottomRef.current && !readingProcess)) {
      el.scrollTop = el.scrollHeight;
      forceScrollRef.current = false;
    }
  }, [messages, permissions, running]);

  // 思考计时：模型慢的时候让等待有数
  useEffect(() => {
    if (!running) {
      setElapsed(0);
      return;
    }
    const started = Date.now();
    setElapsed(0);
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [running]);

  // 输入框随内容长高，到上限后内部滚动
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [input, open]);

  // 路由变化后重新读取页面上下文，并恢复“附带上下文”
  useEffect(() => {
    const refresh = () => {
      setContext(currentContext());
      setContextDismissed(false);
    };
    refresh();
    const onSel = () => setContext(currentContext());
    window.addEventListener('hashchange', refresh);
    document.addEventListener('mouseup', onSel);
    document.addEventListener('keyup', onSel);
    return () => {
      window.removeEventListener('hashchange', refresh);
      document.removeEventListener('mouseup', onSel);
      document.removeEventListener('keyup', onSel);
    };
  }, [route.value]);

  // 展开对话或放大时聚焦输入框
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (expanded) setExpanded(false);
        else aiOpen.value = false;
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [expanded]);

  const scrollToBottom = () => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    atBottomRef.current = true;
    setAtBottom(true);
  };

  const onListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    atBottomRef.current = near;
    setAtBottom(near);
  };

  const startResize = (e: PointerEvent) => {
    if (expanded) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    let next = width;
    document.body.classList.add('ai-resizing');
    const move = (ev: PointerEvent) => {
      next = clampWidth(startWidth + (startX - ev.clientX));
      setWidth(next);
    };
    const up = () => {
      document.body.classList.remove('ai-resizing');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      saveWidth(next);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const onResizeKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const step = e.shiftKey ? 40 : 20;
    const next = clampWidth(width + (e.key === 'ArrowLeft' ? step : -step));
    setWidth(next);
    saveWidth(next);
  };

  const resetWidth = () => {
    setWidth(DEFAULT_WIDTH);
    saveWidth(DEFAULT_WIDTH);
  };

  const ensureSession = async (): Promise<string> => {
    if (sessionRef.current) return sessionRef.current;
    const out = await postJson<{ id: string }>('/api/ai/session', {
      title: 'Almanac 助手',
      agent: agent || undefined,
      model,
      permissions: permissionMode,
    });
    sessionRef.current = out.id;
    setSessionID(out.id);
    setLiveSession(true);
    setResumable(false);
    storeSession(out.id);
    return out.id;
  };

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || sending || running) return;
    if (!status?.available) return;
    setSending(true);
    setError('');
    try {
      const sid = await ensureSession();
      // 发送时现取一次上下文，避免页面刚渲染时缓存的标题/选区还没跟上
      const base = currentContext();
      const quotes = aiQuote.value;
      const contentRef = quotes.find((item) => item.source !== 'chat');
      const combinedText = quotes
        .map((item) => item.text.trim())
        .filter(Boolean)
        .join('\n\n');
      const ctx = quotes.length
        ? {
            ...base,
            path: contentRef ? (contentRef.path ?? base.path) : undefined,
            title: contentRef
              ? (contentRef.title ?? base.title)
              : (quotes[0]?.title ?? '助手回复'),
            selection: combinedText || undefined,
          }
        : contextDismissed
          ? undefined
          : base;
      forceScrollRef.current = true;
      aiOpen.value = true;
      const sentQuotes = quotes.length ? quotes.map((item) => ({ ...item })) : undefined;
      const optimisticID = `user-${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        { id: optimisticID, role: 'user', text: question, quotes: sentQuotes },
      ]);
      setInput('');
      aiQuote.value = [];
      try {
        await postJson(`/api/ai/session/${encodeURIComponent(sid)}/prompt`, {
          text: question,
          context: ctx ?? {},
          quotes: sentQuotes,
        });
      } catch (err) {
        // 服务重启或瞬时断连时请求可能根本没到后端：撤回乐观消息，把问题放回输入框方便直接重发
        setMessages((prev) => prev.filter((m) => m.id !== optimisticID));
        setInput((prev) => prev || question);
        if (sentQuotes) {
          for (const item of sentQuotes.slice().reverse()) addAiQuote(item);
        }
        throw err;
      }
      setRunning(true);
      setLiveSession(true);
      setResumable(false);
      inputRef.current?.focus();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(
        /failed to fetch|network/i.test(message)
          ? '连不上 Almanac 服务（可能正在重启），问题已放回输入框，稍后重发即可'
          : message,
      );
    } finally {
      setSending(false);
    }
  };

  const addImages = (files: File[]) => {
    const images = files.filter((file) => file.type.startsWith('image/'));
    for (const file of images.slice(0, 10)) {
      const reader = new FileReader();
      reader.onload = () => {
        const src = typeof reader.result === 'string' ? reader.result : '';
        if (!src) return;
        addAiQuote({
          text: '',
          title: file.name || '截图',
          source: 'chat',
          image: { src, alt: file.name || '截图' },
        });
      };
      reader.readAsDataURL(file);
    }
  };

  const stop = async () => {
    if (!sessionID) return;
    try {
      await postJson(`/api/ai/session/${encodeURIComponent(sessionID)}/interrupt`, {});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const decide = async (permission: AiPermission, decision: AiDecision) => {
    try {
      await postJson(`/api/ai/session/${encodeURIComponent(sessionID)}/permission`, {
        requestID: permission.id,
        decision,
      });
      setPermissions((prev) => prev.filter((p) => p.id !== permission.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const newSession = async () => {
    sessionRef.current = '';
    setSessionID('');
    setMessages([]);
    setPermissions([]);
    setRunning(false);
    setError('');
    setLiveSession(true);
    setShowHistory(false);
    aiQuote.value = [];
    storeSession('');
    atBottomRef.current = true;
    setAtBottom(true);
    inputRef.current?.focus();
  };

  const openSession = async (id: string) => {
    if (running || sending) return;
    try {
      const out = await fetch(`/api/ai/session/${encodeURIComponent(id)}/messages`).then(
        (res) => res.json() as Promise<{ messages?: AiMessage[]; live?: boolean; resumable?: boolean; error?: string }>,
      );
      sessionRef.current = id;
      runningSessionRef.current = id;
      setSessionID(id);
      setMessages(Array.isArray(out.messages) ? out.messages : []);
      setLiveSession(out.live !== false);
      setResumable(Boolean(out.resumable));
      setPermissions([]);
      setRunning(false);
      setError('');
      setShowHistory(false);
      storeSession(id);
      forceScrollRef.current = true;
      atBottomRef.current = true;
      setAtBottom(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleHistory = () => {
    const next = !showHistory;
    setShowHistory(next);
    if (next) void loadHistory();
  };

  const setArchived = async (id: string, archived: boolean) => {
    try {
      await postJson(`/api/ai/session/${encodeURIComponent(id)}`, { archived }, 'PATCH');
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const deleteSession = async (id: string, title: string) => {
    if (!window.confirm(`删除历史对话「${title}」？删除后不能恢复。`)) return;
    try {
      await postJson(`/api/ai/session/${encodeURIComponent(id)}`, {}, 'DELETE');
      if (id === sessionRef.current) await newSession();
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const changeAgent = async (next: string) => {
    if (next === agent || running || sending) return;
    try {
      // 每个 agent 各自维护会话和模型列表；换 agent 就从新对话开始
      if (sessionRef.current) await newSession();
      const res = await fetch(`/api/ai/status?agent=${encodeURIComponent(next)}`);
      const st = (await res.json()) as AiStatus;
      setAgent(next);
      setStatus(st);
      setModel(st.model);
      setPermissionMode(st.permissions);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const changeModel = async (next: string) => {
    setModel(next);
    if (sessionID) {
      try {
        await postJson(
          `/api/ai/session/${encodeURIComponent(sessionID)}`,
          { model: next },
          'PATCH',
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const changePermissionMode = async (next: AiPermissionMode) => {
    setPermissionMode(next);
    if (sessionID) {
      try {
        await postJson(
          `/api/ai/session/${encodeURIComponent(sessionID)}`,
          { permissions: next },
          'PATCH',
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const ctxPath = context?.path ?? (route.value.name === 'doc' ? route.value.path : '');
  const ctxLabel = context?.title || ctxPath || context?.route || '当前页面';
  const ctxTitle = context?.title && ctxPath ? `${context.title} · ${ctxPath}` : ctxLabel;
  const lastMessage = messages[messages.length - 1];
  const visibleHistory = history.filter((item) => Boolean(item.archived) === showArchived);
  const quoteMessage = (text: string) => {
    const trimmed = text.trim().slice(0, 4000);
    if (!trimmed) return;
    addAiQuote({ text: trimmed, title: '助手回复', source: 'chat' });
    aiOpen.value = true;
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };
  // 右侧对话面板保持原布局；底部输入框单独固定常驻，不打开面板也能直接提问
  return (
    <>
      <aside
        class={`ai-panel${open ? ' open' : ''}${expanded ? ' expanded' : ''}`}
        aria-label="Almanac 助手"
        aria-hidden={!open}
      >
        <hr
          class="ai-resize"
          aria-orientation="vertical"
          aria-label="调整助手宽度"
          aria-valuenow={width}
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={MAX_WIDTH}
          tabIndex={0}
          title="拖动调整宽度，双击还原"
          onPointerDown={(e) => startResize(e)}
          onDblClick={resetWidth}
          onKeyDown={(e) => onResizeKey(e)}
        />
        <header class="ai-head">
          <div class="ai-title">
            <span class="ai-mark" aria-hidden="true" />
            <h2>Almanac 助手</h2>
          </div>
          <div class="ai-head-actions">
            <button
              type="button"
              class={`ai-icon-btn${showHistory ? ' active' : ''}`}
              title="历史对话"
              aria-pressed={showHistory}
              onClick={toggleHistory}
            >
              历史
            </button>
            <button
              type="button"
              class="ai-icon-btn"
              title="新对话"
              onClick={() => void newSession()}
            >
              新对话
            </button>
            <button
              type="button"
              class={`ai-icon-btn${expanded ? ' active' : ''}`}
              title={expanded ? '还原到侧栏' : '放大到整页'}
              aria-label={expanded ? '还原助手' : '放大助手'}
              aria-pressed={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? '还原' : '放大'}
            </button>
            <button
              type="button"
              class="ai-icon-btn ai-close"
              title="收起对话（输入框常驻底部，Esc）"
              aria-label="收起助手对话"
              onClick={() => {
                aiOpen.value = false;
                setExpanded(false);
                setShowHistory(false);
              }}
            >
              ×
            </button>
          </div>
        </header>

        {status && !status.available ? (
          <div class="ai-offline">
            <strong>助手暂时不可用</strong>
            <p>{status.reason || `没有连上 ${agent || 'agent'}`}</p>
            <p class="ai-offline-hint">
              确认 {agent || 'opencode'} 的 ACP 适配器可用后重试，或用 AI_ACP_AGENTS 指定 agent。
            </p>
          </div>
        ) : null}

        <div class="ai-list-wrap">
          {showHistory ? (
            <section class="ai-history" aria-label="历史对话">
              <div class="ai-history-tabs">
                <button
                  type="button"
                  class={`ai-history-tab${!showArchived ? ' active' : ''}`}
                  onClick={() => setShowArchived(false)}
                >
                  对话
                </button>
                <button
                  type="button"
                  class={`ai-history-tab${showArchived ? ' active' : ''}`}
                  onClick={() => setShowArchived(true)}
                >
                  已归档（{history.filter((h) => h.archived).length}）
                </button>
              </div>
              {visibleHistory.length ? (
                visibleHistory.map((item) => (
                  <div
                    key={item.id}
                    class={`ai-history-item${item.id === sessionID ? ' active' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => void openSession(item.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void openSession(item.id);
                    }}
                  >
                    <span class="ai-history-title">{item.title}</span>
                    <span class="ai-history-meta">
                      {formatHistoryTime(item.updated)} · {item.messageCount} 条消息
                    </span>
                    <span class="ai-history-actions">
                      <button
                        type="button"
                        class="ai-history-act"
                        onClick={(e) => {
                          e.stopPropagation();
                          void setArchived(item.id, !item.archived);
                        }}
                      >
                        {item.archived ? '取消归档' : '归档'}
                      </button>
                      <button
                        type="button"
                        class="ai-history-act danger"
                        onClick={(e) => {
                          e.stopPropagation();
                          void deleteSession(item.id, item.title);
                        }}
                      >
                        删除
                      </button>
                    </span>
                  </div>
                ))
              ) : (
                <p class="ai-history-empty">
                  {showArchived ? '没有已归档的对话。' : '还没有历史对话。'}
                </p>
              )}
            </section>
          ) : (
            <div class="ai-list" ref={listRef} onScroll={onListScroll}>
              <div
                class={`ai-stream${!messages.length && status?.available ? ' empty' : ''}`}
                aria-live="polite"
              >
                {!messages.length && status?.available ? (
                  <div class="ai-empty">
                    <span class="ai-empty-mark" aria-hidden="true" />
                    <h3>有什么可以帮你？</h3>
                    <p>我可以读这个仓库里的日志、任务和文档；需要改动文件或执行命令时会先问你。</p>
                    <div class="ai-sugs">
                      {SUGGESTIONS.map((s) => (
                        <button
                          type="button"
                          key={s}
                          class="ai-sug"
                          disabled={running || sending}
                          onClick={() => void send(s)}
                        >
                          <span>{s}</span>
                          <span class="ai-sug-arrow" aria-hidden="true">
                            →
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
                {messages.map((msg) => (
                  <MessageView
                    key={msg.id}
                    sessionID={sessionID}
                    message={msg}
                    streaming={running && msg.role === 'assistant' && msg === lastMessage}
                    onQuote={quoteMessage}
                  />
                ))}
                {running && lastMessage?.role !== 'assistant' ? (
                  <div class="ai-msg assistant">
                    <div class="ai-wait" role="status">
                      <span class="ai-typing" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                      </span>
                      正在思考{elapsed > 0 ? `… ${elapsed}s` : '…'}
                    </div>
                  </div>
                ) : null}
                {permissions.map((permission) => (
                  <PermissionCard
                    key={permission.id}
                    permission={permission}
                    onDecide={(decision) => void decide(permission, decision)}
                  />
                ))}
              </div>
            </div>
          )}
          {!showHistory && !atBottom && messages.length ? (
            <button type="button" class="ai-jump" onClick={scrollToBottom}>
              回到底部 ↓
            </button>
          ) : null}
        </div>

        {!liveSession ? (
          <div class="ai-archived" role="status">
            {resumable
              ? '这是历史记录，发送问题会自动恢复并继续这次对话。'
              : '这是历史记录，服务重启后旧会话不能继续；直接输入问题会开启新对话。'}
          </div>
        ) : null}
        {error ? <div class="ai-error">{error}</div> : null}
      </aside>

      <div class="ai-compose-dock" ref={dockRef}>
        <footer class="ai-foot">
          <div class="ai-foot-in">
            {quote.length ? (
              <div class="ai-quotes">
                {quote.map((item, index) => (
                  <div
                    class="ai-quote"
                    key={`${item.path ?? ''}-${item.image?.src ?? ''}-${index}`}
                    title={item.title || item.path}
                  >
                    <span class="ai-quote-tag">引用</span>
                    {item.image ? (
                      <span class="ai-quote-image">
                        <img src={item.image.src} alt={item.image.alt || '引用图片'} />
                        <span class="ai-quote-image-alt">
                          图片{item.image.alt ? ` · ${item.image.alt}` : ''}
                        </span>
                      </span>
                    ) : null}
                    {item.text ? (
                      <span class="ai-quote-text" title={item.text}>
                        {item.text.replace(/\s+/g, ' ')}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      class="ai-quote-x"
                      aria-label="移除引用"
                      title="移除引用"
                      onClick={() =>
                        (aiQuote.value = aiQuote.value.filter((_, i) => i !== index))
                      }
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            {context && !contextDismissed ? (
              <div class="ai-ctx">
                <span class="ai-ctx-tag">上下文</span>
                <span class="ai-ctx-text" title={ctxTitle}>
                  {ctxLabel}
                  {ctxPath && context.title ? ` · ${ctxPath}` : ''}
                  {context.selection ? ` · 已选 ${context.selection.length} 字` : ''}
                </span>
                <button
                  type="button"
                  class="ai-ctx-x"
                  aria-label="不附带页面上下文"
                  title="不附带页面上下文"
                  onClick={() => setContextDismissed(true)}
                >
                  ×
                </button>
              </div>
            ) : null}
            <div class="ai-compose">
              <div class="ai-compose-row">
                <div class="ai-compose-left">
                  <div class="ai-controls">
                    <AiPicker
                      agent={agent}
                      agents={
                        status?.agents?.length
                          ? status.agents
                          : [{ id: agent || status?.provider || '', name: agent || status?.provider || '' }]
                      }
                      model={model}
                      models={[
                        ...(!status?.models.some((m) => modelKey(m) === model) && model
                          ? [{ value: model, label: model }]
                          : []),
                        ...(status?.models ?? []).map((m) => ({
                          value: modelKey(m),
                          label: m.name || modelKey(m),
                        })),
                      ]}
                      permission={permissionMode}
                      disabled={!status?.available}
                      agentDisabled={running || sending}
                      onAgent={(next) => void changeAgent(next)}
                      onModel={(next) => void changeModel(next)}
                      onPermission={(next) => void changePermissionMode(next)}
                    />
                  </div>
                </div>
                <textarea
                  ref={inputRef}
                  rows={1}
                  value={input}
                  placeholder={
                    status?.available
                      ? liveSession
                        ? '问点什么…（Enter 发送，Shift+Enter 换行，可粘贴截图）'
                        : '问点什么…（发送继续这次对话）'
                      : '助手未连接'
                  }
                  disabled={!status?.available}
                  onInput={(e) => setInput((e.target as HTMLTextAreaElement).value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                      e.preventDefault();
                      void send(input);
                    }
                  }}
                  onPaste={(e) => {
                    const files = Array.from(e.clipboardData?.files ?? []).filter((f) =>
                      f.type.startsWith('image/'),
                    );
                    if (!files.length) return;
                    e.preventDefault();
                    addImages(files);
                  }}
                  onDragOver={(e) => {
                    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    const files = Array.from(e.dataTransfer?.files ?? []);
                    if (!files.some((f) => f.type.startsWith('image/'))) return;
                    e.preventDefault();
                    addImages(files);
                  }}
                />
                <div class="ai-compose-bar">
                  {running ? (
                    <button type="button" class="ai-btn danger ai-send" onClick={() => void stop()}>
                      停止
                    </button>
                  ) : (
                    <button
                      type="button"
                      class="ai-btn primary ai-send"
                      disabled={!input.trim() || sending || !status?.available}
                      onClick={() => void send(input)}
                    >
                      {sending ? '发送中…' : '发送'}
                    </button>
                  )}
                </div>
              </div>
            </div>
            <div class="ai-foot-note">
              {status?.available
                ? `工作目录：${status.cwd}`
                : '助手默认使用 OpenCode（`opencode acp`），工作目录是内容仓库'}
            </div>
          </div>
        </footer>
      </div>
    </>
  );
}
