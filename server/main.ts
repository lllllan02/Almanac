import { createServer, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../core/config.ts';
import { handle } from './api.ts';
import { Store } from './index.ts';
import { Repo, resolveRoot } from './repo.ts';

const WEB_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** GET /api/events 的连接池：文件变化时推一条，前端收到后重新取数据 */
export class EventHub {
  private clients = new Set<ServerResponse>();

  subscribe(res: ServerResponse): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 1000\n\n');
    this.clients.add(res);
    res.on('close', () => this.clients.delete(res));
  }

  broadcast(data: Record<string, unknown>): void {
    const payload = `event: change\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.clients) client.write(payload);
  }

  close(): void {
    for (const client of this.clients) client.end();
    this.clients.clear();
  }
}

export interface Viewer {
  server: Server;
  store: Store;
  events: EventHub;
  url: string;
  close: () => Promise<void>;
}

export interface ViewerOptions {
  root?: string;
  port?: number;
  host?: string;
  /** 静态文件目录，第 3 期默认 web/public，第 4 期换成 web/dist */
  publicDir?: string;
  watch?: boolean;
}

/** 监听仓库内容变化，更新索引并推送事件 */
function watchRepo(store: Store, events: EventHub) {
  let timer: NodeJS.Timeout | null = null;
  const watcher = store.repo.watchContent(async (file, event) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      timer = null;
      try {
        if (file === 'log.config.yaml') {
          store.config = await loadConfig(store.repo.root);
          await store.build();
        } else if (event === 'remove') {
          store.removeFile(file);
        } else {
          await store.rebuildFile(file);
        }
        events.broadcast({ rev: store.rev, path: file, event });
      } catch (err) {
        process.stderr.write(
          `重建索引失败 ${file}: ${err instanceof Error ? err.message : String(err)}\n`,
        );
      }
    }, 200);
  });
  return () => {
    if (timer) clearTimeout(timer);
    watcher.close();
  };
}

export async function startViewer(options: ViewerOptions = {}): Promise<Viewer> {
  const root = path.resolve(options.root ?? resolveRoot());
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? Number(process.env.PORT || 8777);
  const publicDir = options.publicDir ?? path.join(WEB_DIR, 'public');

  const store = await Store.open(new Repo(root));
  const events = new EventHub();
  const stopWatch = options.watch === false ? () => {} : watchRepo(store, events);

  const server = createServer(async (req, res) => {
    try {
      await handle(req, res, store, { root, events, publicDir });
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      } else {
        res.end();
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  return {
    server,
    store,
    events,
    url: `http://${host}:${actualPort}`,
    close: () =>
      new Promise<void>((resolve) => {
        stopWatch();
        events.close();
        server.close(() => resolve());
      }),
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startViewer()
    .then((viewer) => {
      process.stdout.write(`日志查看器: ${viewer.url}\n`);
      const shutdown = () => {
        viewer.close().then(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err: unknown) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    });
}
