import { CommanderMemory, advancePct } from './BattleLog';
import { COMMANDERS } from './commanders';
import { fieldDescription, fieldName } from '../../shared/config/arenaFields';
import { CAMPAIGN } from '../../shared/config/levels';
import { Lang } from '../../shared/i18n';
import { withLanguage } from '../language';
import { DOCTRINE_TEXT } from './doctrines';
import { ProductionProposal } from './types';
import { CHASSIS_CATALOG, MODULES_CATALOG } from '../../shared/config/catalog';
import { GAME_BALANCE, PAD_BUILDINGS } from '../../shared/config/balance';
import { GameState, opposite } from '../engine/GameState';
import { RobotBuilder } from '../engine/RobotBuilder';
import { JournalForces } from '../../shared/protocol';
import { PadBuildingType, PendingOrder, TacticalPlan, Team } from '../../shared/types/game';
import { COMMANDER_INSTRUCTIONS_MAX } from '../../shared/protocol';
import { RobotDesign } from '../../shared/types/robot';

const CATEGORY_RU: Record<string, string> = { armor: 'броня', weapon: 'оружие', engine: 'привод', utility: 'система' };

let catalogCache: string | null = null;

/** Compact catalog: every number the model needs to respect physical limits. */
export function compactCatalog(): string {
  if (catalogCache) return catalogCache;
  const chassis = Object.values(CHASSIS_CATALOG)
    .map(
      c =>
        `${c.id}: ${c.maxSlots} слота, масса базы ${c.baseMass}/макс ${c.maxMass} кг, источник ${c.basePowerOutput} кВт, ${c.baseSpeed} м/с, держит отдачу ≤${c.recoilResistance}, ${c.metalCost}м/${c.componentCost}к${c.crystalCost ? `/${c.crystalCost}кр` : ''}`,
    )
    .join('\n');
  const modules = Object.values(MODULES_CATALOG)
    .map(m => {
      const parts: string[] = [`${m.mass}кг`];
      if (m.powerDraw > 0) parts.push(`−${m.powerDraw}кВт`);
      if (m.powerOutput) parts.push(`+${m.powerOutput}кВт`);
      if (m.heatGen) parts.push(`тепло ${m.heatGen}`);
      if (m.heatDissipation > 0) parts.push(`охлаждение ${m.heatDissipation}`);
      parts.push(`${m.metalCost}м/${m.componentCost}к${m.crystalCost ? `/${m.crystalCost}кр` : ''}`);
      const fx: string[] = [];
      if (m.tier === 2) fx.push('деталь второго уровня');
      if (m.hpBonus) fx.push(`+${m.hpBonus}HP`);
      if (m.armorRating) fx.push(`броня ${Math.round(m.armorRating * 100)}%`);
      if (m.weaponDamage && m.weaponFireRate) {
        fx.push(`${Math.round(m.weaponDamage * m.weaponFireRate)} DPS, ${m.weaponRange}м, ${m.weaponType}, отдача ${m.weaponRecoil}`);
      }
      if (m.requiresDeploy) fx.push('стреляет после развёртывания');
      if (m.splashRadius) fx.push(`сплэш ${m.splashRadius}м`);
      if (m.armorPierce) fx.push(`игнор брони ${Math.round(m.armorPierce * 100)}%`);
      if (m.speedMultiplier) fx.push(`скорость ×${m.speedMultiplier}`);
      if (m.rangeMultiplier) fx.push(`дальность ×${m.rangeMultiplier}`);
      return `${m.id} [${CATEGORY_RU[m.category]}]: ${parts.join(', ')} — ${fx.join(', ')}`;
    })
    .join('\n');
  catalogCache = `ШАССИ:\n${chassis}\nМОДУЛИ:\n${modules}\nБазовое охлаждение корпуса 10/с.`;
  return catalogCache;
}

export function describeDesign(d: RobotDesign): string {
  const s = RobotBuilder.calculateStats(d);
  return `«${d.name}» — ${d.chassisId} [${d.modules.join(', ')}], роль ${d.tacticalRole}; HP ${s.hp}, броня ${Math.round(
    s.armorRating * 100,
  )}%, ${s.dps} DPS, дальность ${s.effectiveRange} м, скорость ${s.effectiveSpeed} м/с, энергия ${s.powerDraw}/${s.powerOutput} кВт, стоимость ${
    s.metalCost
  }м/${s.componentCost}к, сборка ${s.buildTimeSec} с`;
}

function economyLine(state: GameState, team: Team): string {
  const e = state.teams[team].economy;
  const harv = state.harvesterCount(team);
  const harvQueued = state.harvestersInProduction(team);
  const factories = state.buildings.filter(b => b.team === team && b.type === 'factory');
  const paused = factories.filter(b => b.paused).length;
  return `металл ${Math.round(e.metal)}, компоненты ${Math.round(e.components)}, энергия базы ${Math.round(e.powerDemand)}/${
    e.powerCapacity
  } кВт, добыча ${e.miningRatePerMin}/мин, добытчиков ${harv}/${GAME_BALANCE.MAX_HARVESTERS}${
    harvQueued ? ` (+${harvQueued} в производстве)` : ''
  }${builders(state, team) ? ` (на стройке ${builders(state, team)})` : ''}, заводов ${factories.length}${paused ? ` (на паузе: ${paused})` : ''}, электростанций ${state.buildingCount(team, 'power_plant')}${sitesLine(state, team)}, размер партии ${e.batchSize}, резерв компонентов ${e.componentReserve}${componentFloor(state, team, ' (фабрикатор держит {n} под следующую машину)')}`;
}

/** The fabricator's target when the next robot or the queue needs more than the reserve: `{n}` in `text`; empty otherwise. */
export function componentFloor(state: GameState, team: Team, text: string): string {
  const target = state.componentTarget(team);
  return target > state.teams[team].economy.componentReserve ? text.replace('{n}', String(target)) : '';
}

const PAD_NAMES_RU: Record<PadBuildingType, string> = {
  turret: 'турель (оборона, дальность 15)',
  lab: 'лаборатория (открывает детали второго уровня)',
  artillery: 'артиллерийская турель (навесом через лес, дальность 28, по подсвеченной цели)',
  repair_dock: 'ремонтный док (ремонт 25/с вне штаба)',
  radar: 'радарная вышка (обзор 40, точная разведсводка)',
  depot: 'пункт приёма (сдача руды у дальних месторождений, только передовая)',
};

/** Pad buildings open on this level: id, cost, how many stand and how many pads are free. */
function padBuildingsLine(state: GameState, team: Team): string {
  const open = state.unlockedPadBuildings();
  const closed = (Object.keys(PAD_BUILDINGS) as PadBuildingType[]).filter(t => !open.includes(t));
  const openText = open
    .map(type => {
      const spec = PAD_BUILDINGS[type];
      return `${type} — ${PAD_NAMES_RU[type]}, ${spec.metal}м/${spec.components}к${state.crystals && spec.crystals ? `/${spec.crystals}кр` : ''}, построено ${state.buildingCount(team, type)}/${spec.maxCount}, свободных площадок ${state.freePads(team, type).length}`;
    })
    .join('; ');
  const closedText = closed.length
    ? `ЗАКРЫТЫ на этом уровне, строить нельзя: ${closed.map(t => `${t} (с уровня ${PAD_BUILDINGS[t].unlockLevel})`).join(', ')}`
    : '';
  return [openText || 'открытых зданий на площадках нет', closedText].filter(Boolean).join('. ');
}

/** Crystals and the laboratory on this level, in one line; empty where neither applies. */
function techLine(state: GameState, team: Team): string {
  const out: string[] = [];
  if (state.crystals) {
    const e = state.teams[team].economy;
    out.push(`кристаллов ${Math.round(e.crystals)}, резерв ${e.crystalReserve} (пока меньше, часть добытчиков возит их вдвое медленнее металла; {"type":"set_crystal_reserve","amount":80} меняет резерв); детали с ценой в кр и тяжёлое шасси ждут кристаллов, как металла`);
  }
  if (state.labRequired) {
    out.push(state.hasLab(team) ? 'лаборатория построена, детали второго уровня доступны' : 'детали второго уровня (plasma_blasters, sniper_railgun, sloped_reactive) недоступны без лаборатории');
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
  return `, стройки: ${sites
    .map(b => {
      const w = state.siteWorkers(b);
      const at = w.filter(h => h.state === 'constructing').length;
      const status = at ? `строят ${at}` : w.length ? 'рабочий в пути' : 'ждёт рабочего';
      return `${b.type === 'factory' ? 'завод' : 'электростанция'} ${Math.round(b.built * 100)}% (${status})`;
    })
    .join('; ')}`;
}

function intelLine(state: GameState, team: Team): string {
  const seen = state.observedEnemyDesigns(team);
  if (!seen.length) return 'вражеские модели пока не замечены';
  return seen
    .slice(0, 4)
    .map(s => `${s.design.name} ×${s.count}, ${s.inSight ? 'в поле зрения' : `видели ${s.lastSeenSec} с назад`} (${s.design.chassisId}: ${s.design.modules.join(', ')})`)
    .join('; ');
}

/** A waiting order as the models read it: action id, count and place, e.g. `harvester×2`, `turret (north)`. */
export function queuedLabel(o: PendingOrder): string {
  return `${o.what}${o.count > 1 ? `×${o.count}` : ''}${o.where ? ` (${o.where})` : ''}`;
}

/**
 * What the side can pay for, the orders waiting in its queue and those the game refused in the last
 * minute: the model sees the reasons and stops repeating what it cannot pay for.
 */
function orderLines(state: GameState, team: Team): string[] {
  const now = state.affordableNow(team);
  const queue = state.pendingOrders[team];
  const full = queue.length >= GAME_BALANCE.ORDER_QUEUE_MAX;
  const out = [`ПО КАРМАНУ СЕЙЧАС: ${now.length ? now.join(', ') : full ? 'ничего, а очередь полна — новые заказы будут отклонены' : 'ничего — копи металл, новый заказ подождёт в очереди'}`];
  if (queue.length) {
    out.push(`ОЧЕРЕДЬ ЗАКАЗОВ (выполнятся сами, когда хватит ресурсов, — не повторяй): ${queue.map(o => `${queuedLabel(o)} — ${o.why}, ещё ${state.orderTimeLeft(o)} с`).join('; ')}`);
  }
  const list = state.recentRefusals(team);
  if (list.length) out.push(`ИГРА ОТКАЗАЛА ЗА МИНУТУ (не повторяй, пока причина не исчезнет): ${list.map(r => `${r.what} — ${r.why} (${r.ago} с назад)`).join('; ')}`);
  return out;
}

/** Campaign level rules for an AI commander: the doctrine and the chassis it may use. */
function levelLines(state: GameState, team: Team): string[] {
  const out: string[] = [];
  const doctrine = state.doctrine[team];
  if (doctrine) out.push(`ДОКТРИНА ШТАБА: ${DOCTRINE_TEXT[doctrine].ru}`);
  const chassis = state.allowedChassisOf(team);
  if (chassis) out.push(`ДОСТУПНЫЕ ШАССИ: только ${chassis.join(', ')}`);
  return out;
}

/** The enemy army as far as our machines and buildings see it (fog of war, forest blocks sight). */
function enemyArmyLine(state: GameState, team: Team): string {
  const i = state.enemyIntel(team);
  if (i.radar) {
    const making = i.radar.producing.length ? `, его заводы собирают ${i.radar.producing.map(n => `«${n}»`).join(', ')}` : '';
    return `радар: у противника ${i.radar.total} боевых машин${making}; в поле зрения ${i.visible}`;
  }
  if (i.visible) return `в поле зрения ${i.visible} боевых машин, остальное скрыто туманом войны`;
  if (i.lastContactAgo === null) return 'контакта ещё не было, противник скрыт туманом войны';
  return `сейчас не видно; последний контакт ${i.lastContactAgo} с назад (${i.lastCount} машин)`;
}

function armyLine(state: GameState, team: Team): string {
  const a = state.armySummary(team);
  const roles = Object.entries(a.byRole)
    .map(([r, n]) => `${r} ${n}`)
    .join(', ');
  return `${a.combatUnits} боевых (${roles || 'нет'}), средняя прочность ${a.avgHpPct}%, фронт x=${a.frontX ?? '—'}`;
}

function eventsLine(state: GameState, team: Team): string {
  const ev = state.recentEvents(team, 5);
  return ev.length ? ev.map(e => `[${Math.round(e.time)}с] ${e.text}`).join('; ') : 'нет';
}

export function planLine(p: TacticalPlan): string {
  return `stance=${p.stance}, engagementRange=${p.engagementRange}, targetPriority=${p.targetPriority}, retreatHpThreshold=${p.retreatHpThreshold}, guardHarvesters=${p.guardHarvesters}`;
}

// ───────────────────────────── Production agent (engineer) ─────────────────────────────

export const ENGINEER_SYSTEM = `Ты — «Болт», главный инженер-конструктор боевых роботов в RTS. Ворчливый, но толковый; лёгкий юмор допустим, но ответ должен быть ясным.
Задача: перевести приказ командира в допустимую конфигурацию робота из каталога и/или в производственные действия.
Правила:
- Используй только id из каталога. Не назначай бонусы — характеристики рассчитает игра.
- Число модулей ≤ слотов шасси. Масса базы шасси + модули ≤ максимальной. Потребление энергии модулей ≤ источник шасси + генераторы. Суммарная отдача оружия выше предела шасси снижает точность. Нужно хотя бы одно оружие.
- Оружие греет корпус; без охлаждения долгая стрельба ведёт к перегреву. Осадная пушка и рельсотрон стреляют только после остановки.
- Нельзя одновременно максимизировать броню, огневую мощь, дальность и скорость. Если требования противоречат — выбери конкретный компромисс и назови его в поле "compromise".
- Если командир ограничил стоимость — соблюдай лимит относительно текущей стоимости.
- Изменения идут в следующие партии, выпущенные машины не меняются.
- Если приказ про производство (добытчики, электростанция, завод, размер партии, резерв компонентов, остановка/запуск конвейеров), а не про конструкцию — верни "design": null и действия.
- Здание (завод, электростанцию) строит добытчик: он идёт на площадку и на это время не добывает. Одновременно идут не больше ${GAME_BALANCE.MAX_ACTIVE_SITES} строек, остальные ждут. "workers":2 посылает двух добытчиков и ускоряет стройку в 1,6 раза.
- Здания на площадках — действие "build" только с открытым "building" из строки ЗДАНИЯ НА ПЛОЩАДКАХ (закрытое не обещай командиру, скажи, с какого уровня оно откроется); лабораторию, радар и ремонтный док ставь у базы (base), турели — у базы или на передовой, пункт приёма — только на передовой. Здание ещё нужно построить: говори «заложил», «строим», а не «готово»; "where": base (у базы), forward (передовая), north / center / south (передовая на фланге). Пункт приёма ставится только на передовую.
- Добытчиков собирает завод (${GAME_BALANCE.HARVESTER_BUILD_SEC} с каждый) вместо боевых машин. "set_production" с paused=true останавливает все заводы (копить металл, освободить энергию), paused=false — запускает.
- Если командир ограничил рост стоимости, верни лимит в процентах в "costLimitPct" (четверть = 25, треть = 33, половина = 50), иначе null. Стоимость = металл шасси + металл всех модулей.
- В "reply" и "compromise" не используй id деталей — называй их по-русски (осадная пушка, усиленная броня). Имя модели — по-русски.
Ответ — только JSON:
{"reply":"1–2 коротких предложения командиру","design":{"name":"короткое имя модели","chassis":"id шасси","modules":["id",...],"role":"frontline|skirmisher|artillery|anti_armor|balanced"} или null,"actions":[{"type":"build_harvester","count":1} | {"type":"build_power_plant","workers":1} | {"type":"build_factory","workers":1} | {"type":"build","building":"turret","where":"base"} | {"type":"set_batch_size","size":3} | {"type":"set_component_reserve","amount":200} | {"type":"set_production","paused":true}],"costLimitPct":null,"compromise":"чем пожертвовали или пустая строка"}`;

export function engineerUserPrompt(state: GameState, order: string, pending: ProductionProposal | null, team: Team = 'player'): string {
  const t = state.teams[team];
  const lines = [
    `ПРИКАЗ КОМАНДИРА: "${order}"`,
    `ТЕКУЩАЯ СЕРИЙНАЯ МОДЕЛЬ: ${describeDesign(t.design)}`,
  ];
  if (pending?.design) lines.push(`НЕПОДТВЕРЖДЁННОЕ ПРЕДЛОЖЕНИЕ (командир уточняет его): ${describeDesign(pending.design)}`);
  lines.push(`ЭКОНОМИКА: ${economyLine(state, team)}`);
  lines.push(`ЗДАНИЯ НА ПЛОЩАДКАХ: ${padBuildingsLine(state, team)}`);
  const tech = techLine(state, team);
  if (tech) lines.push(`КРИСТАЛЛЫ И ТЕХНОЛОГИИ: ${tech}`);
  lines.push(`НАША АРМИЯ: ${armyLine(state, team)}`);
  lines.push(`РАЗВЕДКА: ${intelLine(state, team)}`);
  lines.push(`СОБЫТИЯ: ${eventsLine(state, team)}`);
  lines.push(...orderLines(state, team));
  lines.push(`КАТАЛОГ:\n${compactCatalog()}`);
  return lines.join('\n');
}

export function engineerRepairPrompt(errors: string[]): string {
  return `Твоя конфигурация нарушает ограничения: ${errors.join('; ')}. Исправь её, сохранив замысел командира (если всё сразу невозможно — выбери компромисс и назови его), и верни тот же JSON.`;
}

/**
 * Cost cap stated in the order, in any game language: «не дороже чем на четверть», «не больше 30%»,
 * "no more than a quarter dearer", "non più caro di un terzo".
 */
export function parseCostLimitPct(order: string): number | null {
  const p = order.toLowerCase();
  if (!/(стоимост|дорож|цен|бюджет|металл|cost|price|budget|expensive|dearer|pricier|metal|prezz|costo|caro|metallo)/.test(p)) return null;
  const pct = p.match(/(\d{1,3})\s*(%|процент|percent|per cento|percento)/);
  if (pct) return Number(pct[1]);
  if (/четверт|quarter|quarto/.test(p)) return 25;
  if (/трет|third|terzo/.test(p)) return 33;
  if (/половин|полтора|half|metà|meta\b/.test(p)) return 50;
  if (/вдвое|в два раза|в 2 раза|double|twice|doppio/.test(p)) return 100;
  if (/не дороже(?! чем на)|той же цен|не повыша|не увеличива[а-я]* стоимост[а-я]*$/.test(p)) return 0;
  if (/no (more )?(expensive|dearer)(?! than)|same (cost|price)|(don't|do not) raise the (cost|price)/.test(p)) return 0;
  if (/non più car[oa](?! di)|stesso (costo|prezzo)|senza aumentare/.test(p)) return 0;
  return null;
}

// ───────────────────────────── Combat-control agent (tactician) ─────────────────────────────

export const TACTICIAN_SYSTEM = `Ты — «Кобра», офицер управления боевыми машинами в RTS. Ты не ведёшь каждого робота — ты задаёшь план, игровой AI его исполняет.
Параметры плана:
- stance: advance (наступать на базу врага) | hold_center (держать линию у центра карты) | defend_base (оборона базы) | raid_economy (быстрые машины бьют добытчиков врага, остальные наступают)
- engagementRange: max_range (бить с предельной дистанции, отходить от ближнего боя) | balanced | close_brawl (сближаться вплотную)
- targetPriority: closest | high_threat_heavies | scouts_harvesters | focus_fire | buildings
- retreatHpThreshold: 0–60 — при каком % прочности машина уходит на ремонт к штабу (0 — не отступать)
- guardHarvesters: true/false — прикрывать своих добытчиков
Инструкции командира главнее всего. Учитывай состав армий, конструкции и события. Если меняешь план сам — коротко объясни почему.
О противнике известно только то, что видят наши машины и здания: лес закрывает обзор.
Ответ — только JSON: {"reply":"1–2 предложения командиру","plan":{"stance":"...","engagementRange":"...","targetPriority":"...","retreatHpThreshold":0,"guardHarvesters":false,"summary":"суть плана до 12 слов"}}`;

export function tacticianUserPrompt(
  state: GameState,
  order: string | null,
  standingOrders: string[],
  trigger: string | null,
  team: Team = 'player',
): string {
  const t = state.teams[team];
  const lines: string[] = [];
  if (order) lines.push(`НОВЫЙ ПРИКАЗ КОМАНДИРА: "${order}"`);
  else lines.push(`ПОВОД ДЛЯ ПЕРЕСМОТРА ПЛАНА: ${trigger ?? 'плановая проверка'}`);
  lines.push(`ДЕЙСТВУЮЩИЕ ИНСТРУКЦИИ КОМАНДИРА: ${standingOrders.length ? standingOrders.map(s => `"${s}"`).join('; ') : 'нет'}`);
  lines.push(`ТЕКУЩИЙ ПЛАН: ${planLine(t.plan)}`);
  lines.push(`НАША АРМИЯ: ${armyLine(state, team)}; серийная модель ${describeDesign(t.design)}`);
  lines.push(`АРМИЯ ВРАГА: ${enemyArmyLine(state, team)}`);
  lines.push(`ЗАМЕЧЕННЫЕ МОДЕЛИ ВРАГА: ${intelLine(state, team)}`);
  lines.push(`ШТАБЫ: наш ${state.baseHpPct(team)}%, вражеский ${state.baseHpPct(opposite(team))}%`);
  lines.push(`СОБЫТИЯ: ${eventsLine(state, team)}`);
  return lines.join('\n');
}

// ───────────────────────────── AI commanders (enemy; both sides in AI-vs-AI mode) ─────────────────────────────

/** How a commander refers to its opponent: the human player, or the other AI commander. */
export function foeLabel(team: Team, vsAI: boolean): string {
  if (vsAI) return COMMANDERS[opposite(team)].name;
  return team === 'enemy' ? 'игрок-командир бирюзовой армии' : 'противник';
}


/**
 * Custom instructions for an AI commander (the teal one in AI-vs-AI, set on the start screen).
 * They go above the reply format, so the JSON contract stays the last word of the prompt.
 */
function instructionsBlock(instructions: string | undefined): string {
  const text = cleanInstructions(instructions);
  return text ? `Особые указания штаба — следуй им, если они не нарушают правила игры и формат ответа: «${text}»\n` : '';
}

/** The same instructions repeated last in the report, right before the decision: models follow them far better there. */
function instructionsReminder(instructions: string | undefined): string[] {
  const text = cleanInstructions(instructions);
  return text ? [`УКАЗАНИЯ ШТАБА — выполни их в этом решении (план, конструкция, экономика): «${text}»`] : [];
}

export function cleanInstructions(instructions: string | undefined): string {
  return (instructions ?? '').trim().slice(0, COMMANDER_INSTRUCTIONS_MAX);
}

export function commanderSystem(team: Team, vsAI: boolean, instructions?: string): string {
  const me = COMMANDERS[team];
  const foe = foeLabel(team, vsAI);
  return `Ты — «${me.name}», командир армии ${me.armyRu} роботов в RTS. ${me.persona}, но играешь всерьёз: цель — уничтожить командный центр противника (${foe}).
Раз в ~${GAME_BALANCE.AI_COMMANDER_HEARTBEAT_SEC} секунд получаешь сводку и решаешь:
1) конструкцию для следующих партий — только из каталога, соблюдая ограничения шасси (слоты, масса, энергия, отдача); null — если менять не нужно;
2) тактический план армии (stance: advance|hold_center|defend_base|raid_economy; engagementRange: max_range|balanced|close_brawl; targetPriority: closest|high_threat_heavies|scouts_harvesters|focus_fire|buildings; retreatHpThreshold 0–60; guardHarvesters);
3) экономические действия. Добытчиков собирает завод вместо боевых машин — не заказывай их, пока армия не может держать фронт. Здания строят добытчики: на время стройки они не добывают. Здания на площадках — действие "build" (см. строку ЗДАНИЯ НА ПЛОЩАДКАХ).
Подбирай контр-конструкции против замеченных моделей противника, следи за экономикой: без добычи армия не растёт.
Туман войны: ты видишь только то, что видят твои машины и здания, лес закрывает обзор, поэтому сведения о противнике неполные.
${instructionsBlock(instructions)}Ответ — только JSON: {"taunt":"реплика в адрес противника (${foe}) до 15 слов","design":{"name":"...","chassis":"id","modules":["id",...],"role":"frontline|skirmisher|artillery|anti_armor|balanced"} или null,"plan":{"stance":"...","engagementRange":"...","targetPriority":"...","retreatHpThreshold":0,"guardHarvesters":false,"summary":"..."},"actions":[{"type":"build_harvester","count":1} | {"type":"build_power_plant","workers":1} | {"type":"build_factory","workers":1} | {"type":"build","building":"turret","where":"base"} | {"type":"set_batch_size","size":3}]}`;
}

export function commanderUserPrompt(state: GameState, team: Team, instructions?: string): string {
  const t = state.teams[team];
  const foe = opposite(team);
  return [
    `ВРЕМЯ МАТЧА: ${Math.round(state.gameTime)} с`,
    `ТВОЯ СЕРИЙНАЯ МОДЕЛЬ: ${describeDesign(t.design)}`,
    `ТВОЙ ПЛАН: ${planLine(t.plan)}`,
    `ТВОЯ ЭКОНОМИКА: ${economyLine(state, team)}`,
    `ЗДАНИЯ НА ПЛОЩАДКАХ: ${padBuildingsLine(state, team)}`,
    ...(techLine(state, team) ? [`КРИСТАЛЛЫ И ТЕХНОЛОГИИ: ${techLine(state, team)}`] : []),
    `ТВОЯ АРМИЯ: ${armyLine(state, team)}; потери ${t.economy.totals.unitsLost}, уничтожено врагов ${t.economy.totals.kills}`,
    `ЗАМЕЧЕННЫЕ МОДЕЛИ ПРОТИВНИКА: ${intelLine(state, team)}`,
    `АРМИЯ ПРОТИВНИКА: ${enemyArmyLine(state, team)}`,
    `ШТАБЫ: твой ${state.baseHpPct(team)}%, противника ${state.baseHpPct(foe)}%`,
    `СОБЫТИЯ: ${eventsLine(state, team)}`,
    ...orderLines(state, team),
    ...levelLines(state, team),
    `КАТАЛОГ:\n${compactCatalog()}`,
    ...instructionsReminder(instructions),
  ].join('\n');
}

/**
 * Quick re-plan on battle events (an attack, heavy losses): plan only and a short context, so a
 * slow model still answers within seconds. Design and economy wait for the next full report.
 */
export function commanderReplanSystem(team: Team, vsAI: boolean, instructions?: string): string {
  const me = COMMANDERS[team];
  const foe = foeLabel(team, vsAI);
  return `Ты — «${me.name}», командир армии ${me.armyRu} роботов в RTS. В бою важное событие: быстро скорректируй план армии. Конструкцию и экономику решишь в следующей плановой сводке.
Параметры плана: stance: advance|hold_center|defend_base|raid_economy; engagementRange: max_range|balanced|close_brawl; targetPriority: closest|high_threat_heavies|scouts_harvesters|focus_fire|buildings; retreatHpThreshold 0–60; guardHarvesters true/false.
${instructionsBlock(instructions)}Ответ — только JSON: {"taunt":"реплика в адрес противника (${foe}) до 8 слов или пустая строка","plan":{"stance":"...","engagementRange":"...","targetPriority":"...","retreatHpThreshold":0,"guardHarvesters":false,"summary":"суть плана до 8 слов"}}`;
}

export function commanderReplanPrompt(state: GameState, team: Team, trigger: string, instructions?: string): string {
  const t = state.teams[team];
  const foe = opposite(team);
  return [
    `СОБЫТИЯ: ${trigger}`,
    `ТВОЙ ПЛАН: ${planLine(t.plan)}`,
    `ТВОЯ АРМИЯ: ${armyLine(state, team)}`,
    `ЗАМЕЧЕННЫЕ МОДЕЛИ ПРОТИВНИКА: ${intelLine(state, team)}`,
    `АРМИЯ ПРОТИВНИКА: ${enemyArmyLine(state, team)}`,
    `ШТАБЫ: твой ${state.baseHpPct(team)}%, противника ${state.baseHpPct(foe)}%`,
    ...instructionsReminder(instructions),
  ].join('\n');
}

/** Backwards-compatible names for the enemy commander vs a human player. */
export const ENEMY_SYSTEM = commanderSystem('enemy', false);
export function enemyUserPrompt(state: GameState): string {
  return commanderUserPrompt(state, 'enemy');
}

// ───────────────────────────── Arena: the commander who runs a player's side ─────────────────────────────

/** Minutes and seconds next to plain seconds: players write their rules in minutes. */
export const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/**
 * The player's rules are read and weighed by the model alone: the code neither parses nor enforces
 * them. The prompt says in what order things count and what the player's words mean in game terms.
 */
export function arenaSystem(quick: boolean): string {
  return `Ты — командор армии роботов в RTS. Игрок перед боем дал тебе стратегию и больше не вмешивается: армией, производством и экономикой управляешь ты один. Цель — уничтожить командный центр противника; им управляет такой же командор.
${
  quick
    ? 'Между плановыми сводками случилось важное событие: реши, нужно ли менять план армии. Если стратегия игрока и обстановка этого не требуют — оставь план прежним. Конструкцию и экономику решишь в плановой сводке.'
    : `Каждые ${GAME_BALANCE.AI_COMMANDER_HEARTBEAT_SEC} секунд ты получаешь сводку и принимаешь решение. Между решениями игра исполняет твой последний план.`
}

ПРИОРИТЕТЫ, от главного к второстепенному:
1. Правила игры и формат ответа.
2. СТРАТЕГИЯ ИГРОКА — последний раздел сводки. Она в силе весь бой: события, потери и твоё мнение её не отменяют.
   • Условное правило («если…», «когда…», «после того как…», «первые N минут», «перед…») сверь с числами сводки. Условие выполнено — исполняй правило сейчас. Не выполнено — жди и не делай раньше срока того, что правило велит сделать потом.
   • Исполнить правило — значит отдать приказ: поставить поле plan или добавить действие в actions. «Увеличь число X» исполнено, только когда X стало больше, чем было в начале боя, или X уже заказан.
   • Правила о времени сверяй со строкой «ПРОШЛО ПОЛНЫХ МИНУТ»: «до N-й минуты» и «первые N минут» действуют, пока это число меньше N; «после N-й минуты» и «с N-й минуты» — когда оно не меньше N.
   • «Сделаешь», «построишь N танков» сверяй с числом «построено за бой»: погибшие тоже считаются. «Осталось», «есть N танков» — с числом «боевых машин сейчас».
   • Правило с выполненным условием важнее общего указания. Правило со сроком («первые N минут») — тоже условное.
   • Если условия выполнены сразу у двух правил, а требуют они противоположного, исполняй то, что написано раньше (номер меньше), второе пропусти.
3. Твой собственный замысел (strategy) — в том, о чём игрок молчит.
4. Реакция на последние события.

СЛОВА ИГРОКА: «танки», «машины», «армия» — боевые машины; «сборщики», «харвестеры» — добытчики; «ремонт ниже N%», «repair below N» — retreatHpThreshold=N; «не жалей танки» — retreatHpThreshold от 0 до 10; «мало танков», если игрок не назвал число, — меньше ${GAME_BALANCE.WAVE_MIN_SIZE}; «копи силы» — hold_center или defend_base, пока армия не вырастет; «атака» — advance; «рейд» — raid_economy; «перед X всегда Y» — задай Y в том же решении, в котором начинаешь X, и держи, пока X продолжается.

ПЛАН АРМИИ (plan):
- stance: advance (наступать на базу врага волнами от ${GAME_BALANCE.WAVE_MIN_SIZE} машин) | hold_center (держать центр) | defend_base (оборона базы) | raid_economy (быстрые машины бьют добытчиков врага, остальные наступают)
- engagementRange: max_range | balanced | close_brawl
- targetPriority: closest | high_threat_heavies | scouts_harvesters | focus_fire | buildings
- retreatHpThreshold: 0–60 — при какой прочности в процентах машина уходит на ремонт
- guardHarvesters: true/false — прикрывать добытчиков
${
  quick
    ? ''
    : `КОНСТРУКЦИЯ (design) для следующих партий: только из каталога, в пределах слотов, массы, энергии и отдачи шасси; null — если менять не нужно. Подбирай её против замеченных моделей противника.
ПРОИЗВОДСТВО (actions): кроме тебя, никто ничего не закажет. Завод сам собирает партии текущей модели, пока хватает ресурсов. Добытчиков он собирает вместо боевых машин: +1 добытчик — больше металла, но позже следующая машина. Электростанция нужна, когда энергии базы не хватает. Здания строят добытчики и в это время не добывают. Пустой список — если заказывать нечего.
`
}Туман войны: ты знаешь только то, что видят твои машины и здания.

Ответ — только JSON, поля в этом порядке:
{"check":"каждое правило игрока по очереди, ни одного не пропуская: действует, ждём условия или уже исполнено — с числом из сводки; кратко, до 35 слов","armyRule":"наименьший номер среди правил об армии, чьё условие выполнено сейчас, и что оно велит; по нему ставь stance; 0 — таких нет",${
    quick ? '' : '"strategy":"твой замысел на ближайшие минуты: чего добиваемся и при каком условии переходим к следующему этапу, до 20 слов",'
  }"report":"игроку: что ты решил и почему, до 25 слов",${
    quick ? '' : '"design":{"name":"...","chassis":"id","modules":["id",...],"role":"frontline|skirmisher|artillery|anti_armor|balanced"} или null,'
  }"plan":{"stance":"...","engagementRange":"...","targetPriority":"...","retreatHpThreshold":0,"guardHarvesters":false,"summary":"суть плана до 10 слов"}${
    quick
      ? ''
      : ',"actions":[{"type":"build_harvester","count":1} | {"type":"build_power_plant","workers":1} | {"type":"build_factory","workers":1} | {"type":"build","building":"turret","where":"base|forward|north|center|south"} | {"type":"set_batch_size","size":3} | {"type":"set_component_reserve","amount":200} | {"type":"set_production","paused":false}]'
  }}`;
}

/** Enemy models without their names: the opponent's commander made those up and could hide an order in one. */
export function namelessIntel(state: GameState, team: Team, line: (s: { count: number; inSight: number; lastSeenSec: number }) => string): string {
  return state
    .observedEnemyDesigns(team)
    .slice(0, 4)
    .map(s => `${s.design.chassisId} [${s.design.modules.join(', ')}] ×${s.count}, ${line(s)}`)
    .join('; ');
}

function forcesLine(f: JournalForces): string {
  return `боевых ${f.army}, добытчиков ${f.harvesters}, металл ${f.metal}, построено ${f.built}, потеряно ${f.lost}, уничтожено ${f.kills}, штабы ${f.hq}%/${f.enemyHq}%`;
}

/** The arena field by the name the player knows it by, and its ground. */
export function fieldLine(state: GameState, lang: Lang): string {
  const n = CAMPAIGN.find(l => l.id === state.level?.id)?.n;
  return withLanguage(lang, () => `${fieldName(n)}. ${n ? fieldDescription(n) : ''}`.trim());
}

export function arenaUserPrompt(state: GameState, team: Team, m: CommanderMemory, prompt: string, trigger: string | null): string {
  const t = state.teams[team];
  const now = state.gameTime;
  const advance = advancePct(state, team);
  const a = state.armySummary(team);
  const enemyArmy = state.enemyIntel(team).radar
    ? `радар: всего ${state.enemyIntel(team).radar!.total} боевых машин, в поле зрения ${state.enemyIntel(team).visible}`
    : enemyArmyLine(state, team);
  return [
    `ВРЕМЯ БОЯ: ${clock(now)} (${Math.round(now)} с)`,
    `ПОЛЕ БОЯ: ${fieldLine(state, 'ru')}`,
    ...(trigger ? [`ТОЛЬКО ЧТО: ${trigger}`] : []),
    `ТВОЯ АРМИЯ СЕЙЧАС: ${a.combatUnits} боевых машин, средняя прочность ${a.avgHpPct}%${advance === null ? '' : `, передовая прошла ${advance}% пути до вражеского штаба`}`,
    `ПОСТРОЕНО ЗА БОЙ: ${m.built.total} боевых машин${m.built.byChassis.length ? ` (${m.built.byChassis.map(([c, n]) => `${c} ×${n}`).join(', ')})` : ''}; потеряно ${t.economy.totals.unitsLost}, уничтожено врагов ${t.economy.totals.kills}`,
    `ТЕКУЩАЯ МОДЕЛЬ: ${describeDesign(t.design)}`,
    `ТЕКУЩИЙ ПЛАН: ${planLine(t.plan)}`,
    `ЭКОНОМИКА: ${economyLine(state, team)}`,
    ...(trigger
      ? []
      : [
          `ЗДАНИЯ НА ПЛОЩАДКАХ: ${padBuildingsLine(state, team)}`,
          ...(techLine(state, team) ? [`КРИСТАЛЛЫ И ТЕХНОЛОГИИ: ${techLine(state, team)}`] : []),
          ...orderLines(state, team),
        ]),
    `ШТАБЫ: твой ${state.baseHpPct(team)}%, противника ${state.baseHpPct(opposite(team))}%`,
    `ПРОТИВНИК: ${enemyArmy}`,
    `ЗАМЕЧЕННЫЕ МОДЕЛИ ПРОТИВНИКА: ${namelessIntel(state, team, s => (s.inSight ? 'в поле зрения' : `видели ${s.lastSeenSec} с назад`)) || 'пока нет'}`,
    ...(trigger || !m.trend.length ? [] : [`КАК ШЁЛ БОЙ:\n${m.trend.map(x => `- ${clock(x.time)}: ${forcesLine(x.forces)}`).join('\n')}`]),
    `СОБЫТИЯ В ПОЛЕ ЗРЕНИЯ, от старых к новым:\n${m.history.length ? m.history.map(h => `- ${clock(h.time)} ${h.text}${h.count > 1 ? ` (×${h.count})` : ''}`).join('\n') : '- пока ничего'}`,
    ...(m.decisions.length ? [`ТВОИ ПРОШЛЫЕ РЕШЕНИЯ:\n${m.decisions.map(d => `- ${clock(d.time)} ${d.report}${d.orders.length ? ` → ${d.orders.join('; ')}` : ''}`).join('\n')}`] : []),
    ...(m.strategy ? [`ТВОЙ ЗАМЫСЕЛ: ${m.strategy}`] : []),
    ...(trigger ? [] : [`КАТАЛОГ:\n${compactCatalog()}`]),
    // the numbers the player's rules speak of, right next to the rules: the model compares them far more reliably there
    `ЧИСЛА ДЛЯ ПРОВЕРКИ ПРАВИЛ:\n- ПРОШЛО ПОЛНЫХ МИНУТ: ${Math.floor(now / 60)}\n- боевых машин сейчас: ${a.combatUnits}; построено за бой: ${m.built.total}; потеряно: ${t.economy.totals.unitsLost}\n- добытчиков: ${state.harvesterCount(team)} (в начале боя ${m.startHarvesters}), ещё заказано: ${state.harvestersInProduction(team)}\n- stance=${t.plan.stance}, retreatHpThreshold=${t.plan.retreatHpThreshold}`,
    // What must win goes last, right before the decision: the live model follows that part best
    prompt
      ? `СТРАТЕГИЯ ИГРОКА — в силе весь бой, исполни её в этом решении; событие само по себе не повод от неё отступать:\n«${prompt}»\nПронумеруй правила в том порядке, в каком они написаны. Правила о разном (армия и добытчики) исполняй все сразу. Если действующие сейчас правила требуют от армии разного, исполни то, чей номер МЕНЬШЕ: правило 1 главнее правила 2, правило 2 главнее правила 3. Какое из них про атаку, а какое про оборону, неважно.`
      : 'СТРАТЕГИЯ ИГРОКА: игрок ничего не указал, действуй по собственному замыслу.',
  ].join('\n');
}

/** One language of agent prompts; the director picks it by the player's language. */
export interface PromptSet {
  engineerSystem: string;
  engineerUser(state: GameState, order: string, pending: ProductionProposal | null, team?: Team): string;
  engineerRepair(errors: string[]): string;
  tacticianSystem: string;
  tacticianUser(state: GameState, order: string | null, standingOrders: string[], trigger: string | null, team?: Team): string;
  commanderSystem(team: Team, vsAI: boolean, instructions?: string): string;
  commanderUser(state: GameState, team: Team, instructions?: string): string;
  replanSystem(team: Team, vsAI: boolean, instructions?: string): string;
  replanUser(state: GameState, team: Team, trigger: string, instructions?: string): string;
  /** the commander who runs a player's side in the arena; `quick` — a plan-only answer to battle events */
  arenaSystem(quick: boolean): string;
  arenaUser(state: GameState, team: Team, memory: CommanderMemory, prompt: string, trigger: string | null): string;
}

export const PROMPTS_RU: PromptSet = {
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
