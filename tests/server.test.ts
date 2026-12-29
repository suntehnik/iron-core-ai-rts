import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { configFromEnv, describeLLM } from '../server/config/env';
import { RateLimit } from '../server/net/limits';
import { parseClientMessage } from '../server/net/validate';
import { Store } from '../server/store/Store';
import { COINS } from '../shared/config/coins';
import { setLanguage } from '../shared/i18n';
import { COMMANDER_INSTRUCTIONS_MAX, ORDER_MAX } from '../shared/protocol';
import { RECONNECT_GRACE_SEC } from '../server/game/Match';
import { serverUrl } from '../src/net/socket';
import { Table } from './harness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setLanguage('ru');
});

/** Two players in an arena fight. */
async function duel(table = new Table()) {
  const boxes = [new Map<string, string>(), new Map<string, string>()];
  const a = await table.join(boxes[0]);
  const b = await table.join(boxes[1]);
  a.setNickname('Альфа');
  b.setNickname('Bravo');
  a.findOpponent();
  b.findOpponent();
  return { table, a, b, boxes };
}

describe('the client only shows', () => {
  const root = resolve(__dirname, '..');
  const files = (dir: string) => (readdirSync(join(root, dir), { recursive: true }) as string[]).filter(f => /\.tsx?$/.test(f)).map(f => join(root, dir, f));

  it('nothing in src/ or shared/ imports the server', () => {
    const bad = [...files('src'), ...files('shared')].filter(f => /from ['"][^'"]*\/server\//.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });

  it('the server does not import the client', () => {
    expect(files('server').filter(f => /from ['"][^'"]*\/src\//.test(readFileSync(f, 'utf8')))).toEqual([]);
  });

  it('client code and texts do not mention what is behind the agents', () => {
    const bad = [...files('src'), ...files('shared')].filter(f => /\bLLM\b|openrouter|chat\/completions|qwen/i.test(readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')));
    expect(bad).toEqual([]);
  });
});

describe('arena', () => {
  it('two players get opposite sides of one match, equal and each seen as teal', async () => {
    const { table, a, b } = await duel();
    expect(a.view!.id).toBe(b.view!.id);
    expect(a.mode).toBe('arena');
    expect(a.view!.home.x).not.toBe(b.view!.home.x);
    expect(a.view!.opponent).toMatchObject({ nickname: 'Bravo', connected: true });
    expect(b.view!.opponent).toMatchObject({ nickname: 'Альфа' });
    for (const c of [a, b]) {
      const hq = c.view!.buildings.find(x => x.team === 'player' && x.type === 'command_center')!;
      expect({ x: hq.x, y: hq.y }).toEqual(c.view!.home);
    }
    expect(a.view!.economy.metal).toBe(b.view!.economy.metal);
    expect(a.view!.serial.design).toEqual(b.view!.serial.design);
    expect(a.view!.coins.matchLimit).toBe(b.view!.coins.matchLimit);
    const s = table.match(a).state;
    expect(s.teams.player.design.modules).toEqual(s.teams.enemy.design.modules);
    // the map is a mirror: every deposit, pad and obstacle has its twin
    const { cols, rows, cells } = s.terrain;
    const twin = (list: { x: number; y: number }[]) => list.every(p => list.some(q => Math.abs(q.x - (cols - p.x)) < 0.01 && Math.abs(q.y - p.y) < 0.01));
    expect(twin(s.resourcePatches.map(p => p.pos))).toBe(true);
    expect(twin(s.pads.map(p => p.pos))).toBe(true);
    expect(cells.every((c, i) => c === cells[Math.floor(i / cols) * cols + (cols - 1 - (i % cols))])).toBe(true);
    expect(rows).toBeGreaterThan(0);
  });

  it('orders steer only the own side, and nobody can stop the clock', async () => {
    const { table, a, b } = await duel();
    table.run(1);
    a.setPlan({ stance: 'defend_base', retreatHpThreshold: 35 });
    a.togglePause();
    a.backToMenu();
    b.setTimeScale(4);
    table.run(1);
    const { state, timeScale } = table.match(a);
    expect(state.teams[table.seat(a).team].plan).toMatchObject({ stance: 'defend_base', retreatHpThreshold: 35 });
    expect(state.teams[table.seat(b).team].plan.stance).not.toBe('defend_base');
    expect(state.isPaused).toBe(false);
    expect(timeScale).toBe(1);
    expect(state.gameTime).toBeGreaterThan(1.8);
    // a building of the other side cannot be switched off by its id
    const theirs = state.buildings.find(x => x.type === 'factory' && x.team === table.seat(b).team)!;
    a.toggleFactory(theirs.id);
    expect(theirs.paused).toBeFalsy();
  });

  it('the wire carries nothing the fog of war hides, nor the other side\'s plans', async () => {
    const { table, a, b } = await duel();
    b.sendOrder('SECRET-ORDER больше брони', 'engineer');
    table.run(1);
    await vi.waitFor(() => {
      table.run(0.1);
      expect(b.view!.busy.engineer).toBe(false);
    });
    const bSeat = table.seat(b);
    const { state } = table.match(a);
    state.teams[bSeat.team].economy.metal = 7777;
    table.run(20);
    const wire = table.received(a).join('\n');
    expect(wire).not.toContain('SECRET-ORDER');
    expect(wire).not.toContain('7777');
    expect(a.view!.enemyBrief).toBeNull();
    expect(a.view!.commanders).toBeNull();
    // every enemy machine ever sent was in sight at that moment
    const me = table.seat(a).team;
    let checked = 0;
    for (let i = 0; i < 1500 && !state.gameOver; i++) {
      const before = table.received(a).length;
      table.server.update(0.1);
      const known = new Set(state.units.filter(u => u.team === me || state.vision.sees(me, u.id)).map(u => u.id));
      for (const raw of table.received(a).slice(before)) {
        const msg = JSON.parse(raw);
        if (msg.t !== 'tick') continue;
        for (const u of msg.units) {
          expect(known.has(u[0])).toBe(true);
          if (u[7]) expect(known.has(u[7]) || state.buildings.some(x => x.id === u[7])).toBe(true);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  }, 60_000);

  it('surrender ends the fight for both and is recorded', async () => {
    const { table, a, b } = await duel();
    table.run(2);
    a.surrender();
    table.run(0.3);
    expect(a.view!.result).toEqual({ won: false, reason: 'surrender' });
    expect(b.view!.result).toEqual({ won: true, reason: 'surrender' });
    expect(a.profile!.arena).toEqual({ wins: 0, losses: 1 });
    expect(b.profile!.arena).toEqual({ wins: 1, losses: 0 });
    // a second fight from the result screen
    a.findOpponent();
    b.findOpponent();
    expect(a.view!.result).toBeNull();
    expect(a.view!.id).toBe(b.view!.id);
  });

  it('a destroyed HQ decides the fight', async () => {
    const { table, a, b } = await duel();
    table.run(0.5);
    table.match(a).state.getHQ(table.seat(b).team)!.hp = 0;
    table.run(0.5);
    expect(a.view!.result).toEqual({ won: true, reason: 'hq' });
    expect(b.view!.result).toEqual({ won: false, reason: 'hq' });
  });

  it('a player who lost connection comes back to the same fight', async () => {
    const { table, a, b, boxes } = await duel();
    table.run(2);
    const id = a.view!.id;
    table.cut(a);
    table.run(5);
    expect(b.view!.opponent).toMatchObject({ connected: false });
    expect(b.view!.opponent!.returnIn).toBeLessThanOrEqual(RECONNECT_GRACE_SEC - 4);
    const back = await table.join(boxes[0]);
    expect(back.view!.id).toBe(id);
    table.run(1);
    expect(back.gameTime).toBeGreaterThan(7);
    expect(b.view!.opponent!.connected).toBe(true);
  });

  it('a player who does not come back loses', async () => {
    const { table, a, b } = await duel();
    table.cut(a);
    table.run(RECONNECT_GRACE_SEC + 1);
    expect(b.view!.result).toEqual({ won: true, reason: 'disconnect' });
    expect(b.profile!.arena.wins).toBe(1);
  });

  it('friends meet by a room code', async () => {
    const table = new Table();
    const host = await table.join();
    const guest = await table.join();
    host.createRoom();
    const { lobby } = host;
    if (lobby.state !== 'room') throw new Error('no room');
    host.joinRoom(lobby.code);
    expect(host.started).toBe(false); // one's own room
    guest.joinRoom('ZZZZZ');
    expect(guest.started).toBe(false);
    guest.joinRoom(lobby.code.toLowerCase());
    expect(guest.view!.id).toBe(host.view!.id);
    expect(guest.mode).toBe('arena');
    expect(host.lobby.state).toBe('idle');
  });

  it('who left the queue is not matched', async () => {
    const table = new Table();
    const [a, b, c] = [await table.join(), await table.join(), await table.join()];
    a.findOpponent();
    expect(a.lobby.state).toBe('queue');
    a.leaveLobby();
    b.findOpponent();
    table.cut(b);
    c.findOpponent();
    expect(a.started || c.started).toBe(false);
    expect(c.lobby.state).toBe('queue');
  });

  it('each player reads the game in their own language', async () => {
    const table = new Table();
    setLanguage('en');
    const a = await table.join();
    setLanguage('ru');
    const b = await table.join();
    a.findOpponent();
    b.findOpponent();
    a.economyAction({ type: 'build_power_plant' });
    b.economyAction({ type: 'build_power_plant' });
    const { state } = table.match(a);
    for (const team of ['player', 'enemy'] as const) state.teams[team].economy.metal = 5000;
    table.run(40);
    // a scouted machine keeps the name its owner gave it
    const seen = a.view!.events.map(e => (e.type === 'enemy_new_design' ? '' : e.text));
    expect(JSON.stringify([seen, a.view!.chat, a.view!.production, a.view!.tactics, a.view!.serial])).not.toMatch(/[а-яё]/i);
    expect(b.view!.events.length).toBeGreaterThan(0);
    expect(b.view!.events.every(e => /[а-яё]/i.test(e.text))).toBe(true);
  }, 30_000);
});

describe('coins', () => {
  it('a purchase is virtual, counted once per id and capped per day', () => {
    let now = Date.UTC(2026, 0, 1, 12);
    const store = new Store(':memory:', () => now);
    const { account } = store.createAccount();
    expect(store.balance(account.id)).toBe(COINS.INITIAL_BALANCE);
    expect(store.buy(account.id, 'p1', 500)).toBe('ok');
    expect(store.buy(account.id, 'p1', 500)).toBe('repeated');
    expect(store.balance(account.id)).toBe(COINS.INITIAL_BALANCE + 500);
    expect(store.buy(account.id, 'p2', 500)).toBe('ok');
    expect(store.buy(account.id, 'p3', 50)).toBe('cap');
    now += 86_400_000;
    expect(store.buy(account.id, 'p3', 50)).toBe('ok');
  });

  it('spending stops at zero and is counted once', () => {
    const store = new Store();
    const { account } = store.createAccount();
    store.spend(account.id, 'r1', 'production', 0.123);
    store.spend(account.id, 'r1', 'production', 0.123);
    expect(store.balance(account.id)).toBe(COINS.INITIAL_BALANCE - 0.123);
    store.spend(account.id, 'r2', 'tactical', 10_000);
    expect(store.balance(account.id)).toBe(0);
  });

  it('the shop adds coins on the server and the match sees them; the client cannot name an amount', async () => {
    const table = new Table();
    const c = await table.join();
    c.start('human');
    c.buyCoins('medium');
    table.run(0.3);
    expect(c.profile!.coins).toBe(COINS.INITIAL_BALANCE + 150);
    expect(c.view!.coins.balance).toBe(COINS.INITIAL_BALANCE + 150);
    expect(parseClientMessage(JSON.stringify({ t: 'buy', pack: 'huge', coins: 1e6, purchaseId: 'x' }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: 'buy', pack: 'small', coins: 1e6, purchaseId: 'x' }))).toEqual({ t: 'buy', pack: 'small', purchaseId: 'x' });
  });
});

describe('accounts', () => {
  it('coming back keeps the account; the database never holds the token', async () => {
    const table = new Table();
    const box = new Map([['ironcore_campaign_v1', JSON.stringify({ unlocked: 3, best: { 1: 300 } })], ['ironcore_settings_v2', '{"apiKey":"sk-old"}']]);
    const a = await table.join(box);
    a.setNickname('Rusty Nail');
    const token = box.get('ironcore_token')!;
    expect(a.profile!.campaign).toEqual({ unlocked: 3, best: { 1: 300 } }); // progress of the browser-only game
    expect(box.has('ironcore_settings_v2')).toBe(false); // and its stored key is gone
    const again = await table.join(box);
    expect(again.profile!.nickname).toBe('Rusty Nail');
    expect(a.net).toBe('replaced'); // the newer tab wins
    expect(table.store.findByToken('x'.repeat(32))).toBeNull();
    const rows = (table.store as unknown as { db: { prepare(q: string): { all(): unknown[] } } }).db.prepare('SELECT * FROM accounts').all();
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('a campaign match waits for its player', async () => {
    const table = new Table();
    const box = new Map<string, string>();
    const a = await table.join(box);
    a.start('human');
    table.run(3);
    const time = a.gameTime;
    table.cut(a);
    table.run(30);
    const back = await table.join(box);
    expect(back.view!.mode).toBe('human');
    expect(back.gameTime).toBeCloseTo(time, 0);
  });

  it('a full server refuses new matches', async () => {
    const table = new Table(undefined, { maxMatches: 1 });
    const a = await table.join();
    const b = await table.join();
    a.start('human');
    b.start('human');
    expect(b.started).toBe(false);
    expect(b.notices[0].text).toMatch(/переполнен/);
    a.restart(); // one's own place is not a new one
    expect(a.started).toBe(true);
    a.leaveMatch();
    b.start('human');
    expect(b.started).toBe(true);
  });
});

describe('what a client may send', () => {
  it('garbage is dropped, texts are cut, numbers stay in range', () => {
    for (const bad of ['', '{', 'null', '[]', '{"t":"nope"}', '{"t":"order","agent":"general","text":"x","input":"text"}', '{"t":"start","mode":"arena","level":1}', '{"t":"start","mode":"human","level":1e9}', '{"t":"cancelSite","id":"<b>"}', '{"t":"plan","patch":{"stance":"win"}}'])
      expect(parseClientMessage(bad)).toBeNull();
    const order = parseClientMessage(JSON.stringify({ t: 'order', agent: 'engineer', input: 'voice', text: 'я'.repeat(9000) + '\u0000', seconds: 1e9 }));
    expect(order).toMatchObject({ seconds: 60 });
    expect((order as { text: string }).text).toHaveLength(ORDER_MAX);
    expect((parseClientMessage(JSON.stringify({ t: 'queue', instructions: 'я'.repeat(9000) })) as { instructions: string }).instructions).toHaveLength(COMMANDER_INSTRUCTIONS_MAX);
    expect(parseClientMessage('{"t":"room","instructions":{"a":1}}')).toEqual({ t: 'room' });
    expect(parseClientMessage(JSON.stringify({ t: 'economy', action: { type: 'build_harvester', count: 1e9, team: 'enemy' } }))).toEqual({ t: 'economy', action: { type: 'build_harvester', count: 8 } });
    expect(parseClientMessage(JSON.stringify({ t: 'settings', settings: { matchCoinLimit: 1e9, model: 'x' } }))).toEqual({ t: 'settings', settings: { matchCoinLimit: COINS.MAX_MATCH_LIMIT } });
  });

  it('locked levels and requests before the greeting do nothing', async () => {
    const table = new Table();
    const got: string[] = [];
    const line = table.server.connect({ ip: '1.2.3.4', send: d => got.push(d), close() {} });
    line.message('{"t":"queue"}');
    expect(got).toEqual(['{"t":"error","code":"bad_request"}']);
    const c = await table.join();
    c.selectedLevel = 5;
    c.start('human');
    expect(c.started).toBe(false);
  });

  it('a flood is refused', () => {
    let now = 0;
    const limit = new RateLimit(3, 1, () => now);
    expect([1, 2, 3, 4].map(() => limit.take())).toEqual([true, true, true, false]);
    now += 2000;
    expect([1, 2, 3].map(() => limit.take())).toEqual([true, true, false]);
  });
});

describe('configuration', () => {
  it('the model comes from the server environment only', () => {
    expect(configFromEnv({}).llm.provider).toBe('offline');
    const c = configFromEnv({ LLM_PROXY_TARGET: 'http://127.0.0.1:8000/v1', LLM_MODEL: 'local', LLM_API_KEY: 'sk-secret' });
    expect(c.llm).toMatchObject({ provider: 'custom', baseUrl: 'http://127.0.0.1:8000/v1', model: 'local' });
    expect(configFromEnv({ LLM_BASE_URL: 'https://openrouter.ai/api/v1', LLM_API_KEY: 'k' }).llm.provider).toBe('openrouter');
    expect(describeLLM(c.llm)).not.toContain('sk-secret');
    expect(configFromEnv({ LLM_PROVIDER: 'openrouter', LLM_API_KEY: 'k', LLM_ROUTING: 'throughput' }).llm.routing).toBe('throughput');
    expect(() => configFromEnv({ LLM_PROVIDER: 'openrouter', LLM_ROUTING: 'fast' })).toThrow(/LLM_ROUTING/);
    expect(() => configFromEnv({ LLM_PROVIDER: 'skynet' })).toThrow(/unknown provider/);
  });

  it('the client finds the server on its own address unless told otherwise', () => {
    expect(serverUrl(undefined, { protocol: 'https:', host: 'game.example' })).toBe('wss://game.example/ws');
    expect(serverUrl('http://10.0.0.2:8787/', { protocol: 'https:', host: 'x' })).toBe('ws://10.0.0.2:8787/ws');
  });
});
