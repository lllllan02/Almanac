import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { Store } from './index.ts';
import { Repo } from './repo.ts';

export interface EventHub {
  subscribe(res: ServerResponse): void;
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
  return {
    status: 200,
    body: {
      exists: true,
      path: doc.path,
      kind: doc.kind,
      title: doc.title,
      meta: 'frontmatter' in doc ? doc.frontmatter : {},
      data: doc,
      html: store.html.get(doc.path) ?? '',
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
  opts: { root: string; events: EventHub; publicDir: string },
): Promise<void> {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const p = url.pathname;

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
  if (p === '/api/events') return opts.events.subscribe(res);

  // ---- 旧前端兼容（第 4 期删掉）----
  if (p === '/api/tree') return json(res, 200, store.legacyTree());
  if (p === '/api/rev') return json(res, 200, { rev: store.rev });
  if (p === '/api/file') {
    const requested = url.searchParams.get('path') ?? '';
    if (!requested.endsWith('.md') || !store.repo.resolveInside(requested)) {
      return json(res, 403, { error: '路径越界' });
    }
    const safe = await store.repo.safePath(requested);
    if (!safe) return json(res, 404, { error: '文件不存在' });
    return json(res, 200, {
      path: requested,
      markdown: await store.repo.read(requested),
      mtime: await store.repo.mtime(requested),
    });
  }

  if (p.startsWith('/api/')) return json(res, 404, { error: 'unknown api' });
  if (p.startsWith('/attachments/')) {
    return serveAttachment(res, opts.root, decodeURIComponent(p.slice('/attachments/'.length)));
  }
  return serveStatic(res, opts.publicDir, p);
}
