import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { configFromEnv } from '../server/config/env';
import { PROTOCOL_VERSION } from '../shared/protocol';
import { GameServer } from '../server/GameServer';
import { GameHttpServer, clientIp, createHttpServer } from '../server/http';
import { Store } from '../server/store/Store';
import { OFFLINE } from './harness';

let dir: string;
let store: Store;
let server: GameHttpServer;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ironcore-http-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  store = new Store();
});
afterEach(async () => {
  await server?.stop();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function listen(trustProxy = 0) {
  server = createHttpServer(new GameServer({ store, llm: OFFLINE }), { staticDir: dir, allowedOrigins: ['ironcore://app'], trustProxy });
  await new Promise<void>(done => server.http.listen(0, '127.0.0.1', done));
  return `127.0.0.1:${(server.http.address() as AddressInfo).port}`;
}

/** The close code of a connection, or the HTTP status that refused it. */
function outcome(ws: WebSocket) {
  return new Promise<number>(done => {
    ws.on('close', done);
    ws.on('unexpected-response', (_, res) => done(res.statusCode!));
    ws.on('error', () => {});
  });
}
const opened = (ws: WebSocket) => new Promise(done => ws.once('open', done));

describe('running in a cloud', () => {
  it('health follows the database', async () => {
    const host = await listen();
    expect((await fetch(`http://${host}/api/health`)).status).toBe(200);
    store.close();
    const down = await fetch(`http://${host}/api/health`);
    expect(down.status).toBe(503);
    expect(await down.json()).toMatchObject({ ok: false });
  });

  it('a stopping server tells the players that it restarts', async () => {
    const host = await listen();
    const ws = new WebSocket(`ws://${host}/ws`);
    const closed = outcome(ws);
    await opened(ws);
    await server.stop();
    expect(await closed).toBe(1012);
  });

  it('only the own page and the listed origins connect; the public host name counts behind a trusted proxy only', async () => {
    const page = { origin: 'https://game.example', headers: { 'x-forwarded-host': 'game.example' } };
    let host = await listen();
    expect(await outcome(new WebSocket(`ws://${host}/ws`, { origin: 'https://evil.example' }))).toBe(403);
    expect(await outcome(new WebSocket(`ws://${host}/ws`, page))).toBe(403);
    await opened(new WebSocket(`ws://${host}/ws`, { origin: 'ironcore://app' }));
    await opened(new WebSocket(`ws://${host}/ws`, { origin: `http://${host}` }));
    await server.stop();
    host = await listen(1);
    await opened(new WebSocket(`ws://${host}/ws`, page));
  });

  it('the player address is the one our outermost proxy saw, not what the player claims', () => {
    const req = (xff?: string) => ({ headers: { 'x-forwarded-for': xff }, socket: { remoteAddress: '10.0.0.1' } }) as unknown as Parameters<typeof clientIp>[0];
    expect(clientIp(req('6.6.6.6, 1.2.3.4'), 0)).toBe('10.0.0.1');
    expect(clientIp(req('6.6.6.6, 1.2.3.4'), 1)).toBe('1.2.3.4');
    expect(clientIp(req('6.6.6.6, 1.2.3.4, 35.0.0.1'), 2)).toBe('1.2.3.4');
    expect(clientIp(req('1.2.3.4'), 2)).toBe('1.2.3.4');
    expect(clientIp(req(), 1)).toBe('10.0.0.1');
  });

  it('the model key may come from a secret file', () => {
    const file = join(dir, 'key');
    writeFileSync(file, 'sk-from-file\n');
    expect(configFromEnv({ LLM_BASE_URL: 'http://m/v1', LLM_MODEL: 'x', LLM_API_KEY_FILE: file }).llm.apiKey).toBe('sk-from-file');
  });
});

describe('the built server', () => {
  it('is one file that runs without node_modules, serves a player and stops on SIGTERM', async () => {
    await build({ configFile: resolve(__dirname, '../vite.server.config.ts'), logLevel: 'silent', build: { outDir: dir } });
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    const child = spawn(process.execPath, ['main.js'], { cwd: dir, env: { PORT: String(port), HOST: '127.0.0.1', DATABASE: ':memory:' } });
    const exit = new Promise(done => child.once('exit', done));
    try {
      await new Promise<void>((done, fail) => {
        child.stdout.on('data', d => String(d).includes('http://') && done());
        child.once('exit', () => fail(new Error('the server did not start')));
      });
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const closed = outcome(ws);
      await opened(ws);
      // longer than the 48 bytes below which ws never asks its native helper
      ws.send(JSON.stringify({ t: 'hello', version: PROTOCOL_VERSION, lang: 'en', campaign: { unlocked: 1, best: {} } }));
      const first = await new Promise(done => ws.once('message', d => done(JSON.parse(String(d)))));
      expect(first).toMatchObject({ t: 'welcome' });
      child.kill('SIGTERM');
      expect(await closed).toBe(1012);
      expect(await exit).toBe(0);
    } finally {
      child.kill('SIGKILL');
    }
  }, 20_000);
});
