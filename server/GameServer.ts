import { randomInt } from 'node:crypto';
import { COIN_PACKS } from '../shared/config/coins';
import { Lang } from '../shared/i18n';
import { ClientMessage, ErrorCode, PROTOCOL_VERSION, ROOM_CODE_LENGTH, ServerMessage } from '../shared/protocol';
import { LLMConnection } from './ai/llm/LLMClient';
import { Match, MatchPlayer, MatchResult, Seat, Viewer } from './game/Match';
import { agreeOnField } from './game/arena';
import { totalsView } from './game/view';
import { RateLimit } from './net/limits';
import { cleanNickname, parseClientMessage } from './net/validate';
import { Store } from './store/Store';

/** One client connection, whatever carries it (a WebSocket, or a pair of callbacks in tests). */
export interface Connection {
  send(data: string): void;
  close(): void;
  /** client address, for limits only */
  ip: string;
}

export interface GameServerOptions {
  store: Store;
  llm: LLMConnection;
  maxMatches?: number;
}

interface Client {
  conn: Connection;
  accountId: string | null;
  lang: Lang;
  viewer: Viewer;
  match: Match | null;
  seat: Seat | null;
  /** the prompt for their commander in the arena fight they are looking for */
  arenaInstructions?: string;
  /** the field they would like; undefined — any */
  arenaField?: number;
  rate: RateLimit;
  strikes: number;
}

/** A match nobody plays is dropped after this long. */
const IDLE_MATCH_SEC = 15 * 60;
/** A finished arena match waits only for the two players to read the result. */
const FINISHED_MATCH_SEC = 5 * 60;
/** Snapshots of moving things per second; the simulation itself takes smaller steps. */
const TICK_SEC = 0.1;
/** Everything else (stocks, plans, events) is compared and sent this often. */
const VIEW_SEC = 0.25;
/** No look-alike characters in room codes. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** The whole server without the network: accounts, matches, the arena lobby and the coin shop. */
export class GameServer {
  private store: Store;
  private llm: LLMConnection;
  private maxMatches: number;
  private clients = new Set<Client>();
  private matches = new Set<Match>();
  private queue: Client[] = [];
  private rooms = new Map<string, Client>();
  private signups = new Map<string, RateLimit>();
  private sinceTick = 0;
  private sinceView = 0;

  constructor(o: GameServerOptions) {
    this.store = o.store;
    this.llm = o.llm;
    this.maxMatches = o.maxMatches ?? 100;
  }

  /** Whether the server can serve players: without the database it cannot. */
  healthy(): boolean {
    return this.store.alive();
  }

  stats() {
    return { players: this.online(), matches: [...this.matches].filter(m => m.started && !m.result).length };
  }

  private online(): number {
    let n = 0;
    for (const c of this.clients) if (c.accountId) n++;
    return n;
  }

  // ───────────────────────────── Connections ─────────────────────────────

  connect(conn: Connection): { message(data: string): void; closed(): void } {
    const client: Client = {
      conn,
      accountId: null,
      lang: 'en',
      viewer: { send: m => conn.send(JSON.stringify(m)), speech: false },
      match: null,
      seat: null,
      rate: new RateLimit(40, 15),
      strikes: 0,
    };
    this.clients.add(client);
    return {
      message: data => this.receive(client, data),
      closed: () => this.disconnected(client),
    };
  }

  private send(c: Client, msg: ServerMessage) {
    c.viewer.send(msg);
  }

  private error(c: Client, code: ErrorCode) {
    this.send(c, { t: 'error', code });
  }

  private receive(c: Client, data: string) {
    if (!this.clients.has(c)) return;
    if (!c.rate.take()) {
      // a script that keeps flooding is cut off, an impatient player only told
      if (++c.strikes > 200) this.drop(c);
      else if (c.strikes % 20 === 1) this.error(c, 'too_many');
      return;
    }
    const msg = parseClientMessage(data);
    if (!msg) return this.error(c, 'bad_request');
    try {
      if (msg.t === 'hello') this.hello(c, msg);
      else if (c.accountId) this.handle(c, c.accountId, msg);
      else this.error(c, 'bad_request');
    } catch (e) {
      console.error(`[server] ${msg.t} failed`, e);
      this.error(c, 'bad_request');
    }
  }

  private drop(c: Client) {
    this.disconnected(c);
    c.conn.close();
  }

  private disconnected(c: Client) {
    if (!this.clients.delete(c)) return;
    this.leaveLobby(c, false);
    if (c.match && c.seat?.viewer === c.viewer) c.match.detach(c.seat);
    c.match = null;
    c.seat = null;
  }

  private hello(c: Client, msg: Extract<ClientMessage, { t: 'hello' }>) {
    if (c.accountId) return this.error(c, 'bad_request');
    if (msg.version !== PROTOCOL_VERSION) {
      this.error(c, 'version');
      return this.drop(c);
    }
    let account = msg.token ? this.store.findByToken(msg.token) : null;
    let token: string | undefined;
    if (!account) {
      if (!this.maySignUp(c.conn.ip)) {
        this.error(c, 'too_many');
        return this.drop(c);
      }
      ({ account, token } = this.store.createAccount(msg.campaign));
    }
    // the newest tab wins: two of them must not steer one army
    for (const other of [...this.clients]) {
      if (other === c || other.accountId !== account.id) continue;
      this.error(other, 'replaced');
      this.drop(other);
    }
    c.accountId = account.id;
    c.lang = msg.lang;
    c.viewer.speech = !!msg.speech;
    this.send(c, { t: 'welcome', token, profile: this.store.profile(account.id), online: this.online() });
    const match = [...this.matches].find(m => m.seatOf(account.id) && m.started && !(m.mode === 'arena' && m.result));
    if (match) this.enter(c, match);
    else this.preview(c, account.unlocked);
  }

  /** New accounts bring free coins, so one address opens only so many of them. */
  private maySignUp(ip: string): boolean {
    if (this.signups.size > 5000) for (const [k, limit] of this.signups) if (limit.idle()) this.signups.delete(k);
    let limit = this.signups.get(ip);
    if (!limit) this.signups.set(ip, (limit = new RateLimit(20, 20 / 3600)));
    return limit.take();
  }

  // ───────────────────────────── Matches ─────────────────────────────

  private player(c: Client): MatchPlayer {
    const a = this.store.account(c.accountId!)!;
    return { accountId: a.id, nickname: a.nickname, wins: a.wins, losses: a.losses, lang: c.lang, settings: a.settings, wallet: this.store.wallet(a.id) };
  }

  private enter(c: Client, match: Match) {
    if (c.match && c.match !== match) this.abandon(c);
    c.match = match;
    c.seat = match.seatOf(c.accountId!)!;
    match.setLanguage(c.seat, c.lang);
    match.attach(c.seat, c.viewer);
  }

  /** Leaves the current match: a live arena fight is surrendered, any other match is thrown away. */
  private abandon(c: Client) {
    const { match, seat } = c;
    c.match = null;
    c.seat = null;
    if (!match || !seat) return;
    match.surrender(seat);
    // an answer still on its way must not reach the player in the next match
    match.detach(seat);
    if (match.mode !== 'arena' || !match.seats.some(s => s.viewer)) this.discard(match);
  }

  private discard(match: Match) {
    this.matches.delete(match);
    match.dispose();
  }

  /** The map of a level behind the start screen; its clock does not run. */
  private preview(c: Client, level: number) {
    this.enter(c, new Match({ mode: 'human', level, players: [this.player(c)], llm: this.llm }));
  }

  private full(): boolean {
    return this.matches.size >= this.maxMatches;
  }

  private startSolo(c: Client, mode: 'human' | 'spectator', level: number, instructions = '') {
    const unlocked = this.store.account(c.accountId!)!.unlocked;
    if (level > unlocked) return this.error(c, 'bad_request');
    this.leaveLobby(c);
    // the match being replaced frees its own place
    if (this.full() && !(c.match && this.matches.has(c.match) && c.match.mode !== 'arena')) return this.error(c, 'busy');
    this.launch(new Match({ mode, level, players: [this.player(c)], llm: this.llm, instructions: mode === 'spectator' ? instructions : '', onEnd: (m, r) => this.ended(m, r) }), [c]);
  }

  private startArena(a: Client, b: Client, field?: number) {
    const pair = randomInt(2) ? [a, b] : [b, a];
    this.launch(new Match({ mode: 'arena', field, players: pair.map(c => ({ ...this.player(c), instructions: c.arenaInstructions })), llm: this.llm, onEnd: (m, r) => this.ended(m, r) }), pair);
  }

  private launch(match: Match, clients: Client[]) {
    this.matches.add(match);
    match.start();
    for (const c of clients) this.enter(c, match);
    match.announce();
  }

  private ended(match: Match, result: MatchResult) {
    if (match.mode === 'human' && result.winner === 'player') {
      this.store.recordVictory(match.seats[0].player.accountId, match.level, match.state.gameTime);
    } else if (match.mode === 'arena') {
      const winner = match.seats.find(s => s.team === result.winner)!;
      const loser = match.seats.find(s => s !== winner)!;
      this.store.recordArena(winner.player.accountId, loser.player.accountId);
      for (const [seat, rival] of [[winner, loser], [loser, winner]]) {
        const { player, team, director } = seat;
        this.store.saveJournal(player.accountId, {
          id: match.id,
          opponent: rival.player.nickname,
          won: seat === winner,
          reason: result.reason,
          duration: Math.floor(match.state.gameTime),
          field: match.field,
          prompt: director.commanderInstructions[team],
          totals: totalsView(match.state, team),
          entries: director.battleLog.entries,
        });
      }
    }
    for (const seat of match.seats) this.sendProfile(seat.player.accountId);
  }

  private sendProfile(accountId: string) {
    for (const c of this.clients) if (c.accountId === accountId) this.send(c, { t: 'profile', profile: this.store.profile(accountId) });
  }

  // ───────────────────────────── Arena lobby ─────────────────────────────

  private leaveLobby(c: Client, tell = true) {
    const waiting = this.queue.includes(c) || [...this.rooms.values()].includes(c);
    if (!waiting) return;
    this.queue = this.queue.filter(x => x !== c);
    for (const [code, host] of this.rooms) if (host === c) this.rooms.delete(code);
    if (tell) this.send(c, { t: 'lobby', lobby: { state: 'idle' } });
    this.tellQueue();
  }

  private tellQueue() {
    for (const c of this.queue) this.send(c, { t: 'lobby', lobby: { state: 'queue', players: this.queue.length } });
  }

  /** An arena fight that still goes on: its player cannot look for another one. */
  private fighting(c: Client): boolean {
    return c.match?.mode === 'arena' && !c.match.result;
  }

  private joinQueue(c: Client) {
    if (this.fighting(c)) return;
    this.leaveLobby(c);
    if (this.full()) return this.error(c, 'busy');
    const rival = this.queue.shift();
    if (rival) {
      this.send(rival, { t: 'lobby', lobby: { state: 'idle' } });
      this.tellQueue();
      this.startArena(rival, c, agreeOnField(rival.arenaField, c.arenaField));
      return;
    }
    this.queue.push(c);
    this.tellQueue();
  }

  private openRoom(c: Client) {
    if (this.fighting(c)) return;
    this.leaveLobby(c);
    let code: string;
    do {
      code = Array.from({ length: ROOM_CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    } while (this.rooms.has(code));
    this.rooms.set(code, c);
    this.send(c, { t: 'lobby', lobby: { state: 'room', code } });
  }

  private joinRoom(c: Client, code: string) {
    if (this.fighting(c)) return;
    const host = this.rooms.get(code);
    if (!host) return this.error(c, 'no_room');
    if (host === c) return this.error(c, 'own_room');
    if (this.full()) return this.error(c, 'busy');
    this.leaveLobby(c);
    this.leaveLobby(host);
    this.startArena(host, c, host.arenaField); // whoever opens a room chooses its field
  }

  // ───────────────────────────── Requests ─────────────────────────────

  private handle(c: Client, accountId: string, msg: Exclude<ClientMessage, { t: 'hello' }>) {
    switch (msg.t) {
      case 'lang':
        c.lang = msg.lang;
        // the waiting match has names and a greeting in the old language: make it anew
        if (c.match && !c.match.started) this.preview(c, c.match.level);
        else if (c.match && c.seat) c.match.setLanguage(c.seat, msg.lang);
        return;
      case 'settings': {
        const settings = { ...this.store.account(accountId)!.settings, ...msg.settings };
        this.store.setSettings(accountId, settings);
        if (c.match && c.seat) c.match.applySettings(c.seat, settings);
        return this.sendProfile(accountId);
      }
      case 'nickname': {
        const name = cleanNickname(msg.nickname);
        if (!name) return this.error(c, 'bad_nickname');
        this.store.setNickname(accountId, name);
        return this.sendProfile(accountId);
      }
      case 'buy': {
        const pack = COIN_PACKS.find(p => p.id === msg.pack)!;
        const done = this.store.buy(accountId, msg.purchaseId, pack.coins);
        if (done === 'cap') return this.error(c, 'purchase_cap');
        if (c.seat) {
          c.seat.director.billing.refilled();
          c.seat.dirty = true;
        }
        this.sendProfile(accountId);
        return this.send(c, { t: 'purchased', coins: pack.coins });
      }
      case 'level': {
        const playing = c.match?.started && !c.match.result;
        if (!playing && msg.level <= this.store.account(accountId)!.unlocked) this.preview(c, msg.level);
        return;
      }
      case 'start':
        if (!this.fighting(c)) this.startSolo(c, msg.mode, msg.level, msg.instructions);
        return;
      case 'restart':
        if (c.match?.started && c.match.mode !== 'arena') this.startSolo(c, c.match.mode, c.match.level, c.match.instructions);
        return;
      case 'leave': {
        const level = c.match && c.match.mode !== 'arena' ? c.match.level : Infinity;
        this.abandon(c);
        return this.preview(c, Math.min(level, this.store.account(accountId)!.unlocked));
      }
      case 'queue':
        c.arenaInstructions = msg.instructions;
        c.arenaField = msg.field;
        return this.joinQueue(c);
      case 'room':
        c.arenaInstructions = msg.instructions;
        c.arenaField = msg.field;
        return this.openRoom(c);
      case 'join':
        c.arenaInstructions = msg.instructions;
        return this.joinRoom(c, msg.code);
      case 'leaveLobby':
        return this.leaveLobby(c);
      case 'journals':
        return this.send(c, { t: 'journals', ...this.store.journals(accountId, msg.before) });
      case 'journal': {
        const journal = this.store.journal(accountId, msg.id);
        return journal ? this.send(c, { t: 'journal', journal }) : this.error(c, 'bad_request');
      }
    }
    const { match, seat } = c;
    if (!match || !seat) return;
    switch (msg.t) {
      case 'pause':
        return match.pause(seat, msg.paused);
      case 'timeScale':
        return match.setTimeScale(seat, msg.scale);
      case 'order':
        return match.order(seat, msg.agent, msg.text, msg.seconds);
      case 'confirm':
        return match.confirm(seat);
      case 'cancel':
        return match.cancel(seat);
      case 'trial':
        return match.trial(seat);
      case 'plan':
        return match.plan(seat, msg.patch);
      case 'revert':
        return match.revert(seat);
      case 'economy':
        return match.economy(seat, msg.action);
      case 'cancelOrder':
        return match.cancelOrder(seat, msg.id);
      case 'cancelSite':
        return match.cancelSite(seat, msg.id);
      case 'toggleFactory':
        return match.toggleFactory(seat, msg.id);
      case 'surrender':
        return match.surrender(seat);
    }
  }

  // ───────────────────────────── Clock ─────────────────────────────

  /** Moves every match by `dt` real seconds and sends what changed. */
  update(dt: number) {
    this.sinceTick += dt;
    this.sinceView += dt;
    const tick = this.sinceTick >= TICK_SEC - 1e-6;
    const all = this.sinceView >= VIEW_SEC - 1e-6;
    if (tick) this.sinceTick = 0;
    if (all) this.sinceView = 0;
    for (const match of this.matches) {
      try {
        match.advance(dt);
        if (tick) match.sendTicks();
        match.sendViews(all);
      } catch (e) {
        // one broken match must not stop the others
        console.error(`[server] match ${match.id} failed`, e);
        this.discard(match);
        for (const c of this.clients) if (c.match === match) this.drop(c);
        continue;
      }
      if (match.idleFor > (match.result && match.mode === 'arena' ? FINISHED_MATCH_SEC : IDLE_MATCH_SEC) && !match.seats.some(s => s.viewer)) this.discard(match);
    }
    // the start screen's map is not in the list of matches, but its texts still follow the settings
    if (all) for (const c of this.clients) if (c.match && !this.matches.has(c.match)) c.match.sendViews(false);
  }
}
