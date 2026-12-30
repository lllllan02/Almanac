import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../core/config.ts';
import { AcpProvider, type AiProvider } from './ai.ts';
import { AgentPool, resolveAgentSpecs } from './ai-agents.ts';
import { FakeAiProvider } from './ai-fake.ts';
import { AiHistory } from './ai-history.ts';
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
  /** 静态文件目录，默认 web/dist */
  publicDir?: string;
  /** 启动前自动 vite build（默认开，dist 比源码新时跳过） */
  build?: boolean;
  watch?: boolean;
  /** 助手后端；传 false 关闭助手，不传则用本机 OpenCode 服务 */
  ai?: AiProvider | false;
  /** 助手历史文件路径；false 关闭落盘。不传时按环境自动选 */
  historyPath?: string | false;
}

function defaultHistoryPath(root: string): string {
  const state = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local/state');
  const key = createHash('sha1').update(root).digest('hex').slice(0, 12);
  return path.join(state, 'almanac', 'ai', `${key}.json`);
}

/** 监听仓库内容变化，更新索引并推送事件 */
function watchRepo(store: Store, events: EventHub) {
  let timer: NodeJS.Timeout | null = null;
  /**
   * 200ms 内的变化合成一批。每个文件都要处理：只留最后一个的话，
   * 同时新建多个文件（比如新建笔记顺手写当天流水）只有后一个进索引，
   * 前一个要等重启才能看到。
   */
  const pending = new Map<string, 'change' | 'remove'>();
  const flush = async () => {
    timer = null;
    const batch = [...pending];
    pending.clear();
    const touched: string[] = [];
    let event: 'change' | 'remove' = 'change';
    const configChanged = batch.some(([file]) => file === 'log.config.yaml');
    try {
      if (configChanged) {
        store.config = await loadConfig(store.repo.root);
        await store.build();
        touched.push('log.config.yaml');
      } else {
        for (const [file, kind] of batch) {
          try {
            if (kind === 'remove') store.removeFile(file);
            else await store.rebuildFile(file);
            touched.push(file);
            event = kind;
          } catch (err) {
            process.stderr.write(
              `重建索引失败 ${file}: ${err instanceof Error ? err.message : String(err)}\n`,
            );
          }
        }
      }
      events.broadcast({ rev: store.rev, path: touched.at(-1) ?? '', files: touched, event });
    } catch (err) {
      process.stderr.write(
        `重建索引失败 ${batch.map(([file]) => file).join(', ')}: ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
  };
  const watcher = store.repo.watchContent((file, event) => {
    pending.set(file, event);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), 200);
  });
  return () => {
    if (timer) clearTimeout(timer);
    watcher.close();
  };
}

/** 源码比 dist 新就重新构建，避免改了前端忘了 build */
function ensureBuild(): void {
  const dist = path.join(WEB_DIR, 'dist');
  const marker = path.join(dist, 'index.html');
  if (existsSync(marker) && newestSource(WEB_DIR) <= statSync(marker).mtimeMs) return;
  const vite = path.join(WEB_DIR, 'node_modules', '.bin', 'vite');
  if (!existsSync(vite)) {
    process.stderr.write(
      `缺少前端构建产物，且没装 vite：请在 ${WEB_DIR} 跑 npm install && npm run build\n`,
    );
    return;
  }
  process.stdout.write('前端源码有更新，正在构建…\n');
  const out = spawnSync(vite, ['build', '--logLevel', 'warn'], { cwd: WEB_DIR, stdio: 'inherit' });
  if (out.status !== 0) process.stderr.write('前端构建失败，继续用旧产物\n');
}

/** app/、index.html、vite.config.ts 里最新的修改时间 */
function newestSource(dir: string): number {
  let newest = 0;
  const walk = (abs: string) => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      const p = path.join(abs, entry.name);
      if (entry.isDirectory()) walk(p);
      else newest = Math.max(newest, statSync(p).mtimeMs);
    }
  };
  walk(path.join(dir, 'app'));
  for (const file of ['index.html', 'vite.config.ts']) {
    const p = path.join(dir, file);
    if (existsSync(p)) newest = Math.max(newest, statSync(p).mtimeMs);
  }
  return newest;
}

export async function startViewer(options: ViewerOptions = {}): Promise<Viewer> {
  const root = path.resolve(options.root ?? resolveRoot());
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? Number(process.env.PORT || 8777);
  const publicDir = options.publicDir ?? path.join(WEB_DIR, 'dist');
  if (options.build !== false && publicDir === path.join(WEB_DIR, 'dist')) ensureBuild();

  const store = await Store.open(new Repo(root));
  const events = new EventHub();
  const stopWatch = options.watch === false ? () => {} : watchRepo(store, events);

  // 助手默认走 ACP：启 `opencode acp`（AI_ACP_CMD 可换成别的 agent），工作目录就是内容仓库；
  // 测试可注入假 provider 或关掉
  let ai: AiProvider | undefined;
  const defaultModel = process.env.AI_MODEL || process.env.OPENCODE_MODEL || undefined;
  if (options.ai === false || process.env.AI_ENABLED === '0') {
    ai = undefined;
  } else if (options.ai) {
    ai = options.ai;
  } else if (process.env.ALMANAC_AI_FAKE === '1') {
    ai = new FakeAiProvider({ cwd: root, model: defaultModel });
  } else {
    const cwd = process.env.AI_CWD || root;
    const specs = resolveAgentSpecs();
    const make = (spec: { id: string; command: string }) =>
      new AcpProvider({
        cwd,
        name: spec.id,
        command: spec.command,
        model: spec.id === specs[0].id ? defaultModel : undefined,
      });
    ai = new AgentPool(specs, make);
  }

  let historyPath: string | false;
  if (options.historyPath !== undefined) historyPath = options.historyPath;
  else if (process.env.ALMANAC_AI_HISTORY === '0') historyPath = false;
  else if (process.env.ALMANAC_AI_HISTORY)
    historyPath = path.resolve(process.env.ALMANAC_AI_HISTORY);
  else if (options.ai) historyPath = false;
  else historyPath = defaultHistoryPath(root);
  const history = ai && historyPath !== false ? await AiHistory.open(historyPath, root) : undefined;
  if (ai && history) history.attach(ai);

  const server = createServer(async (req, res) => {
    try {
      await handle(req, res, store, { root, events, publicDir, ai, history });
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      } else {
        res.end();
      }
    }
  });

  // 默认 5 秒太短：浏览器侧复用空闲连接发 POST 时可能撞上服务端刚关连接，
  // 在代理/内嵌浏览器里表现为 Failed to fetch。
  server.keepAliveTimeout = 120000;
  server.headersTimeout = 125000;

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
    close: async () => {
      stopWatch();
      events.close();
      if (ai && history) history.detach(ai);
      await ai?.close();
      await history?.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  // HOST 由调用方决定：默认只听回环，设成 0.0.0.0 才开放到局域网。
  startViewer({ host: process.env.HOST })
    .then((viewer) => {
      process.stdout.write(`Almanac: ${viewer.url}\n`);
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
