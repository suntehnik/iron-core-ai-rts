import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { IncomingMessage, Server, ServerResponse, createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { WebSocketServer } from 'ws';
import { WS_PATH } from '../shared/protocol';
import { ServerConfig } from './config/env';
import { GameServer } from './GameServer';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.woff2': 'font/woff2',
};

/** Unread bytes after which snapshots to a slow client are skipped, and after which it is cut off. */
const SLOW_CLIENT = 256 * 1024;
const DEAD_CLIENT = 4 * 1024 * 1024;

type HttpConfig = Pick<ServerConfig, 'staticDir' | 'allowedOrigins' | 'trustProxy'>;

async function serveFile(root: string, req: IncomingMessage, res: ServerResponse) {
  const reply = (code: number, text: string) => res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' }).end(text);
  if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, 'Method not allowed');
  let path: string;
  try {
    path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  } catch {
    return reply(400, 'Bad request');
  }
  if (path.includes('\0')) return reply(400, 'Bad request');
  if (path.endsWith('/')) path += 'index.html';
  const file = resolve(join(root, path));
  if (!file.startsWith(root + sep)) return reply(404, 'Not found');
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return reply(404, 'Not found');
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'content-length': info.size,
    'x-content-type-options': 'nosniff',
    // the names of built assets carry a hash of their content
    'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

/** A page of another site must not play with the visitor's connection. */
function originAllowed(req: IncomingMessage, { allowedOrigins: allowed, trustProxy }: HttpConfig): boolean {
  const { origin } = req.headers;
  if (!origin) return true; // not a browser
  if (allowed.includes(origin)) return true;
  try {
    const { host } = new URL(origin);
    // a proxy may put its own upstream into Host and the public name into X-Forwarded-Host
    return host === req.headers.host || (trustProxy > 0 && host === req.headers['x-forwarded-host']);
  } catch {
    return false;
  }
}

/** Every proxy appends the address it was called from; entries before those of our own proxies are the client's claims. */
export function clientIp(req: Pick<IncomingMessage, 'headers' | 'socket'>, trustProxy: number): string {
  const chain = String(req.headers['x-forwarded-for'] ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const forwarded = trustProxy > 0 ? chain[Math.max(0, chain.length - trustProxy)] : undefined;
  return forwarded || req.socket.remoteAddress || 'unknown';
}

export interface GameHttpServer {
  http: Server;
  /** Tells the players to come back in a moment and waits until they are gone. */
  stop(): Promise<void>;
}

/** After this long the players still connected are cut off. */
const STOP_MS = 2000;

export function createHttpServer(game: GameServer, config: HttpConfig): GameHttpServer {
  const root = resolve(config.staticDir);
  let stopping = false;
  let warned = false;
  const http = createServer((req, res) => {
    if (req.url === '/api/health') {
      const ok = !stopping && game.healthy();
      res.writeHead(ok ? 200 : 503, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' }).end(JSON.stringify({ ok, ...game.stats() }));
      return;
    }
    serveFile(root, req, res).catch(() => res.destroy());
  });

  // longer than the idle timeout of a load balancer, or it would reuse a connection we are closing
  http.keepAliveTimeout = 75_000;

  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: { threshold: 1024, concurrencyLimit: 8 } });
  http.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '').split('?')[0];
    if (stopping) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    if (!config.trustProxy && !warned && req.headers['x-forwarded-for']) {
      warned = true;
      console.warn('[server] connections come through a proxy: set TRUST_PROXY, or all players share one address and its sign-up limit');
    }
    if (path !== WS_PATH || !originAllowed(req, config)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, ws => {
      let alive = true;
      const { message, closed } = game.connect({
        ip: clientIp(req, config.trustProxy),
        send: data => {
          if (ws.readyState !== ws.OPEN) return;
          if (ws.bufferedAmount > DEAD_CLIENT) ws.terminate();
          // the next snapshot replaces this one; one that introduces machines must arrive
          else if (ws.bufferedAmount > SLOW_CLIENT && data.startsWith('{"t":"tick"') && !data.includes('"intro"')) return;
          else ws.send(data);
        },
        close: () => ws.close(),
      });
      // a phone that lost its network says nothing: ask
      const ping = setInterval(() => {
        if (!alive) return ws.terminate();
        alive = false;
        ws.ping();
      }, 10_000);
      ws.on('pong', () => (alive = true));
      ws.on('message', (data, binary) => {
        alive = true;
        if (!binary) message(data.toString());
      });
      ws.on('error', () => ws.terminate());
      ws.on('close', () => {
        clearInterval(ping);
        closed();
      });
    });
  });

  const stop = async () => {
    stopping = true;
    const gone = [...wss.clients].map(ws => new Promise(done => ws.once('close', done)));
    // 1012: the service restarts
    for (const ws of wss.clients) ws.close(1012);
    await Promise.race([Promise.all(gone), new Promise(done => setTimeout(done, STOP_MS))]);
    for (const ws of wss.clients) ws.terminate();
    http.close();
    http.closeAllConnections();
  };
  return { http, stop };
}
