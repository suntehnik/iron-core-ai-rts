import { CoinPackId } from './config/coins';
import { Lang } from './i18n/core';
import { AgentId, ChatRole } from './types/agent';
import { BuildingType, EngagementRange, GameEventType, PadBuildingType, PadWhere, Projectile, Stance, TacticalPlan, TargetPriority, Team, UnitState, VisualEffect } from './types/game';
import { ChassisType, DesignBars, RobotDesign } from './types/robot';

/**
 * Messages between the browser and the game server (JSON over one WebSocket). The server runs every
 * match; the client sends what the player asked for and draws what the server says the player sees.
 *
 * In every message the viewer's own side is 'player' (teal) and the other one is 'enemy' (orange),
 * whichever side of the map they really play. Nothing here says how the agents reach their answers.
 */
export const PROTOCOL_VERSION = 2;
export const WS_PATH = '/ws';
/** Longest order to an agent, characters. */
export const ORDER_MAX = 500;
/** Longest instructions for the teal commander in AI vs AI. */
export const COMMANDER_INSTRUCTIONS_MAX = 500;
/** Longest arena prompt: there it is all a player has to win with. */
export const ARENA_PROMPT_MAX = 1500;
export const NICKNAME_MAX = 16;
export const ROOM_CODE_LENGTH = 5;
export const TIME_SCALES = [1, 2, 4] as const;

/** 'human' — campaign against the AI general; 'spectator' — AI vs AI; 'arena' — against another player. */
export type GameMode = 'human' | 'spectator' | 'arena';

export interface PlayerSettings {
  /** the tactician reviews the plan on battle events by itself (costs coins) */
  autonomousTactics: boolean;
  autoSpeakResponse: boolean;
  matchCoinLimit: number;
}

export interface PlayerProfile {
  nickname: string;
  coins: number;
  /** coins that can still be added today */
  purchaseLeft: number;
  campaign: { unlocked: number; best: Record<number, number> };
  arena: { wins: number; losses: number };
  settings: PlayerSettings;
}

// ───────────────────────────── Match view ─────────────────────────────

export interface ChatView {
  id: string;
  role: ChatRole;
  to?: AgentId;
  text: string;
  /** coins this answer cost */
  coins?: number;
}

export interface DesignView {
  design: Pick<RobotDesign, 'name' | 'chassisId' | 'modules'>;
  metal: number;
  components: number;
  /** 0 where crystals are not used */
  crystals: number;
  buildSec: number;
  mass: number;
  maxMass: number;
  powerDraw: number;
  powerOutput: number;
  slots: number;
  bars: DesignBars;
}

export interface ProposalView {
  id: string;
  design: DesignView | null;
  /** changes against the serial model, one line each */
  diff: string[];
  actions: string[];
  warnings: string[];
}

export interface TrialRowView {
  count: number;
  winRate: number;
  avgDuration: number;
  avgHpLeft: number;
}

export interface TrialView {
  proposalId: string;
  status: 'running' | 'done';
  /** 0..1 */
  progress: number;
  candidateName: string;
  opponentName: string;
  opponentSource: 'observed' | 'baseline';
  opponentCount: number;
  /** present once the bench has finished */
  result: {
    fights: number;
    candidate: TrialRowView;
    serial: TrialRowView | null;
    equalBudget: TrialRowView | null;
    candidateCost: number;
    opponentCost: number;
  } | null;
}

export interface FactoryView {
  id: string;
  status: string;
  /** assembling something right now */
  active: boolean;
  paused: boolean;
  built: number;
  /** what is on the line, in words */
  line: string;
  /** 0..1, null while the line is empty */
  progress: number | null;
  kind: 'site' | 'harvester' | 'unit' | 'idle';
}

export type BuildKind = 'harvester' | 'power_plant' | 'factory' | PadBuildingType;

export interface BuildOption {
  kind: BuildKind;
  count: number;
  max: number;
  metal: number;
  components: number;
  crystals: number;
  /** assembly time of a harvester; 0 for buildings */
  sec: number;
  free: boolean;
  ok: boolean;
  /** why it cannot be ordered now */
  reason: string;
}

export interface ProductionView {
  factories: FactoryView[];
  sites: { id: string; type: BuildingType; status: string; built: number }[];
  pending: { id: string; name: string; count: number; why: string; left: number }[];
  batchSize: number;
  crystalReserve: number;
  harvesters: { count: number; max: number; mining: number; building: number; inProduction: number };
  /** progress of the emergency harvester at the HQ, percent */
  hqBayPct: number | null;
  options: BuildOption[];
  locked: { type: PadBuildingType; level: number }[];
}

export interface EconomyView {
  metal: number;
  components: number;
  crystals: number;
  powerDemand: number;
  powerCapacity: number;
  powerOk: boolean;
  army: number;
  armyMax: number;
}

export interface TacticsView {
  plan: Pick<TacticalPlan, 'stance' | 'engagementRange' | 'targetPriority' | 'retreatHpThreshold' | 'guardHarvesters' | 'source'> & { summary: string };
  army: number;
  avgHpPct: number;
  waveSize: number;
  /** seconds until the tactician may review the plan by itself; null — reviews are off */
  reviewIn: number | null;
  canRevert: boolean;
}

export interface TotalsView {
  metal: number;
  built: number;
  lost: number;
  kills: number;
  harvestersLost: number;
}

/** A side of the AI-vs-AI match, both open to the spectator. */
export interface CommanderView {
  thinking: boolean;
  /** has made its first decision */
  decided: boolean;
  taunt: string;
  design: Pick<RobotDesign, 'name' | 'chassisId' | 'modules'>;
  plan: string;
  army: number;
  harvesters: number;
  metal: number;
  hqPct: number;
  totals: TotalsView;
}

export interface CoinsView {
  balance: number;
  matchLimit: number;
  spent: number;
  remaining: number;
  status: 'ok' | 'low' | 'exhausted';
  services: Record<'production' | 'tactical' | 'asr' | 'tts', { count: number; coins: number }>;
}

export interface EventView {
  id: number;
  type: GameEventType;
  text: string;
  time: number;
  significant: boolean;
}

export interface BuildingView {
  id: string;
  team: Team;
  type: BuildingType;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  radius: number;
  built: number;
  /** its conveyor runs (known for the enemy only while in sight) */
  working: boolean;
}

/** One line of a battle journal: something that happened in sight of the side, or its commander's decision. */
export interface JournalEntry {
  /** game time, seconds */
  time: number;
  kind: 'event' | 'decision';
  /** what happened, or the commander's report */
  text: string;
  significant?: boolean;
  /** decisions only: a scheduled review, or a quick answer to battle events */
  cause?: 'start' | 'review' | 'battle';
  /** which of the player's rules apply now */
  check?: string;
  /** the plan for the minutes to come */
  strategy?: string;
  /** what was ordered, in words */
  orders?: string[];
  forces?: JournalForces;
}

export interface JournalForces {
  army: number;
  harvesters: number;
  metal: number;
  built: number;
  lost: number;
  kills: number;
  hq: number;
  enemyHq: number;
}

export interface JournalSummary {
  id: string;
  /** end of the fight, ms since the epoch */
  at: number;
  opponent: string;
  won: boolean;
  reason: 'hq' | 'surrender' | 'disconnect';
  /** seconds */
  duration: number;
  /** the field played; null — a random map */
  field: number | null;
}

/** A saved arena fight as its player's side saw it. */
export interface Journal extends JournalSummary {
  prompt: string;
  totals: TotalsView;
  entries: JournalEntry[];
}

/** The commander who runs the player's side in the arena. */
export interface ArenaCommanderView {
  thinking: boolean;
  /** seconds until the next scheduled review */
  reviewIn: number;
  report: string;
  check: string;
  strategy: string;
  /** what the player told them before the fight */
  prompt: string;
}

export interface OpponentView {
  nickname: string;
  wins: number;
  losses: number;
  connected: boolean;
  /** seconds a disconnected opponent has left to come back */
  returnIn: number | null;
}

/** Everything about the match except what moves every tick. The server sends changed fields only. */
export interface MatchView {
  id: string;
  mode: GameMode;
  /** false while the start screen shows the map of the next match behind it */
  started: boolean;
  /** campaign level; null in the arena */
  level: number | null;
  /** arena: the campaign level whose terrain is played; null — a random map, or another mode */
  field: number | null;
  paused: boolean;
  timeScale: number;
  result: null | { won: boolean; reason: 'hq' | 'surrender' | 'disconnect' };
  opponent: OpponentView | null;
  home: { x: number; y: number };
  crystals: boolean;
  buildings: BuildingView[];
  patches: { id: string; x: number; y: number; r: number; crystal: boolean; left: number }[];
  scrap: { id: string; x: number; y: number; metal: number }[];
  /** the viewer's free building pads */
  pads: { id: string; x: number; y: number }[];
  /** gathering point of the advancing army */
  rally: { x: number; y: number } | null;
  /** base64 bit set of the cells in sight (shared/fog.ts); null — no fog */
  fog: string | null;
  hq: { own: number; enemy: number };
  economy: EconomyView;
  production: ProductionView;
  tactics: TacticsView;
  serial: DesignView;
  proposal: ProposalView | null;
  trial: TrialView | null;
  busy: Record<AgentId, boolean>;
  chat: ChatView[];
  events: EventView[];
  /** intercepted messages of the enemy commander, newest first */
  intercepts: { id: number; team: Team; text: string }[];
  /** what the HQ knows of the AI general's current model and plan */
  enemyBrief: { design: string; plan: string } | null;
  commanders: Record<Team, CommanderView> | null;
  /** arena: the viewer's own commander and the journal of the fight so far, oldest first; null in other modes */
  commander: ArenaCommanderView | null;
  journal: JournalEntry[] | null;
  coins: CoinsView;
  totals: TotalsView;
}

// ───────────────────────────── Ticks ─────────────────────────────

/** What a machine is; sent once per match, before the first tick it appears in. */
export interface UnitInfo {
  id: string;
  team: Team;
  kind: 'combat' | 'harvester';
  maxHp: number;
  radius: number;
  chassisId?: ChassisType;
  modules?: string[];
}

/** id, x, y, facing, speed, hp, state, target id ('' — none), seconds since its last shot (-1 — long ago), loaded cargo (0/1) */
export type UnitTick = [string, number, number, number, number, number, UnitState, string, number, 0 | 1];
/** id, team, kind, from x, from y, to x, to y, x, y, progress */
export type ShotTick = [string, Team, Projectile['kind'], number, number, number, number, number, number, number];
/** id, type, x, y, team, size */
export type EffectTick = [number, VisualEffect['type'], number, number, Team | 'neutral', number];

export interface TickMessage {
  t: 'tick';
  /** game time, seconds */
  time: number;
  intro?: UnitInfo[];
  units: UnitTick[];
  shots: ShotTick[];
  fx: EffectTick[];
}

// ───────────────────────────── Lobby ─────────────────────────────

export type LobbyView =
  | { state: 'idle' }
  | { state: 'queue'; players: number }
  /** a private room waiting for a friend to enter the code */
  | { state: 'room'; code: string };

// ───────────────────────────── Messages ─────────────────────────────

export type ErrorCode = 'version' | 'busy' | 'too_many' | 'no_room' | 'own_room' | 'bad_nickname' | 'purchase_cap' | 'replaced' | 'bad_request';

export type ServerMessage =
  /** `token` is present when the server created the account: the client keeps it to come back */
  | { t: 'welcome'; token?: string; profile: PlayerProfile; online: number }
  | { t: 'profile'; profile: PlayerProfile }
  | { t: 'match'; view: MatchView; terrain: { cols: number; rows: number; cells: string } }
  | { t: 'sync'; patch: Partial<MatchView> }
  | TickMessage
  | { t: 'lobby'; lobby: LobbyView }
  | { t: 'notice'; text: string; tone: 'warn' | 'info' }
  /** read this answer aloud */
  | { t: 'speak'; text: string }
  | { t: 'purchased'; coins: number }
  /** saved fights, newest first; `more` — there are older ones */
  | { t: 'journals'; list: JournalSummary[]; more: boolean }
  | { t: 'journal'; journal: Journal }
  | { t: 'error'; code: ErrorCode };

export type EconomyAction =
  | { type: 'build_harvester'; count: number }
  | { type: 'build_power_plant' }
  | { type: 'build_factory' }
  | { type: 'build'; building: PadBuildingType; where?: PadWhere }
  | { type: 'set_batch_size'; size: number }
  | { type: 'set_crystal_reserve'; amount: number }
  | { type: 'set_production'; paused: boolean };

export interface PlanPatch {
  stance?: Stance;
  engagementRange?: EngagementRange;
  targetPriority?: TargetPriority;
  retreatHpThreshold?: number;
  guardHarvesters?: boolean;
}

export type ClientMessage =
  /** always first; no token — a new account. `campaign` moves progress kept by the browser-only version. */
  | { t: 'hello'; version: number; token?: string; lang: Lang; speech?: boolean; campaign?: { unlocked: number; best: Record<number, number> } }
  | { t: 'lang'; lang: Lang }
  | { t: 'level'; level: number }
  | { t: 'start'; mode: 'human' | 'spectator'; level: number; instructions?: string }
  | { t: 'restart' }
  | { t: 'leave' }
  | { t: 'pause'; paused: boolean }
  | { t: 'timeScale'; scale: number }
  | { t: 'order'; agent: AgentId; text: string; input: 'text' | 'voice' | 'quick'; seconds?: number }
  | { t: 'confirm' }
  | { t: 'cancel' }
  | { t: 'trial' }
  | { t: 'plan'; patch: PlanPatch }
  | { t: 'revert' }
  | { t: 'economy'; action: EconomyAction }
  | { t: 'cancelOrder'; id: string }
  | { t: 'cancelSite'; id: string }
  | { t: 'toggleFactory'; id: string }
  | { t: 'settings'; settings: Partial<PlayerSettings> }
  | { t: 'nickname'; nickname: string }
  /** `purchaseId` makes a repeated request (a lost answer) count once */
  | { t: 'buy'; pack: CoinPackId; purchaseId: string }
  /** `instructions` are the prompt for the player's own commander; the opponent never sees it */
  /** `field`: the wanted arena field (a campaign level's number); none — any. In a room its creator decides */
  | { t: 'queue'; instructions?: string; field?: number }
  | { t: 'room'; instructions?: string; field?: number }
  | { t: 'join'; code: string; instructions?: string }
  | { t: 'leaveLobby' }
  /** the player's own saved fights, older than `before` (ms) */
  | { t: 'journals'; before?: number }
  | { t: 'journal'; id: string }
  | { t: 'surrender' };
