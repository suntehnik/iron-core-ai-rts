import { GAME_BALANCE, PAD_BUILDINGS } from '../../shared/config/balance';
import { t } from '../../shared/i18n';
import { ArenaCommanderView, BuildOption, CoinsView, CommanderView, DesignView, EffectTick, FactoryView, MatchView, ProductionView, ProposalView, ShotTick, TickMessage, TotalsView, TrialRowView, TrialView, UnitInfo, UnitTick } from '../../shared/protocol';
import { Building, PadBuildingType, Team } from '../../shared/types/game';
import { RobotDesign } from '../../shared/types/robot';
import { describeAction } from '../ai/parsing';
import { TrialSummary } from '../engine/DesignTrial';
import { GameState, opposite } from '../engine/GameState';
import { RobotBuilder } from '../engine/RobotBuilder';
import type { Match, Seat } from './Match';

/**
 * What one player may see, built from the full state. Everything that leaves the server about a match
 * goes through this file: enemy machines, shots and flashes hidden by the fog of war, the opponent's
 * economy, and how the agents work never get into it.
 */

const r2 = (v: number) => Math.round(v * 100) / 100;
/** Journal lines that travel with the match view. */
const JOURNAL_SHOWN = 60;
const step = (v: number, k: number) => Math.round(v / k) * k;

// ───────────────────────────── Slow part: fields sent when they change ─────────────────────────────

export function matchView(m: Match, seat: Seat): MatchView {
  const s = m.state;
  const me = seat.team;
  const foe = opposite(me);
  const spectator = m.mode === 'spectator';
  const taken = new Set(s.buildings.map(b => b.padId).filter(Boolean));
  const rally = s.rallyPoint(me);
  return {
    id: m.id,
    mode: m.mode,
    started: m.started,
    level: m.mode === 'arena' ? null : (s.level?.n ?? null),
    field: m.field,
    paused: s.isPaused,
    timeScale: m.timeScale,
    result: m.result && { won: m.result.winner === me, reason: m.result.reason },
    opponent: m.opponentOf(seat),
    home: seat.home,
    crystals: s.crystals,
    buildings: s.buildings.map(b => ({
      id: b.id,
      team: rel(seat, b.team),
      type: b.type,
      x: b.pos.x,
      y: b.pos.y,
      hp: Math.max(0, Math.round(b.hp)),
      maxHp: Math.round(b.maxHp),
      radius: b.radius,
      built: r2(b.built),
      working: working(b) && (spectator || b.team === me || s.vision.pointVisible(s, me, b.pos.x, b.pos.y)),
    })),
    patches: s.resourcePatches.map(p => ({ id: p.id, x: p.pos.x, y: p.pos.y, r: p.radius, crystal: p.resource === 'crystal', left: r2(step(p.metalRemaining / p.maxMetal, 0.05)) })),
    scrap: s.scrapPiles.map(p => ({ id: p.id, x: r2(p.pos.x), y: r2(p.pos.y), metal: Math.ceil(p.metal / 10) * 10 })),
    pads: s.pads.filter(p => p.team === me && !taken.has(p.id)).map(p => ({ id: p.id, x: p.pos.x, y: p.pos.y })),
    rally: s.teams[me].plan.stance === 'advance' ? { x: r2(rally.x), y: r2(rally.y) } : null,
    fog: spectator ? null : packBits(s.vision.fogGrid(s, me).cells),
    hq: { own: s.baseHpPct(me), enemy: s.baseHpPct(foe) },
    economy: economyView(s, me),
    production: productionView(s, me),
    tactics: tacticsView(m, seat),
    serial: designView(s, s.teams[me].design),
    proposal: proposalView(s, seat),
    trial: trialView(s, seat),
    busy: { engineer: seat.director.busy.engineer, tactician: seat.director.busy.tactician },
    chat: seat.chat,
    events: s.events
      .filter(e => e.team === me && e.type !== 'loss' && e.type !== 'batch_started')
      .slice(0, 12)
      .map(e => ({ id: e.id, type: e.type, text: e.text, time: Math.floor(e.time), significant: e.significant })),
    intercepts: seat.intercepts,
    enemyBrief: m.mode === 'human' ? { design: s.teams[foe].design.name, plan: s.teams[foe].plan.summaryRu } : null,
    commanders: spectator ? { player: commanderView(m, seat, 'player'), enemy: commanderView(m, seat, 'enemy') } : null,
    commander: m.mode === 'arena' ? arenaCommanderView(m, seat) : null,
    // the whole journal is read after the fight, from the database
    journal: m.mode === 'arena' ? seat.director.battleLog.entries.slice(-JOURNAL_SHOWN) : null,
    coins: coinsView(seat),
    totals: totalsView(s, me),
  };
}

const rel = (seat: Seat, team: Team): Team => (team === seat.team ? 'player' : 'enemy');
const working = (b: Building) => (!!b.job || !!b.harvesterBuild) && b.built >= 1 && !b.paused;

function packBits(cells: Uint8Array): string {
  const out = Buffer.alloc(Math.ceil(cells.length / 8));
  for (let i = 0; i < cells.length; i++) if (cells[i]) out[i >> 3] |= 1 << (i & 7);
  return out.toString('base64');
}

function economyView(s: GameState, team: Team) {
  const e = s.teams[team].economy;
  return {
    metal: Math.floor(e.metal),
    components: Math.floor(e.components),
    crystals: Math.floor(e.crystals),
    powerDemand: Math.round(e.powerDemand),
    powerCapacity: e.powerCapacity,
    powerOk: e.powerEfficiency >= 0.99,
    army: s.combatCount(team),
    armyMax: GAME_BALANCE.MAX_ACTIVE_COMBAT_BOTS,
  };
}

function factoryView(s: GameState, team: Team, f: Building): FactoryView {
  const job = f.job;
  const base = { id: f.id, status: s.factoryStatus(f), paused: f.paused, built: r2(f.built), active: false, line: '', progress: null, kind: 'idle' as const };
  if (f.built < 1) return { ...base, kind: 'site', progress: r2(f.built) };
  if (f.harvesterBuild) {
    return {
      ...base,
      kind: 'harvester',
      active: !f.paused,
      line: job ? t('prod.harvesterThenBatch', { n: job.batchNumber }) : t('prod.harvesterOnly'),
      progress: r2(f.harvesterBuild.progressSec / f.harvesterBuild.totalSec),
    };
  }
  if (job) {
    return {
      ...base,
      kind: 'unit',
      active: base.status === t('factory.assembling'),
      line: `${t('prod.batch', { n: job.batchNumber })} ${job.design.name} · ${job.batchSize - job.remaining + 1}/${job.batchSize}`,
      progress: r2(job.progressSec / job.unitTimeSec),
    };
  }
  return { ...base, line: f.paused ? t('prod.pausedHint') : t('prod.needs', { name: s.teams[team].design.name }) };
}

function productionView(s: GameState, team: Team): ProductionView {
  const e = s.teams[team].economy;
  const factories = s.buildings.filter(b => b.team === team && b.type === 'factory');
  const harvesters = s.units.filter(u => u.team === team && u.kind === 'harvester');
  const inProduction = s.harvestersInProduction(team);
  const free = harvesters.length + inProduction === 0;
  const pads = Object.keys(PAD_BUILDINGS) as PadBuildingType[];
  const bay = s.getHQ(team)?.harvesterBuild;
  const option = (o: Omit<BuildOption, 'ok' | 'reason' | 'sec' | 'free'> & Partial<BuildOption>, check: { ok: boolean; reason?: string }): BuildOption => ({
    sec: 0,
    free: false,
    ...o,
    ok: check.ok,
    reason: check.reason ?? '',
  });
  return {
    factories: factories.map(f => factoryView(s, team, f)),
    sites: s
      .constructionSites(team)
      .filter(b => b.type !== 'factory')
      .map(b => ({ id: b.id, type: b.type, status: s.siteStatus(b), built: r2(b.built) })),
    pending: s.pendingOrders[team].map(o => ({ id: o.id, name: s.orderName(o.what), count: o.count, why: o.why, left: s.orderTimeLeft(o) })),
    batchSize: e.batchSize,
    crystalReserve: e.crystalReserve,
    harvesters: {
      count: harvesters.length,
      max: GAME_BALANCE.MAX_HARVESTERS,
      mining: harvesters.filter(h => h.kind === 'harvester' && !h.buildSiteId && (h.state === 'harvesting' || h.carrying > 0)).length,
      building: harvesters.filter(h => h.kind === 'harvester' && h.buildSiteId).length,
      inProduction,
    },
    hqBayPct: bay ? Math.round((bay.progressSec / bay.totalSec) * 100) : null,
    options: [
      option(
        {
          kind: 'harvester',
          count: harvesters.length,
          max: GAME_BALANCE.MAX_HARVESTERS,
          metal: free ? 0 : GAME_BALANCE.HARVESTER_COST_METAL,
          components: 0,
          crystals: 0,
          sec: GAME_BALANCE.HARVESTER_BUILD_SEC * (factories.length ? 1 : GAME_BALANCE.HQ_EMERGENCY_HARVESTER_FACTOR),
          free,
        },
        s.canOrderHarvester(team),
      ),
      option(
        { kind: 'power_plant', count: s.buildingCount(team, 'power_plant'), max: GAME_BALANCE.MAX_POWER_PLANTS, metal: GAME_BALANCE.POWER_PLANT_COST_METAL, components: 0, crystals: 0 },
        s.canBuild(team, 'power_plant'),
      ),
      option(
        { kind: 'factory', count: factories.length, max: GAME_BALANCE.MAX_FACTORIES, metal: GAME_BALANCE.FACTORY_COST_METAL, components: GAME_BALANCE.FACTORY_COST_COMPONENTS, crystals: 0 },
        s.canBuild(team, 'factory'),
      ),
      ...pads
        .filter(type => s.isUnlocked(type))
        .map(type => {
          const spec = PAD_BUILDINGS[type];
          return option(
            { kind: type, count: s.buildingCount(team, type), max: spec.maxCount, metal: spec.metal, components: spec.components, crystals: s.crystals ? (spec.crystals ?? 0) : 0 },
            s.canBuildOnPad(team, type),
          );
        }),
    ],
    locked: pads.filter(type => !s.isUnlocked(type)).map(type => ({ type, level: PAD_BUILDINGS[type].unlockLevel })),
  };
}

function tacticsView(m: Match, seat: Seat): MatchView['tactics'] {
  const s = m.state;
  const plan = s.teams[seat.team].plan;
  const army = s.armySummary(seat.team);
  const last = seat.director.lastCall.tactician?.at ?? -Infinity;
  const reviews = seat.player.settings.autonomousTactics && seat.director.cloudEnabled();
  return {
    plan: {
      stance: plan.stance,
      engagementRange: plan.engagementRange,
      targetPriority: plan.targetPriority,
      retreatHpThreshold: plan.retreatHpThreshold,
      guardHarvesters: plan.guardHarvesters,
      source: plan.source === 'fallback' ? 'player' : plan.source,
      summary: plan.summaryRu,
    },
    army: army.combatUnits,
    avgHpPct: army.avgHpPct,
    waveSize: s.waveSize(),
    reviewIn: reviews ? Math.ceil(Math.max(0, GAME_BALANCE.AI_EVENT_REPLAN_COOLDOWN_SEC - (s.gameTime - last))) : null,
    canRevert: !!seat.director.lastTactical,
  };
}

export function designView(s: GameState, design: RobotDesign): DesignView {
  const st = RobotBuilder.calculateStats(design);
  return {
    design: { name: design.name, chassisId: design.chassisId, modules: design.modules },
    metal: st.metalCost,
    components: st.componentCost,
    crystals: s.crystals ? st.crystalCost : 0,
    buildSec: st.buildTimeSec,
    mass: st.mass,
    maxMass: st.maxMass,
    powerDraw: st.powerDraw,
    powerOutput: st.powerOutput,
    slots: st.maxSlots,
    bars: RobotBuilder.bars(st),
  };
}

function proposalView(s: GameState, seat: Seat): ProposalView | null {
  const p = seat.proposal;
  if (!p) return null;
  return {
    id: p.id,
    design: p.design && designView(s, p.design),
    diff: p.stats ? RobotBuilder.diff(p.prevStats, p.stats) : [],
    actions: p.actions.map(describeAction),
    warnings: p.warnings,
  };
}

const trialRow = (r: TrialSummary): TrialRowView => ({ count: r.count, winRate: r.winRate, avgDuration: r.avgDuration, avgHpLeft: r.avgHpLeft });

function trialView(s: GameState, seat: Seat): TrialView | null {
  const tr = seat.trial;
  if (!tr) return null;
  const r = tr.report;
  const done = tr.status === 'done' && !!r;
  return {
    proposalId: tr.proposalId,
    status: done ? 'done' : 'running',
    // a verdict is not hinted at before the bench time has passed
    progress: done ? 1 : r2(Math.min(0.99, (s.gameTime - tr.startedAt) / Math.max(0.01, tr.readyAt - tr.startedAt))),
    candidateName: tr.candidate.name,
    opponentName: tr.opponent.name,
    opponentSource: tr.opponentSource,
    opponentCount: GAME_BALANCE.TRIAL_SQUAD_SIZE,
    result: done
      ? {
          fights: r.candidate.runs.length,
          candidate: trialRow(r.candidate),
          serial: r.serial && trialRow(r.serial),
          equalBudget: r.equalBudget && trialRow(r.equalBudget),
          candidateCost: r.candidateCost,
          opponentCost: r.opponentCost,
        }
      : null,
  };
}

export function totalsView(s: GameState, team: Team): TotalsView {
  const x = s.teams[team].economy.totals;
  return { metal: Math.round(x.metalMined + x.scrapReclaimed), built: x.unitsBuilt, lost: x.unitsLost, kills: x.kills, harvestersLost: x.harvestersLost };
}

function commanderView(m: Match, seat: Seat, team: Team): CommanderView {
  const s = m.state;
  const key = team === 'enemy' ? 'enemy' : 'ally';
  const { name, chassisId, modules } = s.teams[team].design;
  return {
    thinking: seat.director.busy[key],
    decided: !!seat.director.lastCall[key],
    taunt: seat.intercepts.find(i => i.team === team)?.text ?? '',
    design: { name, chassisId, modules },
    plan: s.teams[team].plan.summaryRu,
    army: s.combatCount(team),
    harvesters: s.harvesterCount(team),
    metal: Math.floor(s.teams[team].economy.metal),
    hqPct: s.baseHpPct(team),
    totals: totalsView(s, team),
  };
}

function arenaCommanderView(m: Match, seat: Seat): ArenaCommanderView {
  const { director, team } = seat;
  const last = director.battleLog.lastDecision;
  return {
    thinking: director.busy[team === 'enemy' ? 'enemy' : 'ally'],
    reviewIn: Math.ceil(director.reviewIn(m.state)),
    report: last?.text ?? '',
    check: last?.check ?? '',
    strategy: director.battleLog.strategy,
    prompt: director.commanderInstructions[team],
  };
}

function coinsView(seat: Seat): CoinsView {
  const b = seat.director.billing.snapshot();
  const service = (k: keyof typeof b.services) => ({ count: b.services[k].calls, coins: r2(b.services[k].coins) });
  return {
    balance: r2(b.wallet),
    matchLimit: b.matchLimit,
    spent: r2(b.spentThisMatch),
    remaining: r2(b.remaining),
    status: b.status,
    services: { production: service('production'), tactical: service('tactical'), asr: service('asr'), tts: service('tts') },
  };
}

// ───────────────────────────── Fast part: machines, shots and flashes in sight ─────────────────────────────

export function tickView(m: Match, seat: Seat): TickMessage {
  const s = m.state;
  const me = seat.team;
  const all = m.mode === 'spectator';
  const sees = (team: Team, id: string) => all || team === me || s.vision.sees(me, id);
  const inSight = (team: Team | 'neutral', x: number, y: number) => all || team === me || s.vision.pointVisible(s, me, x, y);
  const shown = s.units.filter(u => u.state !== 'dead' && sees(u.team, u.id));
  // a machine must not betray a target its viewer does not see
  const known = new Set([...shown.map(u => u.id), ...s.buildings.map(b => b.id)]);
  const intro: UnitInfo[] = [];
  const units: UnitTick[] = shown.map(u => {
    if (!seat.introduced.has(u.id)) {
      seat.introduced.add(u.id);
      intro.push({
        id: u.id,
        team: rel(seat, u.team),
        kind: u.kind,
        maxHp: u.maxHp,
        radius: u.radius,
        ...(u.kind === 'combat' ? { chassisId: u.design.chassisId, modules: u.design.modules } : {}),
      });
    }
    const target = u.kind === 'combat' && u.targetId && known.has(u.targetId) ? u.targetId : '';
    const since = u.kind === 'combat' ? s.gameTime - u.lastShotAt : Infinity;
    return [u.id, r2(u.pos.x), r2(u.pos.y), r2(u.facing), r2(u.vel), Math.max(0, Math.round(u.hp)), u.state, target, since < 1 ? r2(since) : -1, u.kind === 'harvester' && u.carrying > 5 ? 1 : 0];
  });
  const shots: ShotTick[] = s.projectiles
    .filter(p => inSight(p.team, p.pos.x, p.pos.y))
    .map(p => [p.id, rel(seat, p.team), p.kind, r2(p.from.x), r2(p.from.y), r2(p.to.x), r2(p.to.y), r2(p.pos.x), r2(p.pos.y), r2(p.progress)]);
  const fx: EffectTick[] = [];
  let last = seat.lastEffect;
  for (const e of s.effects) {
    if (e.id <= seat.lastEffect) continue;
    last = Math.max(last, e.id);
    if (inSight(e.team, e.pos.x, e.pos.y)) fx.push([e.id, e.type, r2(e.pos.x), r2(e.pos.y), e.team === 'neutral' ? 'neutral' : rel(seat, e.team), r2(e.size)]);
  }
  seat.lastEffect = last;
  return { t: 'tick', time: r2(s.gameTime), ...(intro.length ? { intro } : {}), units, shots, fx };
}
