import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { AiContext, AiDecision, AiEvent, AiPermissionMode, AiQuote } from '../core/ai.ts';
import {
  AnnotationError,
  addAnnotation,
  removeAnnotation,
  updateAnnotation,
} from '../core/annotations.ts';
import { renderMarkdown } from '../core/markdown/render.ts';
import { setReadMark } from '../core/read.ts';
import {
  addSubtask,
  createTaskMarkdown,
  deleteSubtask,
  editSubtask,
  isValidSlug,
  restoreSubtask,
  restoreTask,
  softDeleteSubtask,
  softDeleteTask,
  type TaskPatch,
  TaskWriteError,
  toggleSubtaskDone,
  updateTask,
} from '../core/task-write.ts';
import type { AiProvider } from './ai.ts';
import type { AiHistory } from './ai-history.ts';
import type { Store } from './index.ts';
import { getMail, listMail } from './mail.ts';
import { Repo } from './repo.ts';
import { listSchedule } from './schedule.ts';
import { listTodos, setTodoDone } from './todos.ts';

export interface EventHub {
  subscribe(res: ServerResponse): void;
  broadcast(data: Record<string, unknown>): void;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

export function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

export async function serveStatic(
  res: ServerResponse,
  dir: string,
  urlPath: string,
): Promise<void> {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const abs = path.resolve(dir, rel);
  const inside = path.relative(dir, abs);
  if (inside.startsWith('..') || path.isAbsolute(inside)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  try {
    const buf = await readFile(abs);
    res.writeHead(200, {
      'content-type': MIME[path.extname(abs)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(buf);
  } catch {
    res.writeHead(404, { 'content-type': MIME['.html'] });
    res.end('not found');
  }
}

async function serveAttachment(res: ServerResponse, root: string, name: string): Promise<void> {
  const type = MIME[path.extname(name).toLowerCase()];
  if (!type || !/^[\w-][\w.-]*$/.test(name)) return json(res, 404, { error: '图片不存在' });
  const repo = new Repo(root);
  const abs = await repo.safeAttachment(name);
  if (!abs) return json(res, 403, { error: '路径越界' });
  res.writeHead(200, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(await readFile(abs));
}

/** 解析 JSON 请求体，超过上限直接拒绝 */
export async function readJson(
  req: IncomingMessage,
  maxBytes = 256 * 1024,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > maxBytes) throw new AnnotationError('请求体太大');
    chunks.push(buf);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    return parsed as Record<string, unknown>;
  } catch {
    throw new AnnotationError('请求格式不对');
  }
}

function stamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function str(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function localDate(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 助手接口：/api/ai/* 全部走注入的 AiProvider，不直接碰具体 agent */
async function handleAi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ai: AiProvider | undefined,
  store: Store,
  history?: AiHistory,
): Promise<void> {
  if (!ai) return json(res, 503, { error: '助手未配置' });
  const p = url.pathname;
  const method = req.method ?? 'GET';

  if (p === '/api/ai/status' && method === 'GET') {
    return json(res, 200, await ai.status(url.searchParams.get('agent') || undefined));
  }
  if (p === '/api/ai/sessions' && method === 'GET') {
    return json(res, 200, { sessions: history?.list() ?? [] });
  }
  if (p === '/api/ai/events' && method === 'GET') {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 1000\n\n');
    let unsubscribe = () => {};
    const send = (event: AiEvent) => {
      if (res.writableEnded || res.destroyed) {
        unsubscribe();
        return;
      }
      res.write(`event: ai\ndata: ${JSON.stringify(event)}\n\n`);
    };
    unsubscribe = ai.subscribe(send);
    res.on('error', unsubscribe);
    req.on('close', unsubscribe);
    return;
  }
  if (p === '/api/ai/session' && method === 'POST') {
    const body = await readJson(req);
    const permissions: AiPermissionMode = body.permissions === 'allow' ? 'allow' : 'ask';
    const title = str(body.title).slice(0, 80);
    const model = str(body.model);
    try {
      const agent = str(body.agent) || undefined;
      const id = await ai.create({ title, model, permissions, agent });
      history?.ensure(id, { title, model, agent, permissions });
      return json(res, 200, { id });
    } catch (err) {
      return json(res, 502, { error: err instanceof Error ? err.message : String(err) });
    }
  }
  const m = p.match(
    /^\/api\/ai\/session\/([^/]+)(?:\/(prompt|interrupt|permission|messages|render))?$/,
  );
  if (!m) return json(res, 404, { error: 'unknown api' });
  const sessionID = decodeURIComponent(m[1]);
  const action = m[2] ?? '';
  // 服务重启后 provider 里没有旧会话：从落盘历史恢复后再继续提问或改配置
  const ensureLive = async (): Promise<void> => {
    if (!ai.hasSession || ai.hasSession(sessionID)) return;
    if (!ai.resume || !history?.has(sessionID))
      throw new Error('这个历史会话无法继续，请开始新对话');
    await ai.resume(
      sessionID,
      history.messages(sessionID),
      history.model(sessionID),
      history.agent(sessionID),
    );
  };
  try {
    if (!action && method === 'DELETE') {
      await ai.closeSession?.(sessionID);
      history?.remove(sessionID);
      return json(res, 200, { ok: true });
    }
    if (!action && method === 'PATCH') {
      // 会话中途改模型或权限模式
      const body = await readJson(req);
      if (typeof body.archived === 'boolean') {
        if (!history?.setArchived(sessionID, body.archived)) {
          return json(res, 404, { error: '会话不存在' });
        }
        return json(res, 200, { ok: true });
      }
      const input: { model?: string; permissions?: AiPermissionMode } = {};
      if (typeof body.model === 'string' && body.model) input.model = body.model;
      if (body.permissions === 'ask' || body.permissions === 'allow') {
        input.permissions = body.permissions;
      }
      if (!ai.configure) return json(res, 501, { error: '当前助手不支持修改配置' });
      await ensureLive();
      await ai.configure(sessionID, input);
      history?.configure(sessionID, input);
      return json(res, 200, { ok: true });
    }
    if (action === 'messages' && method === 'GET') {
      const live = ai.hasSession ? ai.hasSession(sessionID) : true;
      let messages = live ? await ai.messages(sessionID) : [];
      if (!messages.length) messages = history?.messages(sessionID) ?? [];
      const resumable = !live && Boolean(ai.resume && history?.has(sessionID));
      return json(res, 200, { messages, live, resumable });
    }
    if (action === 'prompt' && method === 'POST') {
      // 粘贴的截图以 data URL 随问题一起提交，单独放宽请求体上限
      const body = await readJson(req, 12 * 1024 * 1024);
      const text = str(body.text).trim();
      if (!text) return json(res, 400, { error: '问题不能为空' });
      if (text.length > 20000) return json(res, 400, { error: '问题太长了' });
      const rawContext = (body.context ?? {}) as Record<string, unknown>;
      const context: AiContext = {
        path: str(rawContext.path).slice(0, 300) || undefined,
        title: str(rawContext.title).slice(0, 200) || undefined,
        selection: str(rawContext.selection).slice(0, 4000) || undefined,
        route: str(rawContext.route).slice(0, 200) || undefined,
      };
      const rawList = Array.isArray(body.quotes) ? body.quotes : body.quote ? [body.quote] : [];
      const quotes: AiQuote[] = [];
      for (const item of rawList.slice(0, 20)) {
        if (!item || typeof item !== 'object') continue;
        const rawQuote = item as Record<string, unknown>;
        const quoteText = str(rawQuote.text).slice(0, 4000);
        const rawImage =
          rawQuote.image && typeof rawQuote.image === 'object'
            ? (rawQuote.image as Record<string, unknown>)
            : null;
        const rawSrc = rawImage ? str(rawImage.src) : '';
        const imageSrc = rawSrc.startsWith('data:image/')
          ? rawSrc.slice(0, 8 * 1024 * 1024)
          : rawSrc.slice(0, 2000);
        let imagePath = rawImage ? str(rawImage.path).slice(0, 300) : '';
        if (!imagePath && imageSrc.startsWith('/attachments/')) {
          try {
            imagePath = `attachments/${decodeURIComponent(imageSrc.slice('/attachments/'.length))}`;
          } catch {
            imagePath = '';
          }
        }
        if (imagePath && (path.isAbsolute(imagePath) || imagePath.split(/[\\/]/).includes('..'))) {
          imagePath = '';
        }
        const quoteImage = imageSrc
          ? {
              src: imageSrc,
              alt: rawImage ? str(rawImage.alt).slice(0, 300) || undefined : undefined,
              path: imagePath || undefined,
            }
          : undefined;
        if (!quoteText && !quoteImage) continue;
        quotes.push({
          text: quoteText,
          path: str(rawQuote.path).slice(0, 300) || undefined,
          title: str(rawQuote.title).slice(0, 200) || undefined,
          image: quoteImage,
        });
      }
      await ensureLive();
      await ai.prompt(sessionID, text, context, quotes);
      history?.retitle(sessionID, text);
      return json(res, 200, { ok: true });
    }
    if (action === 'interrupt' && method === 'POST') {
      await ai.interrupt(sessionID);
      return json(res, 200, { ok: true });
    }
    if (action === 'permission' && method === 'POST') {
      const body = await readJson(req);
      const requestID = str(body.requestID);
      const decision = str(body.decision);
      if (!requestID || !['once', 'always', 'reject'].includes(decision)) {
        return json(res, 400, { error: '权限回复格式不对' });
      }
      await ai.replyPermission(sessionID, requestID, decision as AiDecision);
      return json(res, 200, { ok: true });
    }
    if (action === 'render' && method === 'POST') {
      // 助手回复按站点样式渲染成 HTML；只接受纯 Markdown 文本
      const body = await readJson(req);
      const html = renderMarkdown(str(body.text).slice(0, 100000), { config: store.config });
      return json(res, 200, { html });
    }
    return json(res, 404, { error: 'unknown api' });
  } catch (err) {
    return json(res, 502, { error: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * 批注写入：Almanac 唯一的写入口。
 *
 * 只接受 `learning/` 下的 Markdown，只增删改批注标记和文末脚注，其他内容原样保留。
 */
async function saveAnnotation(
  req: IncomingMessage,
  res: ServerResponse,
  store: Store,
  events: EventHub,
): Promise<void> {
  try {
    const body = await readJson(req);
    const rel = str(body.path);
    if (!rel.startsWith('learning/') || !rel.endsWith('.md')) {
      return json(res, 403, { error: '只支持学习文档（learning/ 下的 .md）' });
    }
    const abs = await store.repo.safePath(rel);
    if (!abs) return json(res, 404, { error: '文档不存在' });
    const note = str(body.note);
    if (note.length > 4000) return json(res, 400, { error: '批注太长了' });

    const text = await readFile(abs, 'utf8');
    const now = stamp();
    const op = str(body.op);
    let next: string;
    let id = str(body.id);
    if (op === 'add') {
      const out = addAnnotation(text, {
        quote: str(body.quote),
        note,
        before: str(body.before),
        after: str(body.after),
        now,
      });
      next = out.text;
      id = out.id;
    } else if (op === 'update') {
      next = updateAnnotation(text, id, note, now);
    } else if (op === 'remove') {
      next = removeAnnotation(text, id, now);
    } else {
      return json(res, 400, { error: '不认识的批注操作' });
    }
    await writeFile(abs, next, 'utf8');
    await store.rebuildFile(rel);
    events.broadcast({ file: rel });
    return json(res, 200, { ok: true, id });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return json(res, err instanceof AnnotationError ? 400 : 500, { error: message });
  }
}

/** 阅读标识：用户显式标记某篇本地文档已读 / 未读，只改 frontmatter 的 read 字段 */
async function saveReadMark(
  req: IncomingMessage,
  res: ServerResponse,
  store: Store,
  events: EventHub,
): Promise<void> {
  try {
    const body = await readJson(req);
    const rel = str(body.path).replace(/^\.?\//, '');
    if (!rel.endsWith('.md')) return json(res, 400, { error: '只支持 Markdown 文档' });
    const abs = await store.repo.safePath(rel);
    if (!abs) return json(res, 404, { error: '文档不存在' });
    const read = body.read === true;
    const text = await readFile(abs, 'utf8');
    await writeFile(abs, setReadMark(text, read), 'utf8');
    await store.rebuildFile(rel);
    events.broadcast({ file: rel });
    return json(res, 200, { ok: true, read });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return json(res, err instanceof AnnotationError ? 400 : 500, { error: message });
  }
}

class TaskConflictError extends Error {}

function contentHash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

const fileLocks = new Map<string, Promise<unknown>>();

/** 同一个文件的读改写串行排队，避免页面和 agent 同时写时互相覆盖 */
function withFileLock<T>(abs: string, fn: () => Promise<T>): Promise<T> {
  const prev = fileLocks.get(abs) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  fileLocks.set(
    abs,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

async function atomicWrite(abs: string, text: string): Promise<void> {
  const tmp = `${abs}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await writeFile(tmp, text, 'utf8');
  await rename(tmp, abs);
}

function taskRel(value: unknown): string {
  const rel = str(value).replace(/^\.?\//, '');
  if (!rel.startsWith('tasks/') || !rel.endsWith('.md') || rel.includes('..')) return '';
  return rel;
}

async function writeTask(
  res: ServerResponse,
  store: Store,
  events: EventHub,
  rel: string,
  base: unknown,
  mutate: (text: string) => string,
  extra: (text: string) => Record<string, unknown> = () => ({}),
): Promise<void> {
  const abs = await store.repo.safePath(rel);
  if (!abs) return json(res, 404, { error: '任务不存在' });
  await withFileLock(abs, async () => {
    const text = await readFile(abs, 'utf8');
    if (typeof base === 'string' && base && base !== contentHash(text)) {
      throw new TaskConflictError('文件已被其他修改更新，请刷新页面后重试');
    }
    const next = mutate(text);
    await atomicWrite(abs, next);
    await store.rebuildFile(rel);
    events.broadcast({ file: rel });
  });
  const after = await readFile(abs, 'utf8');
  return json(res, 200, { ok: true, hash: contentHash(after), ...extra(after) });
}

function postTaskError(res: ServerResponse, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof TaskConflictError) json(res, 409, { error: message });
  else if (err instanceof TaskWriteError) json(res, 400, { error: message });
  else json(res, 500, { error: message });
}

/** 任务新建 / 改字段 / 软删除 / 恢复 */
async function saveTask(
  req: IncomingMessage,
  res: ServerResponse,
  store: Store,
  events: EventHub,
): Promise<void> {
  try {
    const body = await readJson(req);
    const op = str(body.op);
    const now = stamp();
    if (op === 'create') {
      const title = str(body.title).trim();
      if (!title) return json(res, 400, { error: '标题不能为空' });
      const tasks = store.tasks();
      let maxId = 0;
      for (const t of tasks) {
        const m = t.id.match(/^T-0*(\d+)$/);
        if (m) maxId = Math.max(maxId, Number(m[1]));
      }
      const id = `T-${String(maxId + 1).padStart(3, '0')}`;
      let slug = str(body.slug).trim();
      if (slug) {
        if (!isValidSlug(slug)) {
          return json(res, 400, { error: '文件名只能用小写字母、数字和 -' });
        }
      } else {
        const ascii = title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40);
        slug = ascii || `task-${localDate().replace(/-/g, '')}-${now.slice(11).replace(/:/g, '')}`;
      }
      const rel = `tasks/${slug}.md`;
      const abs = await store.repo.safePath(rel);
      if (abs) return json(res, 409, { error: '同名任务文件已存在，换个文件名' });
      const target = path.join(store.repo.root, rel);
      const status = str(body.status).trim() || '未开始';
      const md = createTaskMarkdown({
        title,
        id,
        date: localDate(),
        now,
        project: str(body.project),
        due: str(body.due),
        background: str(body.background),
        status,
      });
      await mkdir(path.dirname(target), { recursive: true });
      const created = await withFileLock(target, async () => {
        try {
          await readFile(target, 'utf8');
          return false;
        } catch {
          await atomicWrite(target, md);
          return true;
        }
      });
      if (!created) return json(res, 409, { error: '同名任务文件已存在，换个文件名' });
      await store.rebuildFile(rel);
      events.broadcast({ file: rel });
      return json(res, 200, { ok: true, path: rel, id, hash: contentHash(md) });
    }
    const rel = taskRel(body.path);
    if (!rel) return json(res, 400, { error: '只支持 tasks/ 下的 Markdown 任务' });
    const base = body.base;
    if (op === 'update') {
      const patch: TaskPatch = {};
      const fields = body.fields;
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
        return json(res, 400, { error: '缺少要修改的字段' });
      }
      const f = fields as Record<string, unknown>;
      for (const key of ['title', 'status', 'project', 'due', 'source', 'background'] as const) {
        if (typeof f[key] === 'string') patch[key] = f[key] as string;
      }
      if (Array.isArray(f.tags)) patch.tags = f.tags.map((x) => String(x));
      return await writeTask(res, store, events, rel, base, (text) => updateTask(text, patch, now));
    }
    if (op === 'delete') {
      const reason = str(body.reason).trim();
      if (!reason) return json(res, 400, { error: '删除原因不能为空' });
      return await writeTask(res, store, events, rel, base, (text) =>
        softDeleteTask(text, reason, now),
      );
    }
    if (op === 'restore') {
      return await writeTask(res, store, events, rel, base, (text) => restoreTask(text, now));
    }
    if (op === 'hardDelete') {
      const abs = await store.repo.safePath(rel);
      if (!abs) return json(res, 404, { error: '任务不存在' });
      await withFileLock(abs, async () => {
        const text = await readFile(abs, 'utf8');
        if (typeof base === 'string' && base && base !== contentHash(text)) {
          throw new TaskConflictError('文件已被其他修改更新，请刷新页面后重试');
        }
        await unlink(abs);
        store.removeFile(rel);
        events.broadcast({ file: rel });
      });
      return json(res, 200, { ok: true });
    }
    return json(res, 400, { error: '不认识的任务操作' });
  } catch (err) {
    return postTaskError(res, err);
  }
}

/** 任务子任务：勾选、新增、改文字、删除 */
async function saveTaskSubtask(
  req: IncomingMessage,
  res: ServerResponse,
  store: Store,
  events: EventHub,
): Promise<void> {
  try {
    const body = await readJson(req);
    const rel = taskRel(body.path);
    if (!rel) return json(res, 400, { error: '只支持 tasks/ 下的 Markdown 任务' });
    const now = stamp();
    const action = str(body.action) || 'toggle';
    if (action === 'toggle') {
      const line = Number(body.line);
      if (!Number.isInteger(line) || line < 1) {
        return json(res, 400, { error: '子任务行号不对' });
      }
      const abs = await store.repo.safePath(rel);
      if (!abs) return json(res, 404, { error: '任务不存在' });
      const result = await withFileLock(abs, async () => {
        const text = await readFile(abs, 'utf8');
        if (typeof body.base === 'string' && body.base && body.base !== contentHash(text)) {
          throw new TaskConflictError('文件已被其他修改更新，请刷新页面后重试');
        }
        const out = toggleSubtaskDone(text, line, body.done === true, localDate(), now);
        await atomicWrite(abs, out.text);
        await store.rebuildFile(rel);
        events.broadcast({ file: rel });
        return out;
      });
      const after = await readFile(abs, 'utf8');
      return json(res, 200, {
        ok: true,
        done: body.done === true,
        hash: contentHash(after),
        status: result.status,
        progress: { done: result.done, total: result.total },
      });
    }
    if (action === 'add') {
      const parentLine = Number(body.parentLine);
      const hasParent = Number.isInteger(parentLine) && parentLine > 0;
      return await writeTask(res, store, events, rel, body.base, (text) =>
        addSubtask(text, hasParent ? parentLine : null, str(body.text), now),
      );
    }
    if (action === 'edit') {
      const line = Number(body.line);
      if (!Number.isInteger(line) || line < 1) {
        return json(res, 400, { error: '子任务行号不对' });
      }
      return await writeTask(res, store, events, rel, body.base, (text) =>
        editSubtask(text, line, str(body.text), now),
      );
    }
    if (action === 'delete') {
      const line = Number(body.line);
      if (!Number.isInteger(line) || line < 1) {
        return json(res, 400, { error: '子任务行号不对' });
      }
      return await writeTask(res, store, events, rel, body.base, (text) =>
        deleteSubtask(text, line, now),
      );
    }
    if (action === 'softDelete') {
      const line = Number(body.line);
      if (!Number.isInteger(line) || line < 1) {
        return json(res, 400, { error: '子任务行号不对' });
      }
      return await writeTask(res, store, events, rel, body.base, (text) =>
        softDeleteSubtask(text, line, now),
      );
    }
    if (action === 'restore') {
      const line = Number(body.line);
      if (!Number.isInteger(line) || line < 1) {
        return json(res, 400, { error: '子任务行号不对' });
      }
      return await writeTask(res, store, events, rel, body.base, (text) =>
        restoreSubtask(text, line, now),
      );
    }
    return json(res, 400, { error: '不认识的子任务操作' });
  } catch (err) {
    return postTaskError(res, err);
  }
}

/** 文档接口：本仓库或 repos 里登记的仓库，路径检查在 Store / Repo 里做 */
async function docPayload(
  store: Store,
  requested: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const isRepoRef = /^[a-z0-9][a-z0-9-]*:/i.test(requested);
  if (isRepoRef) {
    const foreign = await store.foreignDoc(requested);
    if (!foreign.ok) {
      if (foreign.reason === 'forbidden') {
        return { status: 403, body: { error: '路径越界', path: requested } };
      }
      return { status: 200, body: { exists: false, path: requested } };
    }
    const { doc, html } = foreign;
    return {
      status: 200,
      body: {
        exists: true,
        path: requested,
        kind: doc.kind,
        title: doc.title,
        meta: 'frontmatter' in doc ? doc.frontmatter : {},
        data: doc,
        html,
        links: doc.links,
        backlinks: [],
        foreign: true,
      },
    };
  }

  if (!requested.endsWith('.md') || !store.repo.resolveInside(requested)) {
    return { status: 403, body: { error: '路径越界', path: requested } };
  }
  const safe = await store.repo.safePath(requested);
  if (!safe) return { status: 200, body: { exists: false, path: requested } };
  const doc = store.docs.get(requested);
  if (!doc) return { status: 200, body: { exists: false, path: requested } };
  const raw = await readFile(safe, 'utf8').catch(() => '');
  return {
    status: 200,
    body: {
      exists: true,
      path: doc.path,
      hash: contentHash(raw),
      kind: doc.kind,
      title: doc.title,
      meta: 'frontmatter' in doc ? doc.frontmatter : {},
      data: doc,
      html: store.html.get(doc.path) ?? '',
      summaryHtml: store.summaryHtml.get(doc.path) ?? [],
      sections: store.sections.get(doc.path) ?? [],
      lead: store.lead.get(doc.path) ?? '',
      links: doc.links,
      backlinks: store.backlinksOf(doc.path),
      foreign: false,
    },
  };
}

export async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  store: Store,
  opts: {
    root: string;
    events: EventHub;
    publicDir: string;
    ai?: AiProvider;
    history?: AiHistory;
  },
): Promise<void> {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const p = url.pathname;

  if (p.startsWith('/api/ai/')) return handleAi(req, res, url, opts.ai, store, opts.history);
  if (p === '/api/index') return json(res, 200, store.summary());
  if (p === '/api/days') {
    const from = url.searchParams.get('from') ?? '';
    const to = url.searchParams.get('to') ?? '';
    const days = store.days().filter((d) => (!from || d.date >= from) && (!to || d.date <= to));
    return json(res, 200, { days });
  }
  if (p === '/api/doc') {
    const requested = url.searchParams.get('path') ?? '';
    const out = await docPayload(store, requested);
    return json(res, out.status, out.body);
  }
  if (p === '/api/search') {
    const q = url.searchParams.get('q') ?? '';
    return json(res, 200, { results: q.trim() ? store.searchDocs(q) : [] });
  }
  if (p === '/api/problems') return json(res, 200, { problems: await store.problems() });
  if (p === '/api/mail/list') {
    const todoOnly = url.searchParams.get('todo') === '1';
    const { todos, undone } = await listTodos();
    const onlyUids = todoOnly ? new Set(todos.map((t) => t.uid)) : undefined;
    const todoByUid = new Map(
      todos.map((t) => [t.uid, { id: t.id, done: t.done, kind: t.kind, due: t.due }]),
    );
    const out = await listMail(url.searchParams.get('q') ?? '', onlyUids, todoByUid);
    return json(res, 200, { ...out, todoTotal: todos.length, todoUndone: undone });
  }
  if (p === '/api/todos/done' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      const id = typeof body.id === 'string' ? body.id : '';
      if (!id) return json(res, 400, { error: '缺少待办 id' });
      const out = await setTodoDone(id, body.done === true);
      if (!out.ok) return json(res, 404, { error: '待办不存在' });
      opts.events.broadcast({ todos: true });
      return json(res, 200, out);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return json(res, 400, { error: message });
    }
  }
  if (p === '/api/mail/item') {
    const uid = Number(url.searchParams.get('uid') ?? '');
    const mail = Number.isFinite(uid) ? await getMail(uid) : null;
    if (!mail) return json(res, 404, { error: '邮件不存在' });
    return json(res, 200, { mail });
  }
  if (p === '/api/schedule') return json(res, 200, await listSchedule());
  if (p === '/api/todos') return json(res, 200, await listTodos());
  if (p === '/api/events') return opts.events.subscribe(res);
  if (p === '/api/annotations' && req.method === 'POST') {
    return saveAnnotation(req, res, store, opts.events);
  }
  if (p === '/api/read' && req.method === 'POST') {
    return saveReadMark(req, res, store, opts.events);
  }
  if (p === '/api/task' && req.method === 'POST') {
    return saveTask(req, res, store, opts.events);
  }
  if (p === '/api/task/subtask' && req.method === 'POST') {
    return saveTaskSubtask(req, res, store, opts.events);
  }

  if (p.startsWith('/api/')) return json(res, 404, { error: 'unknown api' });
  if (p.startsWith('/attachments/')) {
    return serveAttachment(res, opts.root, decodeURIComponent(p.slice('/attachments/'.length)));
  }
  return serveStatic(res, opts.publicDir, p);
}
