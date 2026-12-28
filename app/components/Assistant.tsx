import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import type {
  AiContext,
  AiDecision,
  AiEvent,
  AiMessage,
  AiPermission,
  AiPermissionMode,
  AiStatus,
  AiTool,
} from '../../core/ai.ts';
import { route } from '../router.ts';

/** 助手抽屉开关；顶栏按钮和快捷键都改这里 */
export const aiOpen = signal(false);

/** 正文里显式「引用」的一段原文；发送时优先于默认选区 */
export const aiQuote = signal<{ text: string; path?: string; title?: string } | null>(null);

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
    <details
      class={`ai-process${streaming ? ' running' : ''}`}
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>
        <span class="ai-tool-dot" aria-hidden="true" />
        <span class="ai-process-label">思考与执行</span>
        <span class="ai-process-brief" title={summary}>
          {summary}
        </span>
        <span class="ai-process-chevron" aria-hidden="true">
          ▸
        </span>
      </summary>
      <div class="ai-process-body">
        {reasoning ? <div class="ai-reasoning-text">{reasoning}</div> : null}
        {tos.map((tool) => (
          <ToolCard key={tool.id} tool={tool} />
        ))}
      </div>
    </details>
  );
}

function MessageView({
  sessionID,
  message,
  streaming,
}: {
  sessionID: string;
  message: AiMessage;
  streaming: boolean;
}) {
  const [copied, setCopied] = useState(false);
  if (message.role === 'user') {
    return (
      <div class="ai-msg user">
        <div class="ai-bubble">
          {message.quote ? (
            <div class="ai-msg-quote" title={message.quote.title || message.quote.path}>
              <span class="ai-quote-tag">引用</span>
              <span class="ai-msg-quote-text">{message.quote.text}</span>
            </div>
          ) : null}
          {message.text}
        </div>
      </div>
    );
  }
  const copy = async () => {
    await copyText(message.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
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
      {message.text && !streaming ? (
        <div class="ai-msg-actions">
          <button type="button" class="ai-msg-act" onClick={() => void copy()}>
            {copied ? '已复制' : '复制'}
          </button>
        </div>
      ) : null}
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

/** 正文选区旁的「引用到助手」：点一下把选中原文带进输入框，打开助手 */
export function QuotePicker() {
  const [pick, setPick] = useState<{ text: string; rect: DOMRect } | null>(null);

  useEffect(() => {
    const onSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        setPick(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const content = document.getElementById('content');
      if (!content || !content.contains(range.commonAncestorContainer)) {
        setPick(null);
        return;
      }
      const text = sel.toString().trim();
      if (!text) {
        setPick(null);
        return;
      }
      setPick({ text: text.slice(0, 4000), rect: range.getBoundingClientRect() });
    };
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.ai-quote-pick')) return;
      // 拖选 / 双击选词后浏览器还会补一个 click，别马上把刚出现的按钮清掉
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.rangeCount) {
        const content = document.getElementById('content');
        if (content?.contains(sel.getRangeAt(0).commonAncestorContainer)) return;
      }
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
    const ctx = currentContext();
    const text = pick.text;
    setPick(null);
    aiQuote.value = { text, path: ctx.path, title: ctx.title };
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
  const [context, setContext] = useState<AiContext | null>(null);
  const [contextDismissed, setContextDismissed] = useState(false);
  const [width, setWidth] = useState(loadWidth);
  const [expanded, setExpanded] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [history, setHistory] = useState<AiSessionSummary[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [liveSession, setLiveSession] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);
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

  // 页面加载时就取一次服务状态，底部输入框无需先打开助手
  useEffect(() => {
    if (status) return;
    let alive = true;
    fetch('/api/ai/status')
      .then((res) => res.json() as Promise<AiStatus>)
      .then((st) => {
        if (!alive) return;
        setStatus(st);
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
        (res) => res.json() as Promise<{ messages?: AiMessage[]; live?: boolean; error?: string }>,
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
        forceScrollRef.current = true;
        aiOpen.value = true;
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

  // 自动滚到底部：只在用户本来就在底部或刚发送时跟随；往上翻时不打扰
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (forceScrollRef.current || atBottomRef.current) {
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
      model,
      permissions: permissionMode,
    });
    sessionRef.current = out.id;
    setSessionID(out.id);
    setLiveSession(true);
    storeSession(out.id);
    return out.id;
  };

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || sending || running) return;
    if (!status?.available || !liveSession) return;
    setSending(true);
    setError('');
    try {
      const sid = await ensureSession();
      // 发送时现取一次上下文，避免页面刚渲染时缓存的标题/选区还没跟上
      const base = currentContext();
      const ctx = quote
        ? {
            ...base,
            path: quote.path ?? base.path,
            title: quote.title ?? base.title,
            selection: quote.text,
          }
        : contextDismissed
          ? undefined
          : base;
      forceScrollRef.current = true;
      aiOpen.value = true;
      const sentQuote = quote ? { ...quote } : undefined;
      setMessages((prev) => [
        ...prev,
        { id: `user-${Date.now()}`, role: 'user', text: question, quote: sentQuote },
      ]);
      setInput('');
      aiQuote.value = null;
      await postJson(`/api/ai/session/${encodeURIComponent(sid)}/prompt`, {
        text: question,
        context: ctx ?? {},
        quote: sentQuote,
      });
      setRunning(true);
      inputRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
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
    aiQuote.value = null;
    storeSession('');
    atBottomRef.current = true;
    setAtBottom(true);
    inputRef.current?.focus();
  };

  const openSession = async (id: string) => {
    if (running || sending) return;
    try {
      const out = await fetch(`/api/ai/session/${encodeURIComponent(id)}/messages`).then(
        (res) => res.json() as Promise<{ messages?: AiMessage[]; live?: boolean; error?: string }>,
      );
      sessionRef.current = id;
      runningSessionRef.current = id;
      setSessionID(id);
      setMessages(Array.isArray(out.messages) ? out.messages : []);
      setLiveSession(out.live !== false);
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
  // 右侧对话面板保持原布局；底部输入框单独固定常驻，不打开面板也能直接提问
  return (
    <>
      {open ? (
        <aside class={`ai-panel${expanded ? ' expanded' : ''}`} aria-label="Almanac 助手">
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
              <p>{status.reason || '没有连上 ACP agent'}</p>
              <p class="ai-offline-hint">
                确认 `opencode acp` 可用，或用 AI_ACP_CMD 指定别的 ACP agent 后重试。
              </p>
            </div>
          ) : null}

          <div class="ai-list-wrap">
            {showHistory ? (
              <section class="ai-history" aria-label="历史对话">
                {history.length ? (
                  history.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      class={`ai-history-item${item.id === sessionID ? ' active' : ''}`}
                      onClick={() => void openSession(item.id)}
                    >
                      <span class="ai-history-title">{item.title}</span>
                      <span class="ai-history-meta">
                        {formatHistoryTime(item.updated)} · {item.messageCount} 条消息
                      </span>
                    </button>
                  ))
                ) : (
                  <p class="ai-history-empty">还没有历史对话。</p>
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
                      <p>
                        我可以读这个仓库里的日志、任务和文档；需要改动文件或执行命令时会先问你。
                      </p>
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
              这是历史记录，仅可查看；点「新对话」继续提问。
            </div>
          ) : null}
          {error ? <div class="ai-error">{error}</div> : null}
        </aside>
      ) : null}

      <div class="ai-compose-dock">
        <footer class="ai-foot">
          <div class="ai-foot-in">
            <div class="ai-compose">
              {quote ? (
                <div class="ai-quote">
                  <span class="ai-quote-tag">引用</span>
                  <span class="ai-quote-text" title={quote.text}>
                    {quote.text.replace(/\s+/g, ' ')}
                  </span>
                  <button
                    type="button"
                    class="ai-quote-x"
                    aria-label="移除引用"
                    title="移除引用"
                    onClick={() => (aiQuote.value = null)}
                  >
                    ×
                  </button>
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
              <div class="ai-compose-row">
                <div class="ai-compose-left">
                  <div class="ai-controls">
                    <label class="ai-control">
                      <span>模型</span>
                      <select
                        value={model}
                        disabled={!status?.available || !status.models.length}
                        onChange={(e) => void changeModel((e.target as HTMLSelectElement).value)}
                      >
                        {!status?.models.some((m) => modelKey(m) === model) && model ? (
                          <option value={model}>{model}</option>
                        ) : null}
                        {(status?.models ?? []).map((m) => (
                          <option key={modelKey(m)} value={modelKey(m)}>
                            {m.name || modelKey(m)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label class="ai-control">
                      <span>权限</span>
                      <select
                        value={permissionMode}
                        disabled={!status?.available}
                        onChange={(e) =>
                          void changePermissionMode(
                            (e.target as HTMLSelectElement).value as AiPermissionMode,
                          )
                        }
                      >
                        <option value="ask">改动前询问</option>
                        <option value="allow">全部允许</option>
                      </select>
                    </label>
                  </div>
                </div>
                <textarea
                  ref={inputRef}
                  rows={1}
                  value={input}
                  placeholder={
                    !liveSession
                      ? '历史记录仅可查看'
                      : status?.available
                        ? '问点什么…（Enter 发送，Shift+Enter 换行）'
                        : '助手未连接'
                  }
                  disabled={!status?.available || !liveSession}
                  onInput={(e) => setInput((e.target as HTMLTextAreaElement).value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                      e.preventDefault();
                      void send(input);
                    }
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
                      disabled={!liveSession || !input.trim() || sending || !status?.available}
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
                : '助手默认通过 ACP 启 `opencode acp`，工作目录是内容仓库'}
            </div>
          </div>
        </footer>
      </div>
    </>
  );
}
