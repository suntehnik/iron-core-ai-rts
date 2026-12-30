import { DOCTRINE_TEXT } from './doctrines';
import { ProductionProposal } from './types';
import { CHASSIS_CATALOG, MODULES_CATALOG } from '../../shared/config/catalog';
import { GAME_BALANCE, PAD_BUILDINGS } from '../../shared/config/balance';
import { commanderName } from '../../shared/config/commanders';
import { COMMANDERS } from './commanders';
import { GameState, opposite } from '../engine/GameState';
import { RobotBuilder } from '../engine/RobotBuilder';
import { PadBuildingType, Team } from '../../shared/types/game';
import { RobotDesign } from '../../shared/types/robot';
import { CommanderMemory, advancePct } from './BattleLog';
import { JournalForces } from '../../shared/protocol';
import { PromptSet, cleanInstructions, clock, componentFloor, fieldLine, namelessIntel, planLine, queuedLabel } from './prompts';

/**
 * English agent prompts for the English and Italian game. Roles, rules and reply formats mirror
 * prompts.ts; the fields a player reads are written in the reply language.
 */

export interface EnglishPromptOptions {
  /** language of the fields a player reads: reply, compromise, taunt, plan summary, design name */
  replyLanguage: 'English' | 'Italian';
}

let catalogCache: string | null = null;

/** Compact catalog: every number the model needs to respect physical limits. */
function compactCatalog(): string {
  if (catalogCache) return catalogCache;
  const chassis = Object.values(CHASSIS_CATALOG)
    .map(
      c =>
        `${c.id}: ${c.maxSlots} slots, base mass ${c.baseMass}/max ${c.maxMass} kg, source ${c.basePowerOutput} kW, ${c.baseSpeed} m/s, holds recoil ≤${c.recoilResistance}, ${c.metalCost}m/${c.componentCost}c${c.crystalCost ? `/${c.crystalCost}cr` : ''}`,
    )
    .join('\n');
  const modules = Object.values(MODULES_CATALOG)
    .map(m => {
      const parts: string[] = [`${m.mass}kg`];
      if (m.powerDraw > 0) parts.push(`−${m.powerDraw}kW`);
      if (m.powerOutput) parts.push(`+${m.powerOutput}kW`);
      if (m.heatGen) parts.push(`heat ${m.heatGen}`);
      if (m.heatDissipation > 0) parts.push(`cooling ${m.heatDissipation}`);
      parts.push(`${m.metalCost}m/${m.componentCost}c${m.crystalCost ? `/${m.crystalCost}cr` : ''}`);
      const fx: string[] = [];
      if (m.tier === 2) fx.push('advanced part');
      if (m.hpBonus) fx.push(`+${m.hpBonus}HP`);
      if (m.armorRating) fx.push(`armour ${Math.round(m.armorRating * 100)}%`);
      if (m.weaponDamage && m.weaponFireRate) {
        fx.push(`${Math.round(m.weaponDamage * m.weaponFireRate)} DPS, ${m.weaponRange}m, ${m.weaponType}, recoil ${m.weaponRecoil}`);
      }
      if (m.requiresDeploy) fx.push('fires only after deploying');
      if (m.splashRadius) fx.push(`splash ${m.splashRadius}m`);
      if (m.armorPierce) fx.push(`ignores ${Math.round(m.armorPierce * 100)}% armour`);
      if (m.speedMultiplier) fx.push(`speed ×${m.speedMultiplier}`);
      if (m.rangeMultiplier) fx.push(`range ×${m.rangeMultiplier}`);
      return `${m.id} [${m.category}]: ${parts.join(', ')} — ${fx.join(', ')}`;
    })
    .join('\n');
  catalogCache = `CHASSIS:\n${chassis}\nMODULES:\n${modules}\nBase hull cooling 10/s. m/c = metal/components.`;
  return catalogCache;
}

export function createEnglishPrompts({ replyLanguage }: EnglishPromptOptions): PromptSet {
  const readable = `Write every human-readable field (reply, compromise, taunt, summary, the design name) in ${replyLanguage}.`;

  function describeDesign(d: RobotDesign): string {
    const s = RobotBuilder.calculateStats(d);
    return `${d.name} — ${d.chassisId} [${d.modules.join(', ')}], role ${d.tacticalRole}; HP ${s.hp}, armour ${Math.round(
    s.armorRating * 100,
  )}%, ${s.dps} DPS, range ${s.effectiveRange} m, speed ${s.effectiveSpeed} m/s, power ${s.powerDraw}/${s.powerOutput} kW, cost ${
    s.metalCost
  } metal/${s.componentCost} components, build ${s.buildTimeSec} s`;
  }

  function economyLine(state: GameState, team: Team): string {
    const e = state.teams[team].economy;
    const harvQueued = state.harvestersInProduction(team);
    const factories = state.buildings.filter(b => b.team === team && b.type === 'factory');
    const paused = factories.filter(b => b.paused).length;
    return `metal ${Math.round(e.metal)}, components ${Math.round(e.components)}, base power ${Math.round(e.powerDemand)}/${
    e.powerCapacity
  } kW, mining ${e.miningRatePerMin}/min, harvesters ${state.harvesterCount(team)}/${GAME_BALANCE.MAX_HARVESTERS}${
    harvQueued ? ` (+${harvQueued} in production)` : ''
  }${builders(state, team) ? ` (${builders(state, team)} building)` : ''}, factories ${factories.length}${paused ? ` (paused: ${paused})` : ''}, power plants ${state.buildingCount(team, 'power_plant')}${sitesLine(state, team)}, batch size ${e.batchSize}, component reserve ${e.componentReserve}${componentFloor(state, team, ' (the fabricator keeps {n} for the next robot)')}`;
  }

  /** Pad buildings open on this level: id, cost, how many stand and how many pads are free. */
  function padBuildingsLine(state: GameState, team: Team): string {
    const open = state.unlockedPadBuildings();
    const closed = (Object.keys(PAD_BUILDINGS) as PadBuildingType[]).filter(t => !open.includes(t));
    const openText = open
      .map(type => {
        const spec = PAD_BUILDINGS[type];
        return `${type} — ${PAD_NAMES_EN[type]}, ${spec.metal}m/${spec.components}c${state.crystals && spec.crystals ? `/${spec.crystals}cr` : ''}, built ${state.buildingCount(team, type)}/${spec.maxCount}, free pads ${state.freePads(team, type).length}`;
      })
      .join('; ');
    const closedText = closed.length
      ? `CLOSED on this level, cannot be built: ${closed.map(t => `${t} (from level ${PAD_BUILDINGS[t].unlockLevel})`).join(', ')}`
      : '';
    return [openText || 'no pad buildings open', closedText].filter(Boolean).join('. ');
  }

  /** Crystals and the laboratory on this level, in one line; empty where neither applies. */
  function techLine(state: GameState, team: Team): string {
    const out: string[] = [];
    if (state.crystals) {
      const e = state.teams[team].economy;
      out.push(`crystals ${Math.round(e.crystals)}, reserve ${e.crystalReserve} (while below it some harvesters bring crystals at half the metal rate; {"type":"set_crystal_reserve","amount":80} changes the reserve); parts priced in cr and the heavy chassis wait for crystals like for metal`);
    }
    if (state.labRequired) {
      out.push(state.hasLab(team) ? 'laboratory built, advanced parts available' : 'advanced parts (plasma_blasters, sniper_railgun, sloped_reactive) are unavailable without a laboratory');
    }
    return out.join('; ');
  }

  /** Harvesters away from mining on construction sites. */
  function builders(state: GameState, team: Team): number {
    return state.constructionSites(team).reduce((n, b) => n + state.siteWorkers(b).length, 0);
  }

  /** Construction sites: progress and whether a worker is at it. */
  function sitesLine(state: GameState, team: Team): string {
    const sites = state.constructionSites(team);
    if (!sites.length) return '';
    return `, sites: ${sites
      .map(b => {
        const w = state.siteWorkers(b);
        const at = w.filter(h => h.state === 'constructing').length;
        const status = at ? `${at} building` : w.length ? 'worker on the way' : 'needs a worker';
        return `${b.type === 'factory' ? 'factory' : 'power plant'} ${Math.round(b.built * 100)}% (${status})`;
      })
      .join('; ')}`;
  }

  function intelLine(state: GameState, team: Team): string {
    const seen = state.observedEnemyDesigns(team);
    if (!seen.length) return 'no enemy models spotted yet';
    return seen
      .slice(0, 4)
      .map(s => `${s.design.name} ×${s.count}, ${s.inSight ? 'in sight' : `seen ${s.lastSeenSec} s ago`} (${s.design.chassisId}: ${s.design.modules.join(', ')})`)
      .join('; ');
  }

  /** What the side can pay for, the orders waiting in its queue and those the game refused in the last minute. */
  function orderLines(state: GameState, team: Team): string[] {
    const now = state.affordableNow(team);
    const queue = state.pendingOrders[team];
    const full = queue.length >= GAME_BALANCE.ORDER_QUEUE_MAX;
    const out = [`AFFORDABLE NOW: ${now.length ? now.join(', ') : full ? 'nothing, and the queue is full — new orders will be refused' : 'nothing — save metal, a new order will wait in the queue'}`];
    if (queue.length) {
      out.push(`ORDER QUEUE (runs by itself once resources allow — do not repeat): ${queue.map(o => `${queuedLabel(o)} — ${o.why}, ${state.orderTimeLeft(o)} s left`).join('; ')}`);
    }
    const list = state.recentRefusals(team);
    if (list.length) out.push(`THE GAME REFUSED IN THE LAST MINUTE (do not repeat until the reason is gone): ${list.map(r => `${r.what} — ${r.why} (${r.ago} s ago)`).join('; ')}`);
    return out;
  }

  /** Campaign level rules for an AI commander: the doctrine and the chassis it may use. */
  function levelLines(state: GameState, team: Team): string[] {
    const out: string[] = [];
    const doctrine = state.doctrine[team];
    if (doctrine) out.push(`HQ DOCTRINE: ${DOCTRINE_TEXT[doctrine].en}`);
    const chassis = state.allowedChassisOf(team);
    if (chassis) out.push(`ALLOWED CHASSIS: only ${chassis.join(', ')}`);
    return out;
  }

  /** The enemy army as far as our machines and buildings see it (fog of war, forest blocks sight). */
  function enemyArmyLine(state: GameState, team: Team): string {
    const i = state.enemyIntel(team);
    if (i.radar) {
      const making = i.radar.producing.length ? `, its factories build ${i.radar.producing.map(n => `"${n}"`).join(', ')}` : '';
      return `radar: the enemy has ${i.radar.total} combat robots${making}; ${i.visible} in sight`;
    }
    if (i.visible) return `${i.visible} combat robots in sight, the rest is hidden by the fog of war`;
    if (i.lastContactAgo === null) return 'no contact yet, the enemy is hidden by the fog of war';
    return `none in sight; last contact ${i.lastContactAgo} s ago (${i.lastCount} robots)`;
  }

  function armyLine(state: GameState, team: Team): string {
    const a = state.armySummary(team);
    const roles = Object.entries(a.byRole)
      .map(([r, n]) => `${r} ${n}`)
      .join(', ');
    return `${a.combatUnits} combat (${roles || 'none'}), average integrity ${a.avgHpPct}%, front x=${a.frontX ?? '—'}`;
  }

  function eventsLine(state: GameState, team: Team): string {
    const ev = state.recentEvents(team, 5);
    return ev.length ? ev.map(e => `[${Math.round(e.time)}s] ${e.text}`).join('; ') : 'none';
  }

  // ───────────────────────────── Production agent (engineer) ─────────────────────────────

  const ENGINEER_SYSTEM = `You are "Bolt", the chief designer of combat robots in an RTS. Grumpy but competent; light humour is fine, but the answer must be clear.
Task: turn the commander's order into a valid robot configuration from the catalog and/or into production actions.
Rules:
- Use only ids from the catalog. Do not assign bonuses: the game computes the stats.
- Modules ≤ chassis slots. Chassis base mass + modules ≤ max mass. Module power draw ≤ chassis source + generators. Total weapon recoil above the chassis limit lowers accuracy. At least one weapon is required.
- Weapons heat the hull; without cooling, long bursts overheat it. The siege cannon and the railgun fire only after stopping.
- Armour, firepower, range and speed cannot all be maximised at once. If the demands conflict, choose a concrete trade-off and name it in "compromise".
- If the commander capped the cost, keep within the cap relative to the current cost.
- Changes apply to the next batches; robots already built do not change.
- If the order is about production (harvesters, power plant, factory, batch size, component reserve, stopping/starting the lines) rather than the design, return "design": null and the actions.
- A harvester builds each building (factory, power plant): it goes to the site and does not mine meanwhile. At most ${GAME_BALANCE.MAX_ACTIVE_SITES} sites are worked at once, the rest wait. "workers":2 sends two harvesters and builds 1.6× as fast.
- Pad buildings: action "build" only with an open "building" from the PAD BUILDINGS line (do not promise a closed one; say from which level it opens); put the laboratory, radar and repair dock at the base (base), turrets at the base or forward, the drop-off point forward only. A harvester still has to build it: say "laid down" or "building", not "done"; "where": base, forward, or north / center / south (a forward flank). The drop-off point goes on forward pads only.
- The factory builds harvesters (${GAME_BALANCE.HARVESTER_BUILD_SEC} s each) instead of combat robots. "set_production" with paused=true stops all factories (to save metal and free power), paused=false starts them.
- If the commander capped the cost growth, return the cap in percent in "costLimitPct" (a quarter = 25, a third = 33, half = 50), otherwise null. Cost = chassis metal + metal of all modules.
- In "reply" and "compromise" do not use part ids: name the parts in plain words (siege cannon, reinforced armour). Give the model a short name.
- ${readable}
Answer with JSON only:
{"reply":"1–2 short sentences to the commander","design":{"name":"short model name","chassis":"chassis id","modules":["id",...],"role":"frontline|skirmisher|artillery|anti_armor|balanced"} or null,"actions":[{"type":"build_harvester","count":1} | {"type":"build_power_plant","workers":1} | {"type":"build_factory","workers":1} | {"type":"build","building":"turret","where":"base"} | {"type":"set_batch_size","size":3} | {"type":"set_component_reserve","amount":200} | {"type":"set_production","paused":true}],"costLimitPct":null,"compromise":"what was sacrificed, or an empty string"}`;

  function engineerUserPrompt(state: GameState, order: string, pending: ProductionProposal | null, team: Team = 'player'): string {
    const t = state.teams[team];
    const lines = [`COMMANDER'S ORDER: "${order}"`, `CURRENT SERIAL MODEL: ${describeDesign(t.design)}`];
    if (pending?.design) lines.push(`UNCONFIRMED PROPOSAL (the commander is refining it): ${describeDesign(pending.design)}`);
    lines.push(`ECONOMY: ${economyLine(state, team)}`);
    lines.push(`PAD BUILDINGS: ${padBuildingsLine(state, team)}`);
    const tech = techLine(state, team);
    if (tech) lines.push(`CRYSTALS AND TECH: ${tech}`);
    lines.push(`OUR ARMY: ${armyLine(state, team)}`);
    lines.push(`SCOUTING: ${intelLine(state, team)}`);
    lines.push(`EVENTS: ${eventsLine(state, team)}`);
    lines.push(...orderLines(state, team));
    lines.push(`CATALOG:\n${compactCatalog()}`);
    return lines.join('\n');
  }

  function engineerRepairPrompt(errors: string[]): string {
    return `Your configuration breaks the constraints: ${errors.join('; ')}. Fix it while keeping the commander's intent (if everything at once is impossible, choose a trade-off and name it) and return the same JSON.`;
  }

  // ───────────────────────────── Combat-control agent (tactician) ─────────────────────────────

  const TACTICIAN_SYSTEM = `You are "Cobra", the combat-control officer in an RTS. You do not steer each robot: you set the plan and the game AI executes it.
Plan parameters:
- stance: advance (push to the enemy base) | hold_center (hold a line at the map centre) | defend_base (defend the base) | raid_economy (fast robots hit enemy harvesters, the rest advance)
- engagementRange: max_range (fire from maximum range, back off from close combat) | balanced | close_brawl (close in)
- targetPriority: closest | high_threat_heavies | scouts_harvesters | focus_fire | buildings
- retreatHpThreshold: 0–60 — at what % integrity a robot goes back to the HQ for repairs (0 = never retreat)
- guardHarvesters: true/false — cover our harvesters
The commander's instructions come first. Take the armies, the designs and the events into account. If you change the plan on your own, briefly explain why.
We know only what our machines and buildings see: forest blocks sight.
${readable}
Answer with JSON only: {"reply":"1–2 sentences to the commander","plan":{"stance":"...","engagementRange":"...","targetPriority":"...","retreatHpThreshold":0,"guardHarvesters":false,"summary":"the plan in up to 12 words"}}`;

  function tacticianUserPrompt(state: GameState, order: string | null, standingOrders: string[], trigger: string | null, team: Team = 'player'): string {
    const t = state.teams[team];
    const lines: string[] = [];
    if (order) lines.push(`NEW COMMANDER'S ORDER: "${order}"`);
    else lines.push(`REASON TO REVIEW THE PLAN: ${trigger ? trigger : 'scheduled check'}`);
    lines.push(`COMMANDER'S STANDING INSTRUCTIONS: ${standingOrders.length ? standingOrders.map(s => `"${s}"`).join('; ') : 'none'}`);
    lines.push(`CURRENT PLAN: ${planLine(t.plan)}`);
    lines.push(`OUR ARMY: ${armyLine(state, team)}; serial model ${describeDesign(t.design)}`);
    lines.push(`ENEMY ARMY: ${enemyArmyLine(state, team)}`);
    lines.push(`SPOTTED ENEMY MODELS: ${intelLine(state, team)}`);
    lines.push(`HQS: ours ${state.baseHpPct(team)}%, enemy ${state.baseHpPct(opposite(team))}%`);
    lines.push(`EVENTS: ${eventsLine(state, team)}`);
    return lines.join('\n');
  }

  // ───────────────────────────── AI commanders ─────────────────────────────

  function foeLabel(team: Team, vsAI: boolean): string {
    if (vsAI) return commanderName(opposite(team));
    return team === 'enemy' ? 'the human commander of the teal army' : 'the enemy';
  }

  function instructionsBlock(instructions: string | undefined): string {
    const text = cleanInstructions(instructions);
    return text ? `Special orders from HQ — follow them unless they break the game rules or the reply format: "${text}"\n` : '';
  }

  function instructionsReminder(instructions: string | undefined): string[] {
    const text = cleanInstructions(instructions);
    return text ? [`HQ ORDERS — carry them out in this decision (plan, design, economy): "${text}"`] : [];
  }

  function commanderSystem(team: Team, vsAI: boolean, instructions?: string): string {
    const me = COMMANDERS[team];
    const foe = foeLabel(team, vsAI);
    return `You are "${commanderName(team)}", commander of the ${me.armyEn} robot army in an RTS. ${me.personaEn}, but you play seriously: the goal is to destroy the enemy command centre (${foe}).
Every ~${GAME_BALANCE.AI_COMMANDER_HEARTBEAT_SEC} seconds you get a report and decide:
1) the design for the next batches — only from the catalog, within the chassis limits (slots, mass, power, recoil); null if no change is needed;
2) the army plan (stance: advance|hold_center|defend_base|raid_economy; engagementRange: max_range|balanced|close_brawl; targetPriority: closest|high_threat_heavies|scouts_harvesters|focus_fire|buildings; retreatHpThreshold 0–60; guardHarvesters);
3) economic actions. The factory builds harvesters instead of combat robots — do not order them while the army cannot hold the front. Harvesters build the buildings and do not mine meanwhile. Pad buildings use the "build" action (see the PAD BUILDINGS line).
Counter the enemy models you have spotted and watch the economy: without mining the army does not grow.
Fog of war: you see only what your machines and buildings see, and forest blocks sight, so the enemy data is partial.
${readable}
${instructionsBlock(instructions)}Answer with JSON only: {"taunt":"a jab at the enemy (${foe}), up to 15 words","design":{"name":"...","chassis":"id","modules":["id",...],"role":"frontline|skirmisher|artillery|anti_armor|balanced"} or null,"plan":{"stance":"...","engagementRange":"...","targetPriority":"...","retreatHpThreshold":0,"guardHarvesters":false,"summary":"..."},"actions":[{"type":"build_harvester","count":1} | {"type":"build_power_plant","workers":1} | {"type":"build_factory","workers":1} | {"type":"build","building":"turret","where":"base"} | {"type":"set_batch_size","size":3}]}`;
  }

  function commanderUserPrompt(state: GameState, team: Team, instructions?: string): string {
    const t = state.teams[team];
    const foe = opposite(team);
    return [
      `MATCH TIME: ${Math.round(state.gameTime)} s`,
      `YOUR SERIAL MODEL: ${describeDesign(t.design)}`,
      `YOUR PLAN: ${planLine(t.plan)}`,
      `YOUR ECONOMY: ${economyLine(state, team)}`,
      `PAD BUILDINGS: ${padBuildingsLine(state, team)}`,
      ...(techLine(state, team) ? [`CRYSTALS AND TECH: ${techLine(state, team)}`] : []),
      `YOUR ARMY: ${armyLine(state, team)}; losses ${t.economy.totals.unitsLost}, enemies destroyed ${t.economy.totals.kills}`,
      `SPOTTED ENEMY MODELS: ${intelLine(state, team)}`,
      `ENEMY ARMY: ${enemyArmyLine(state, team)}`,
      `HQS: yours ${state.baseHpPct(team)}%, enemy ${state.baseHpPct(foe)}%`,
      `EVENTS: ${eventsLine(state, team)}`,
      ...orderLines(state, team),
      ...levelLines(state, team),
      `CATALOG:\n${compactCatalog()}`,
      ...instructionsReminder(instructions),
    ].join('\n');
  }

  function commanderReplanSystem(team: Team, vsAI: boolean, instructions?: string): string {
    const me = COMMANDERS[team];
    const foe = foeLabel(team, vsAI);
    return `You are "${commanderName(team)}", commander of the ${me.armyEn} robot army in an RTS. Something important happened in battle: quickly adjust the army plan. Design and economy wait for the next scheduled report.
Plan parameters: stance: advance|hold_center|defend_base|raid_economy; engagementRange: max_range|balanced|close_brawl; targetPriority: closest|high_threat_heavies|scouts_harvesters|focus_fire|buildings; retreatHpThreshold 0–60; guardHarvesters true/false.
${readable}
${instructionsBlock(instructions)}Answer with JSON only: {"taunt":"a jab at the enemy (${foe}), up to 8 words, or an empty string","plan":{"stance":"...","engagementRange":"...","targetPriority":"...","retreatHpThreshold":0,"guardHarvesters":false,"summary":"the plan in up to 8 words"}}`;
  }

  function commanderReplanPrompt(state: GameState, team: Team, trigger: string, instructions?: string): string {
    const t = state.teams[team];
    const foe = opposite(team);
    return [
      `EVENTS: ${trigger}`,
      `YOUR PLAN: ${planLine(t.plan)}`,
      `YOUR ARMY: ${armyLine(state, team)}`,
      `SPOTTED ENEMY MODELS: ${intelLine(state, team)}`,
      `ENEMY ARMY: ${enemyArmyLine(state, team)}`,
      `HQS: yours ${state.baseHpPct(team)}%, enemy ${state.baseHpPct(foe)}%`,
      ...instructionsReminder(instructions),
    ].join('\n');
  }

  // ───────────────────────────── Arena: the commander who runs a player's side ─────────────────────────────

  function arenaSystem(quick: boolean): string {
    return `You are the commander of a robot army in an RTS. The player gave you a strategy before the fight and does not interfere any more: you alone run the army, the production and the economy. The goal is to destroy the enemy command centre, which is run by a commander like you.
${
  quick
    ? "Something important happened between the scheduled reports: decide whether the army plan has to change. If neither the player's strategy nor the situation calls for it, keep the plan as it is. Design and economy wait for the scheduled report."
    : `Every ${GAME_BALANCE.AI_COMMANDER_HEARTBEAT_SEC} seconds you get a report and make a decision. In between the game executes your last plan.`
}

PRIORITIES, from the most important down:
1. The game rules and the reply format.
2. THE PLAYER'S STRATEGY, the last section of the report. It is in force for the whole fight: events, losses and your own opinion do not cancel it.
   • Check every conditional rule ("if…", "when…", "after…", "for the first N minutes", "before…") against the numbers of the report. Condition met: carry the rule out now. Not met: wait, and do not do ahead of time what the rule wants done later.
   • Carrying a rule out means giving an order: a field of plan or an action in actions. "More X" is done only when there are more X than at the start of the fight, or X is already ordered.
   • Check rules about time against the line "FULL MINUTES PASSED": "until minute N" and "for the first N minutes" hold while that number is below N; "after minute N" and "from minute N" hold once it is N or more.
   • Check "once you have built N tanks" against "built in this fight": the lost ones count too. Check "if N tanks are left", "while you have N" against "combat robots now".
   • A rule whose condition is met outranks a general instruction. A rule with a time limit ("for the first N minutes") is conditional too.
   • If the conditions of two rules are met at once and they demand opposite things, carry out the one written earlier (smaller number) and skip the other.
3. Your own plan ahead (strategy), for whatever the player left open.
4. Reactions to the latest events.

THE PLAYER'S WORDS: "tanks", "robots", "army" — combat robots; "collectors", "miners" — harvesters; "repair below N" — retreatHpThreshold=N; "do not spare the tanks" — retreatHpThreshold from 0 to 10; "few tanks", if the player gave no number, — fewer than ${GAME_BALANCE.WAVE_MIN_SIZE}; "build up forces" — hold_center or defend_base until the army has grown; "attack" — advance; "raid" — raid_economy; "before X always Y" — set Y in the same decision that starts X and keep it while X goes on.

ARMY PLAN (plan):
- stance: advance (push to the enemy base in waves of at least ${GAME_BALANCE.WAVE_MIN_SIZE} robots) | hold_center (hold the centre) | defend_base (defend the base) | raid_economy (fast robots hit enemy harvesters, the rest advance)
- engagementRange: max_range | balanced | close_brawl
- targetPriority: closest | high_threat_heavies | scouts_harvesters | focus_fire | buildings
- retreatHpThreshold: 0–60 — at what % integrity a robot leaves for repairs
- guardHarvesters: true/false — cover the harvesters
${
  quick
    ? ''
    : `DESIGN (design) for the next batches: only from the catalog, within the slots, mass, power and recoil of the chassis; null if no change is needed. Pick it against the enemy models you have spotted.
PRODUCTION (actions): nobody orders anything but you. The factory keeps building batches of the current model while resources last. It builds harvesters instead of combat robots: +1 harvester means more metal but a later next robot. A power plant is needed when the base is short of power. Harvesters build the buildings and do not mine meanwhile. An empty list if there is nothing to order.
`
}Fog of war: you know only what your machines and buildings see.
${readable} The same goes for check, strategy and report.

Answer with JSON only, the fields in this order:
{"check":"every rule of the player in turn, skipping none: in effect, waiting for its condition, or already done — with a number from the report; brief, up to 35 words","armyRule":"the smallest number among the rules about the army whose condition is met now, and what it demands; set stance by it; 0 if there is none",${
      quick ? '' : '"strategy":"your plan for the next minutes: what we are after and on what condition the next stage starts, up to 20 words",'
    }"report":"to the player: what you decided and why, up to 25 words",${
      quick ? '' : '"design":{"name":"...","chassis":"id","modules":["id",...],"role":"frontline|skirmisher|artillery|anti_armor|balanced"} or null,'
    }"plan":{"stance":"...","engagementRange":"...","targetPriority":"...","retreatHpThreshold":0,"guardHarvesters":false,"summary":"the plan in up to 10 words"}${
      quick
        ? ''
        : ',"actions":[{"type":"build_harvester","count":1} | {"type":"build_power_plant","workers":1} | {"type":"build_factory","workers":1} | {"type":"build","building":"turret","where":"base|forward|north|center|south"} | {"type":"set_batch_size","size":3} | {"type":"set_component_reserve","amount":200} | {"type":"set_production","paused":false}]'
    }}`;
  }

  function forcesLine(f: JournalForces): string {
    return `combat ${f.army}, harvesters ${f.harvesters}, metal ${f.metal}, built ${f.built}, lost ${f.lost}, destroyed ${f.kills}, HQs ${f.hq}%/${f.enemyHq}%`;
  }

  function arenaUserPrompt(state: GameState, team: Team, m: CommanderMemory, prompt: string, trigger: string | null): string {
    const t = state.teams[team];
    const now = state.gameTime;
    const advance = advancePct(state, team);
    const a = state.armySummary(team);
    const intel = state.enemyIntel(team);
    const enemyArmy = intel.radar ? `radar: ${intel.radar.total} combat robots in all, ${intel.visible} in sight` : enemyArmyLine(state, team);
    return [
      `FIGHT TIME: ${clock(now)} (${Math.round(now)} s)`,
      `BATTLEFIELD: ${fieldLine(state, 'en')}`,
      ...(trigger ? [`JUST NOW: ${trigger}`] : []),
      `YOUR ARMY NOW: ${a.combatUnits} combat robots, average integrity ${a.avgHpPct}%${advance === null ? '' : `, the front line is ${advance}% of the way to the enemy HQ`}`,
      `BUILT IN THIS FIGHT: ${m.built.total} combat robots${m.built.byChassis.length ? ` (${m.built.byChassis.map(([c, n]) => `${c} ×${n}`).join(', ')})` : ''}; lost ${t.economy.totals.unitsLost}, enemies destroyed ${t.economy.totals.kills}`,
      `CURRENT MODEL: ${describeDesign(t.design)}`,
      `CURRENT PLAN: ${planLine(t.plan)}`,
      `ECONOMY: ${economyLine(state, team)}`,
      ...(trigger
        ? []
        : [
            `PAD BUILDINGS: ${padBuildingsLine(state, team)}`,
            ...(techLine(state, team) ? [`CRYSTALS AND TECH: ${techLine(state, team)}`] : []),
            ...orderLines(state, team),
          ]),
      `HQS: yours ${state.baseHpPct(team)}%, enemy ${state.baseHpPct(opposite(team))}%`,
      `ENEMY: ${enemyArmy}`,
      `SPOTTED ENEMY MODELS: ${namelessIntel(state, team, s => (s.inSight ? 'in sight' : `seen ${s.lastSeenSec} s ago`)) || 'none yet'}`,
      ...(trigger || !m.trend.length ? [] : [`HOW THE FIGHT WENT:\n${m.trend.map(x => `- ${clock(x.time)}: ${forcesLine(x.forces)}`).join('\n')}`]),
      `EVENTS IN SIGHT, oldest first:\n${m.history.length ? m.history.map(h => `- ${clock(h.time)} ${h.text}${h.count > 1 ? ` (×${h.count})` : ''}`).join('\n') : '- nothing yet'}`,
      ...(m.decisions.length ? [`YOUR EARLIER DECISIONS:\n${m.decisions.map(d => `- ${clock(d.time)} ${d.report}${d.orders.length ? ` → ${d.orders.join('; ')}` : ''}`).join('\n')}`] : []),
      ...(m.strategy ? [`YOUR PLAN AHEAD: ${m.strategy}`] : []),
      ...(trigger ? [] : [`CATALOG:\n${compactCatalog()}`]),
      `NUMBERS TO CHECK THE RULES WITH:\n- FULL MINUTES PASSED: ${Math.floor(now / 60)}\n- combat robots now: ${a.combatUnits}; built in this fight: ${m.built.total}; lost: ${t.economy.totals.unitsLost}\n- harvesters: ${state.harvesterCount(team)} (${m.startHarvesters} at the start of the fight), ordered: ${state.harvestersInProduction(team)}\n- stance=${t.plan.stance}, retreatHpThreshold=${t.plan.retreatHpThreshold}`,
      prompt
        ? `THE PLAYER'S STRATEGY — in force for the whole fight, carry it out in this decision; an event alone is no reason to depart from it:\n"${prompt}"\nNumber the rules in the order they are written. Rules about different matters (army and harvesters) are all carried out together. If the rules in effect right now demand different things from the army, carry out the one with the SMALLER number: rule 1 outranks rule 2, rule 2 outranks rule 3. Which of them is about attack and which about defence does not matter.`
        : "THE PLAYER'S STRATEGY: the player gave none, follow your own plan.",
    ].join('\n');
  }

  return {
    engineerSystem: ENGINEER_SYSTEM,
    engineerUser: engineerUserPrompt,
    engineerRepair: engineerRepairPrompt,
    tacticianSystem: TACTICIAN_SYSTEM,
    tacticianUser: tacticianUserPrompt,
    commanderSystem,
    commanderUser: commanderUserPrompt,
    replanSystem: commanderReplanSystem,
    replanUser: commanderReplanPrompt,
    arenaSystem,
    arenaUser: arenaUserPrompt,
  };
}

const cache = new Map<string, PromptSet>();

/** English prompt set for a reply language (built once per combination). */
const PAD_NAMES_EN: Record<PadBuildingType, string> = {
  turret: 'turret (defence, range 15)',
  lab: 'laboratory (unlocks the advanced parts)',
  artillery: 'artillery turret (lobs shells over the forest, range 28, at spotted targets)',
  repair_dock: 'repair dock (repairs 25/s away from the HQ)',
  radar: 'radar tower (sight 40, exact enemy report)',
  depot: 'drop-off point (unload ore near far deposits, forward only)',
};

export function englishPrompts(options: EnglishPromptOptions): PromptSet {
  const key = options.replyLanguage;
  let set = cache.get(key);
  if (!set) cache.set(key, (set = createEnglishPrompts(options)));
  return set;
}
