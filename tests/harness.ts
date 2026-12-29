import { vi } from 'vitest';
import { GameServer } from '../server/GameServer';
import { LLMConnection } from '../server/ai/llm/LLMClient';
import { LLMSettings } from '../server/ai/types';
import { Match, Seat } from '../server/game/Match';
import { Store } from '../server/store/Store';
import { COINS } from '../shared/config/coins';
import { ServerMessage } from '../shared/protocol';
import { GameClient } from '../src/game/GameClient';
import { OpenSocket } from '../src/net/socket';

export const OFFLINE: LLMConnection = { provider: 'offline', apiKey: '', model: '', baseUrl: '' };

/** Agent settings of a server without a model. */
export const DEFAULT_SETTINGS: LLMSettings = {
  ...OFFLINE,
  enemyUsesLLM: true,
  autonomousTactics: true,
  chargeEnemyToPlayer: false,
  autoSpeakResponse: true,
  matchCoinLimit: COINS.DEFAULT_MATCH_LIMIT,
  soundMuted: false,
};

/** A browser's localStorage. */
export function stubStorage(store = new Map<string, string>()) {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  });
  return store;
}

/** A server and any number of browsers in one process: the same messages as over the network. */
export class Table {
  readonly store: Store;
  readonly server: GameServer;
  private lines = new Map<GameClient, { log: string[]; cut: () => void }>();

  constructor(llm: LLMConnection = OFFLINE, o: { maxMatches?: number; now?: () => number } = {}) {
    this.store = new Store(':memory:', o.now);
    this.server = new GameServer({ store: this.store, llm, maxMatches: o.maxMatches });
  }

  /** A player opens the page. `storage` is their browser; pass the same one to come back. */
  async join(storage = new Map<string, string>()): Promise<GameClient> {
    const line = { log: [] as string[], cut: () => {} };
    const open: OpenSocket = events => {
      let alive = true;
      const close = () => {
        if (!alive) return;
        alive = false;
        link.closed();
        events.closed();
      };
      const link = this.server.connect({
        ip: '127.0.0.1',
        send: data => {
          if (!alive) return;
          line.log.push(data);
          events.message(data);
        },
        close,
      });
      line.cut = close;
      queueMicrotask(() => events.open());
      return { send: data => alive && link.message(data), close };
    };
    stubStorage(storage);
    const client = new GameClient(open);
    this.lines.set(client, line);
    client.connect();
    await Promise.resolve();
    await Promise.resolve();
    return client;
  }

  /** Everything this browser has received, as it came over the wire. */
  received(c: GameClient): string[] {
    return this.lines.get(c)!.log;
  }

  messages<T extends ServerMessage['t']>(c: GameClient, t: T): Extract<ServerMessage, { t: T }>[] {
    return this.received(c)
      .map(s => JSON.parse(s) as ServerMessage)
      .filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t);
  }

  /** The network drops; the client's own retry is not waited for. */
  cut(c: GameClient) {
    this.lines.get(c)!.cut();
  }

  /** The server's side of the match a player is in. */
  match(c: GameClient): Match {
    return this.matches().find(m => m.id === c.view?.id)!;
  }

  seat(c: GameClient): Seat {
    const m = this.match(c);
    return m.seats.find(s => s.player.nickname === c.profile!.nickname)!;
  }

  matches(): Match[] {
    const s = this.server as unknown as { matches: Set<Match>; clients: Set<{ match: Match | null }> };
    return [...new Set([...s.matches, ...[...s.clients].flatMap(c => (c.match ? [c.match] : []))])];
  }

  run(seconds: number) {
    for (let t = 0; t < seconds - 1e-9; t += 0.1) this.server.update(0.1);
  }
}
