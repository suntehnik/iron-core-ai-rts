import { randomUUID } from 'node:crypto';
import { GAME_BALANCE, buildingSlot } from '../../shared/config/balance';
import { COINS } from '../../shared/config/coins';
import { commanderName } from '../../shared/config/commanders';
import { levelConfig } from '../../shared/config/levels';
import { Lang, MessageKey, t } from '../../shared/i18n';
import { ChatView, EconomyAction, GameMode, MatchView, OpponentView, PlanPatch, PlayerSettings, ServerMessage, TIME_SCALES } from '../../shared/protocol';
import { AgentId } from '../../shared/types/agent';
import { Team } from '../../shared/types/game';
import { RobotDesign } from '../../shared/types/robot';
import { AIDirector } from '../ai/AIDirector';
import { Wallet } from '../ai/AIBilling';
import { LLMConnection } from '../ai/llm/LLMClient';
import { ChatMessage, LLMSettings, ProductionProposal } from '../ai/types';
import { AI_TARIFFS } from '../config/tariffs';
import { TrialReport, pickTrialOpponent, runDesignTrialAsync, trialKey, trialVerdict } from '../engine/DesignTrial';
import { GameState, opposite } from '../engine/GameState';
import { withLanguage } from '../language';
import { fieldName } from '../../shared/config/arenaFields';
import { arenaLevel } from './arena';
import { matchView, tickView } from './view';

/** "Test it" by voice or text, in any game language */
const TRIAL_COMMAND = /^(испыта|протестир|тест|на стенд|проверь в бою|test|try it|bench|prova|testa|collauda)/i;
/** A player who lost connection has this long to come back to an arena fight. */
export const RECONNECT_GRACE_SEC = 45;
/** Longest step of the simulation, seconds. */
const MAX_STEP = 0.1;
const CHAT_MAX = 60;

export interface MatchPlayer {
  accountId: string;
  nickname: string;
  wins: number;
  losses: number;
  lang: Lang;
  settings: PlayerSettings;
  wallet: Wallet;
  /** arena: the prompt for their own commander, given before the fight */
  instructions?: string;
}

/** The connection of a seat's player; null while they are away. */
export interface Viewer {
  send(msg: ServerMessage): void;
  /** the client can read answers aloud */
  speech: boolean;
}

/** Design test bench run for the pending proposal (brief §9). */
interface Trial {
  proposalId: string;
  candidate: RobotDesign;
  opponent: RobotDesign;
  opponentSource: 'observed' | 'baseline';
  status: 'running' | 'done';
  startedAt: number; // game time
  readyAt: number; // game time
  /** null while the server still computes it */
  report: TrialReport | null;
}

/** A player's place in a match: their side, their agents, and what has been shown to them. */
export interface Seat {
  team: Team;
  player: MatchPlayer;
  director: AIDirector;
  viewer: Viewer | null;
  /** seconds without a connection */
  awayFor: number;
  home: { x: number; y: number };
  chat: ChatView[];
  proposal: ProductionProposal | null;
  trial: Trial | null;
  intercepts: MatchView['intercepts'];
  /** machines the client already knows the looks of */
  introduced: Set<string>;
  lastEffect: number;
  /** JSON of every view field as it was last sent */
  sent: Map<string, string>;
  /** the view changed because of something the player did or an agent said: do not wait for the next slow update */
  dirty: boolean;
}

export interface MatchResult {
  winner: Team;
  reason: 'hq' | 'surrender' | 'disconnect';
}

export interface MatchOptions {
  mode: GameMode;
  /** campaign level (human and spectator modes) */
  level?: number;
  /** arena: the campaign level whose terrain is played; undefined — a random map */
  field?: number;
  /** one player, or two for the arena (in random order: the first plays the left side) */
  players: MatchPlayer[];
  llm: LLMConnection;
  /** orders for the teal commander in AI vs AI */
  instructions?: string;
  onEnd?: (match: Match, result: MatchResult) => void;
}

/** One game on the server: the simulation, the agents of its players and what each player sees. */
export class Match {
  readonly id: string = randomUUID().slice(0, 8);
  readonly mode: GameMode;
  readonly level: number;
  readonly field: number | null;
  readonly instructions: string;
  readonly state: GameState;
  readonly seats: Seat[];
  started = false;
  timeScale = 1;
  result: MatchResult | null = null;
  /** real seconds since the match ended or lost its last player; the server drops it after a while */
  idleFor = 0;
  private nextId = 1;
  private trialCache = new Map<string, Promise<TrialReport>>();
  private readonly llm: LLMConnection;
  private readonly onEnd: MatchOptions['onEnd'];

  constructor(o: MatchOptions) {
    this.mode = o.mode;
    this.level = o.level ?? 1;
    this.field = (o.mode === 'arena' && o.field) || null;
    this.instructions = o.instructions ?? '';
    this.llm = o.llm;
    this.onEnd = o.onEnd;
    const langs: Partial<Record<Team, Lang>> = {};
    const teams: Team[] = ['player', 'enemy'];
    o.players.forEach((p, i) => (langs[teams[i]] = p.lang));
    // the seats do not exist yet while the state is built
    const langOf = (team: Team) => this.seats?.find(s => s.team === team)?.player.lang ?? langs[team];
    this.state = withLanguage(o.players[0].lang, () => {
      const runAs = <T>(team: Team, fn: () => T): T => {
        const lang = langOf(team);
        return lang ? withLanguage(lang, fn) : fn();
      };
      return o.mode === 'arena'
        ? new GameState({ level: arenaLevel(o.field), fair: true, equalStart: true, runAs })
        : new GameState({ level: levelConfig(this.level), fair: o.mode === 'spectator', runAs });
    });
    this.seats = o.players.map((player, i) => this.createSeat(teams[i], player));
    for (const seat of this.seats) this.speakAs(seat, () => this.greet(seat));
  }

  private createSeat(team: Team, player: MatchPlayer): Seat {
    const seat: Seat = {
      team,
      player,
      director: null as unknown as AIDirector,
      viewer: null,
      awayFor: 0,
      home: buildingSlot(team, 'command_center'),
      chat: [],
      proposal: null,
      trial: null,
      intercepts: [],
      introduced: new Set(),
      lastEffect: 0,
      sent: new Map(),
      dirty: true,
    };
    seat.director = new AIDirector(
      this.agentSettings(player.settings),
      {
        chat: m => this.pushChat(seat, m),
        proposal: p => {
          seat.proposal = p;
          if (!p || seat.trial?.proposalId !== p.id) seat.trial = null;
          seat.dirty = true;
        },
        tactical: () => (seat.dirty = true),
        intercept: (text, _source, from) => {
          seat.intercepts = [{ id: this.nextId++, text, team: from === seat.team ? ('player' as const) : ('enemy' as const) }, ...seat.intercepts].slice(0, 10);
          const label = this.mode === 'spectator' ? commanderName(from) : t('ctrl.intercept');
          this.state.pushEvent(seat.team, 'intercept', `${label}: «${text}»`, false);
          seat.dirty = true;
        },
        changed: () => (seat.dirty = true),
      },
      team,
      player.wallet,
    );
    seat.director.billing.onWarning = text => this.notify(seat, text, 'warn');
    seat.director.setMode(this.mode);
    if (this.mode === 'spectator') seat.director.setCommanderInstructions('player', this.instructions);
    if (this.mode === 'arena') seat.director.setCommanderInstructions(team, player.instructions ?? '');
    return seat;
  }

  private agentSettings(s: PlayerSettings): LLMSettings {
    return {
      ...this.llm,
      enemyUsesLLM: true,
      chargeEnemyToPlayer: false,
      soundMuted: false,
      autonomousTactics: s.autonomousTactics,
      autoSpeakResponse: s.autoSpeakResponse,
      // nobody buys an advantage: arena players have the same coins to spend
      matchCoinLimit: this.mode === 'arena' ? COINS.ARENA_MATCH_LIMIT : s.matchCoinLimit,
    };
  }

  private greet(seat: Seat) {
    const text = this.mode === 'arena' ? t('arena.hello') : t('ctrl.hello', { name: this.state.teams[seat.team].design.name });
    this.pushChat(seat, { id: 'hello', role: 'engineer', text, timestamp: 0, source: 'local' });
  }

  private speakAs<T>(seat: Seat, fn: () => T): T {
    return withLanguage(seat.player.lang, fn);
  }

  // ───────────────────────────── Players ─────────────────────────────

  seatOf(accountId: string): Seat | undefined {
    return this.seats.find(s => s.player.accountId === accountId);
  }

  opponentOf(seat: Seat): OpponentView | null {
    const other = this.seats.find(s => s !== seat);
    if (!other) return null;
    const { nickname, wins, losses } = other.player;
    // half a second: a seat is empty for a moment when the match opens or the page reloads
    const away = !other.viewer && other.awayFor > 0.5 && !this.result;
    return { nickname, wins, losses, connected: !away, returnIn: away ? Math.max(0, Math.ceil(RECONNECT_GRACE_SEC - other.awayFor)) : null };
  }

  /** Shows the match to the seat's player from scratch (a new match, or a player who came back). */
  attach(seat: Seat, viewer: Viewer) {
    seat.viewer = viewer;
    seat.awayFor = 0;
    this.idleFor = 0;
    seat.introduced.clear();
    seat.sent.clear();
    // flashes that happened before are not worth replaying
    seat.lastEffect = this.state.effects.reduce((m, e) => Math.max(m, e.id), seat.lastEffect);
    const view = this.speakAs(seat, () => matchView(this, seat));
    for (const [k, v] of Object.entries(view)) seat.sent.set(k, JSON.stringify(v));
    const { cols, rows, cells } = this.state.terrain;
    viewer.send({ t: 'match', view, terrain: { cols, rows, cells: Buffer.from(cells).toString('base64') } });
    viewer.send(this.speakAs(seat, () => tickView(this, seat)));
    seat.dirty = false;
    for (const s of this.seats) if (s !== seat) s.dirty = true;
  }

  detach(seat: Seat) {
    seat.viewer = null;
    for (const s of this.seats) s.dirty = true;
  }

  setLanguage(seat: Seat, lang: Lang) {
    seat.player.lang = lang;
    seat.dirty = true;
  }

  applySettings(seat: Seat, settings: PlayerSettings) {
    seat.player.settings = settings;
    this.speakAs(seat, () => seat.director.updateSettings(this.agentSettings(settings)));
    seat.dirty = true;
  }

  /** The match is over for good: answers the agents still wait for are dropped. */
  dispose() {
    for (const s of this.seats) this.speakAs(s, () => s.director.resetMatch());
  }

  // ───────────────────────────── Time ─────────────────────────────

  /** Moves the match by `dt` real seconds. */
  advance(dt: number) {
    if (this.result || (this.started && !this.seats.some(s => s.viewer))) this.idleFor += dt;
    if (!this.started || this.result) return;
    if (this.mode === 'arena') this.watchConnections(dt);
    // a campaign match waits for its player; an arena fight goes on
    else if (!this.seats[0].viewer) return;
    if (this.result) return;
    let remaining = Math.min(0.25, dt) * this.timeScale;
    while (remaining > 1e-6) {
      const step = Math.min(MAX_STEP, remaining);
      withLanguage(this.seats[0].player.lang, () => this.state.update(step));
      for (const seat of this.seats) {
        this.speakAs(seat, () => {
          seat.director.update(this.state, step);
          this.updateTrial(seat);
        });
      }
      remaining -= step;
    }
    if (this.state.gameOver) this.finish({ winner: this.state.gameOver === 'player_won' ? 'player' : 'enemy', reason: 'hq' });
  }

  private watchConnections(dt: number) {
    for (const seat of this.seats) if (!seat.viewer) seat.awayFor += dt;
    const gone = this.seats.filter(s => s.awayFor >= RECONNECT_GRACE_SEC).sort((a, b) => b.awayFor - a.awayFor)[0];
    if (gone) this.finish({ winner: opposite(gone.team), reason: 'disconnect' });
  }

  private finish(result: MatchResult) {
    if (this.result) return;
    this.result = result;
    // the losing HQ may still stand after a surrender: the simulation stops all the same
    this.state.gameOver = result.winner === 'player' ? 'player_won' : 'enemy_won';
    this.idleFor = 0;
    if (this.mode === 'arena') {
      for (const seat of this.seats) {
        const key = `journal.${result.winner === seat.team ? 'won' : 'lost'}_${result.reason}` as MessageKey;
        this.speakAs(seat, () => seat.director.battleLog.finish(this.state, seat.team, t(key)));
      }
    }
    for (const s of this.seats) s.dirty = true;
    this.onEnd?.(this, result);
  }

  start() {
    this.started = true;
    this.state.isPaused = false;
    for (const s of this.seats) s.dirty = true;
  }

  /** Tells the players of an arena fight whom and where they fight; they must have entered the match already. */
  announce() {
    if (this.mode === 'arena') {
      for (const seat of this.seats) {
        this.speakAs(seat, () => this.notify(seat, t('arena.started', { name: this.opponentOf(seat)!.nickname, field: fieldName(this.field) }), 'info'));
      }
    }
  }

  // ───────────────────────────── What the players receive ─────────────────────────────

  sendTicks() {
    if (!this.started || this.state.isPaused || this.result) return;
    for (const seat of this.seats) seat.viewer?.send(tickView(this, seat));
  }

  /** Sends the fields that changed since the last time; `all` includes seats with nothing urgent. */
  sendViews(all: boolean) {
    for (const seat of this.seats) {
      if (!seat.viewer || (!all && !seat.dirty)) continue;
      seat.dirty = false;
      const view = this.speakAs(seat, () => matchView(this, seat));
      const patch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(view)) {
        const json = JSON.stringify(v);
        if (seat.sent.get(k) === json) continue;
        seat.sent.set(k, json);
        patch[k] = v;
      }
      if (Object.keys(patch).length) seat.viewer.send({ t: 'sync', patch: patch as Partial<MatchView> });
    }
  }

  private notify(seat: Seat, text: string, tone: 'warn' | 'info') {
    seat.viewer?.send({ t: 'notice', text, tone });
  }

  private pushChat(seat: Seat, m: ChatMessage) {
    // which model answered, how long it took and why it failed stays on the server
    const view: ChatView = { id: m.id, role: m.role, text: m.text };
    if (m.to) view.to = m.to;
    if (m.costCoins) view.coins = Math.round(m.costCoins * 100) / 100;
    seat.chat = [...seat.chat, view].slice(-CHAT_MAX);
    seat.dirty = true;
  }

  // ───────────────────────────── Orders ─────────────────────────────

  /** Commands work while the match runs; the start screen and a finished match take none. */
  private command(seat: Seat, fn: () => void) {
    if (!this.started || this.result) return;
    this.speakAs(seat, fn);
    seat.dirty = true;
  }

  pause(seat: Seat, paused: boolean) {
    // nobody can stop the clock for a live opponent
    if (this.mode !== 'arena') this.command(seat, () => (this.state.isPaused = paused));
  }

  setTimeScale(seat: Seat, scale: number) {
    if (this.mode === 'spectator' && (TIME_SCALES as readonly number[]).includes(scale)) this.command(seat, () => (this.timeScale = scale));
  }

  /**
   * Steering the army and the base by hand is for the campaign only: in the arena the prompt given
   * before the fight is all a player has, and in AI vs AI there is nobody to steer for.
   */
  private byHand(seat: Seat, fn: () => void) {
    if (this.mode === 'human') this.command(seat, fn);
  }

  order(seat: Seat, agent: AgentId, text: string, voiceSeconds = 0) {
    this.byHand(seat, () => {
      if (voiceSeconds > 0) seat.director.billing.recordAudio(this.audioRef('asr'), 'asr', voiceSeconds);
      this.pushChat(seat, { id: `cmd_${this.nextId++}`, role: 'commander', to: agent, text, timestamp: 0, source: 'local' });
      // "test it" for a pending design runs the bench: no agent is needed for that
      if (agent === 'engineer' && seat.proposal?.design && TRIAL_COMMAND.test(text)) {
        this.startTrial(seat);
        return;
      }
      // Voice the reply to this very order: other messages (autonomous reviews, bench verdicts) may
      // land in the chat while the agent is thinking
      const reply = agent === 'engineer' ? seat.director.sendEngineerOrder(this.state, text) : seat.director.sendTacticalOrder(this.state, text);
      reply.then(
        r => r && this.speak(seat, r.text),
        e => console.error('[match] order failed', e),
      );
    });
  }

  confirm(seat: Seat) {
    this.byHand(seat, () => {
      const reply = seat.director.confirmProposal(this.state);
      if (reply) this.speak(seat, reply.text);
    });
  }

  cancel(seat: Seat) {
    this.byHand(seat, () => seat.director.cancelProposal());
  }

  plan(seat: Seat, patch: PlanPatch) {
    this.byHand(seat, () => seat.director.setManualPlan(this.state, patch));
  }

  revert(seat: Seat) {
    this.byHand(seat, () => seat.director.revertTactical(this.state));
  }

  economy(seat: Seat, action: EconomyAction) {
    this.byHand(seat, () => this.notify(seat, this.state.applyProductionAction(seat.team, action), 'info'));
  }

  cancelOrder(seat: Seat, id: string) {
    this.byHand(seat, () => this.notify(seat, this.state.cancelPendingOrder(seat.team, id).text, 'info'));
  }

  cancelSite(seat: Seat, id: string) {
    this.byHand(seat, () => this.notify(seat, this.state.cancelConstruction(seat.team, id).text, 'info'));
  }

  toggleFactory(seat: Seat, id: string) {
    this.byHand(seat, () => {
      const f = this.state.buildings.find(b => b.id === id && b.team === seat.team && b.type === 'factory');
      if (!f) return;
      this.state.setFactoryPaused(seat.team, id, !f.paused);
      this.notify(seat, f.paused ? t('ctrl.factoryStopped') : t('ctrl.factoryResumed'), 'info');
    });
  }

  surrender(seat: Seat) {
    if (this.mode === 'arena' && this.started) this.finish({ winner: opposite(seat.team), reason: 'surrender' });
  }

  // ───────────────────────────── Design test bench ─────────────────────────────

  /**
   * Tests the pending design against the enemy model our scouts know. Free in coins; costs
   * TRIAL_BENCH_SEC of game time before the verdict.
   */
  trial(seat: Seat) {
    this.byHand(seat, () => this.startTrial(seat));
  }

  private startTrial(seat: Seat) {
    const p = seat.proposal;
    if (!p?.design) return;
    if (seat.trial?.proposalId === p.id && seat.trial.status === 'running') return;
    const { plan, design: serial } = this.state.teams[seat.team];
    const opponent = pickTrialOpponent(this.state, seat.team);
    const key = trialKey(p.design, opponent.design, plan, serial);
    const cached = this.trialCache.get(key);
    const report = cached ?? runDesignTrialAsync(p.design, opponent.design, opponent.source, { count: GAME_BALANCE.TRIAL_SQUAD_SIZE, plan: { ...plan }, serial });
    this.trialCache.set(key, report);
    // A repeated bench run for the same pair gives no new information, so it is instant
    const delay = cached ? 0 : GAME_BALANCE.TRIAL_BENCH_SEC;
    const trial: Trial = {
      proposalId: p.id,
      candidate: p.design,
      opponent: opponent.design,
      opponentSource: opponent.source,
      status: 'running',
      startedAt: this.state.gameTime,
      readyAt: this.state.gameTime + delay,
      report: null,
    };
    seat.trial = trial;
    report.then(
      r => {
        trial.report = r;
        this.updateTrial(seat);
      },
      e => {
        this.trialCache.delete(key);
        if (seat.trial === trial) seat.trial = null;
        console.error('[match] design trial failed', e);
      },
    );
  }

  private updateTrial(seat: Seat) {
    const tr = seat.trial;
    if (!tr?.report || tr.status !== 'running' || this.state.gameTime < tr.readyAt) return;
    tr.status = 'done';
    const text = trialVerdict(tr.report);
    this.pushChat(seat, { id: `trial_${this.nextId++}`, role: 'engineer', text, timestamp: 0, source: 'local' });
    this.speak(seat, text);
  }

  // ───────────────────────────── Voice ─────────────────────────────

  private audioRef(kind: string): string {
    return `${kind}:${this.id}:${this.nextId++}`;
  }

  /** The browser reads the answer aloud; the price follows from the length of the text. */
  private speak(seat: Seat, text: string) {
    if (!seat.player.settings.autoSpeakResponse || !seat.viewer?.speech) return;
    const seconds = Math.max(0.6, text.length / AI_TARIFFS.TTS_CHARS_PER_SEC);
    if (!seat.director.billing.canAffordAudio('tts', seconds)) return;
    seat.director.billing.recordAudio(this.audioRef('tts'), 'tts', seconds);
    seat.viewer.send({ t: 'speak', text });
    seat.dirty = true;
  }
}
