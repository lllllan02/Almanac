#!/usr/bin/env node
// 本地日志查看器：node web/server.mjs  (默认 http://127.0.0.1:8777)
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, scanTree, revOf, readMarkdown } from './lib/scan.mjs';

const PORT = Number(process.env.PORT || 8777);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC = path.join(ROOT, 'web/public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
  });
  res.end(body);
}

async function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const abs = path.join(PUBLIC, rel);
  const inside = path.relative(PUBLIC, abs);
  if (inside.startsWith('..') || path.isAbsolute(inside)) return send(res, 403, 'forbidden', MIME['.html']);
  try {
    const buf = await fs.readFile(abs);
    send(res, 200, buf, MIME[path.extname(abs)] || 'application/octet-stream');
  } catch {
    send(res, 404, 'not found', MIME['.html']);
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname === '/api/tree') {
      const data = await scanTree();
      const rev = await revOf();
      return send(res, 200, JSON.stringify({ rev, ...data }));
    }
    if (url.pathname === '/api/rev') {
      return send(res, 200, JSON.stringify({ rev: await revOf() }));
    }
    if (url.pathname === '/api/file') {
      const rel = url.searchParams.get('path');
      try {
        const data = await readMarkdown(rel);
        return send(res, 200, JSON.stringify(data));
      } catch (e) {
        if (e.code === 'ENOENT') return send(res, 404, JSON.stringify({ error: '文件不存在' }));
        throw e;
      }
    }
    if (url.pathname.startsWith('/api/')) return send(res, 404, JSON.stringify({ error: 'unknown api' }));
    return serveStatic(res, url.pathname);
  } catch (e) {
    send(res, e.status || 500, JSON.stringify({ error: e.message }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`日志查看器: http://${HOST}:${PORT}`);
});
