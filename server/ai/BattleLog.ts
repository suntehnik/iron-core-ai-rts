import { MessageKey, t } from '../../shared/i18n';
import { JournalEntry, JournalForces } from '../../shared/protocol';
import { BuildingType, GameEventType, Team } from '../../shared/types/game';
import { GameState, isPadType, opposite } from '../engine/GameState';

/** What the arena commander remembers between two calls: every call to the model starts from nothing. */
export interface CommanderMemory {
  /** recent events in sight of this side, oldest first; a repeated one is counted */
  history: { time: number; text: string; count: number }[];
  /** forces at the last scheduled reviews, oldest first */
  trend: { time: number; forces: JournalForces }[];
  /** the last decisions, oldest first */
  decisions: { time: number; report: string; orders: string[] }[];
  /** the commander's own note on the plan ahead */
  strategy: string;
  /** combat machines that left the factories, by chassis */
  built: { total: number; byChassis: [string, number][] };
  /** harvesters at the start: "more harvesters" is measured from here */
  startHarvesters: number;
}

/** Never shown to the player as journal lines. */
const HIDDEN = new Set<GameEventType>(['batch_started', 'design_changed', 'intercept', 'ai', 'loss', 'kill']);
/**
 * Kept out of the model's history. A new enemy model carries a name the opponent's commander made up:
 * it could be an instruction in disguise, and the report lists the models without their names anyway.
 */
const NOT_FOR_MODEL = new Set<GameEventType>(['enemy_new_design', 'batch_complete']);

const HISTORY_SEC = 240;
const HISTORY_MAX = 14;
/** A fight is over after this long without a kill or a loss; a long one is reported in parts. */
const SKIRMISH_GAP_SEC = 6;
const SKIRMISH_MAX_SEC = 20;
/** An enemy seen again after this long is news. */
const CONTACT_GAP_SEC = 20;
/** Far more than a fight of any sane length has. */
const ENTRIES_MAX = 1000;

/**
 * The journal of one side of an arena fight: what happened within its fog of war and what its
 * commander decided. The commander gets a short part of it with every call; the whole is saved.
 */
export class BattleLog {
  readonly entries: JournalEntry[] = [];
  strategy = '';
  private history: { time: number; text: string }[] = [];
  private lastEventId = 0;
  private started = false;
  private startHarvesters = 0;
  private knownUnits = new Set<string>();
  private built = new Map<string, number>();
  private enemyBuildings = new Map<string, BuildingType>();
  private counted = { kills: 0, lost: 0 };
  private skirmish: { from: number; last: number; kills: number; lost: number } | null = null;
  private lastContact = -Infinity;

  get lastDecision(): JournalEntry | undefined {
    for (let i = this.entries.length - 1; i >= 0; i--) if (this.entries[i].kind === 'decision') return this.entries[i];
    return undefined;
  }

  /** Takes in what happened since the last look; called about once a second. True if there is something new. */
  observe(state: GameState, team: Team): boolean {
    const before = this.entries.length;
    this.countBuilt(state, team);
    if (!this.started) this.startHarvesters = state.harvesterCount(team);
    for (const e of [...state.events].reverse()) {
      if (e.id <= this.lastEventId) continue;
      this.lastEventId = e.id;
      if (e.team !== team || HIDDEN.has(e.type)) continue;
      this.event(e.time, e.text, e.significant, !NOT_FOR_MODEL.has(e.type));
    }
    this.watchContact(state, team);
    this.watchBuildings(state, team);
    this.watchSkirmish(state, team, false);
    this.started = true;
    return this.entries.length > before;
  }

  /** A line of the journal that is not a game event. */
  event(time: number, text: string, significant = false, forModel = true) {
    this.push({ time: Math.floor(time), kind: 'event', text, ...(significant ? { significant } : {}) });
    if (forModel) this.history.push({ time, text });
  }

  decision(state: GameState, team: Team, d: Pick<JournalEntry, 'cause' | 'text' | 'check' | 'strategy' | 'orders'>) {
    if (d.strategy) this.strategy = d.strategy;
    this.push({ time: Math.floor(state.gameTime), kind: 'decision', ...d, forces: forcesOf(state, team) });
  }

  finish(state: GameState, team: Team, text: string) {
    this.observe(state, team);
    this.watchSkirmish(state, team, true);
    this.event(state.gameTime, text, true);
  }

  memory(state: GameState): CommanderMemory {
    const history: CommanderMemory['history'] = [];
    for (const h of this.history.filter(x => state.gameTime - x.time <= HISTORY_SEC)) {
      const same = history.find(x => x.text === h.text);
      if (same) history.splice(history.indexOf(same), 1);
      history.push({ ...h, count: (same?.count ?? 0) + 1 });
    }
    const decisions = this.entries.filter(e => e.kind === 'decision');
    return {
      history: history.slice(-HISTORY_MAX),
      trend: decisions.filter(d => d.cause !== 'battle').slice(-5).map(d => ({ time: d.time, forces: d.forces! })),
      decisions: decisions.slice(-4).map(d => ({ time: d.time, report: d.text, orders: d.orders ?? [] })),
      strategy: this.strategy,
      built: { total: [...this.built.values()].reduce((a, b) => a + b, 0), byChassis: [...this.built] },
      startHarvesters: this.startHarvesters,
    };
  }

  private push(e: JournalEntry) {
    if (this.entries.length < ENTRIES_MAX) this.entries.push(e);
  }

  private countBuilt(state: GameState, team: Team) {
    for (const u of state.units) {
      if (u.team !== team || u.kind !== 'combat' || this.knownUnits.has(u.id)) continue;
      this.knownUnits.add(u.id);
      // machines that stood on the field from the start were not built by the commander
      if (this.started) this.built.set(u.design.chassisId, (this.built.get(u.design.chassisId) ?? 0) + 1);
    }
  }

  private watchContact(state: GameState, team: Team) {
    const { visible } = state.enemyIntel(team);
    if (!visible) return;
    if (state.gameTime - this.lastContact > CONTACT_GAP_SEC) this.event(state.gameTime, t('journal.contact', { count: visible }));
    this.lastContact = state.gameTime;
  }

  /** Buildings are on everyone's map, so a lost one is no secret. */
  private watchBuildings(state: GameState, team: Team) {
    const now = new Map(state.buildings.filter(b => b.team === opposite(team)).map(b => [b.id, b.type]));
    for (const [id, type] of this.enemyBuildings) {
      if (!now.has(id)) this.event(state.gameTime, t('journal.enemyBuildingLost', { name: t((isPadType(type) ? `building.${type}` : `journal.${type}`) as MessageKey) }), true);
    }
    this.enemyBuildings = now;
  }

  private watchSkirmish(state: GameState, team: Team, close: boolean) {
    const { kills, unitsLost, harvestersLost } = state.teams[team].economy.totals;
    const lost = unitsLost + harvestersLost;
    const dk = kills - this.counted.kills;
    const dl = lost - this.counted.lost;
    this.counted = { kills, lost };
    const now = state.gameTime;
    if (dk > 0 || dl > 0) {
      const s = (this.skirmish ??= { from: now, last: now, kills: 0, lost: 0 });
      s.last = now;
      s.kills += dk;
      s.lost += dl;
    }
    const s = this.skirmish;
    if (!s || !(close || now - s.last >= SKIRMISH_GAP_SEC || now - s.from >= SKIRMISH_MAX_SEC)) return;
    this.skirmish = null;
    this.event(s.last, t('journal.skirmish', { kills: s.kills, lost: s.lost }));
  }
}

export function forcesOf(state: GameState, team: Team): JournalForces {
  const { economy } = state.teams[team];
  return {
    army: state.combatCount(team),
    harvesters: state.harvesterCount(team),
    metal: Math.floor(economy.metal),
    built: economy.totals.unitsBuilt,
    lost: economy.totals.unitsLost,
    kills: economy.totals.kills,
    hq: state.baseHpPct(team),
    enemyHq: state.baseHpPct(opposite(team)),
  };
}

/** How far the most advanced machine of a side is from its own HQ to the enemy's, percent; null without an army. */
export function advancePct(state: GameState, team: Team): number | null {
  const own = state.getHQ(team);
  const foe = state.getHQ(opposite(team));
  const { frontX } = state.armySummary(team);
  if (!own || !foe || frontX === null || own.pos.x === foe.pos.x) return null;
  return Math.max(0, Math.min(100, Math.round(((frontX - own.pos.x) / (foe.pos.x - own.pos.x)) * 100)));
}
