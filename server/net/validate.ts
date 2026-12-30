import { COIN_PACKS, COINS } from '../../shared/config/coins';
import { ARENA_FIELDS } from '../../shared/config/arenaFields';
import { LANGS } from '../../shared/i18n';
import { PRIORITIES, RANGES, STANCES } from '../../shared/labels';
import { ARENA_PROMPT_MAX, ClientMessage, COMMANDER_INSTRUCTIONS_MAX, EconomyAction, NICKNAME_MAX, ORDER_MAX, PlanPatch, PlayerSettings, ROOM_CODE_LENGTH } from '../../shared/protocol';
import { PadBuildingType } from '../../shared/types/game';
import { PAD_BUILDINGS } from '../../shared/config/balance';

/**
 * Nothing a browser sends is trusted: a message is rebuilt field by field from checked values, and
 * anything unknown is dropped. null — the message is not valid.
 */
type Raw = Record<string, unknown>;

/** The campaign goes on for ever; an account's own progress is the real limit. */
export const MAX_LEVEL = 999;

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T>(v: unknown, list: readonly T[]): v is T => list.includes(v as T);
const num = (v: unknown, min: number, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : null);
const int = (v: unknown, min: number, max: number): number | null => {
  const n = num(v, min, max);
  return n === null ? null : Math.round(n);
};
const text = (v: unknown, max: number): string | null => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : null);
const id = (v: unknown): string | null => (typeof v === 'string' && /^[\w:-]{1,64}$/.test(v) ? v : null);
const level = (v: unknown) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_LEVEL ? (v as number) : null);

export function cleanNickname(v: unknown): string | null {
  const name = text(v, 64)?.replace(/ +/g, ' ');
  return name && name.length >= 2 && name.length <= NICKNAME_MAX && /^[\p{L}\p{N} _-]+$/u.test(name) ? name : null;
}

function campaign(v: unknown): { unlocked: number; best: Record<number, number> } | undefined {
  if (!isObject(v)) return undefined;
  const unlocked = int(v.unlocked, 1, MAX_LEVEL);
  if (unlocked === null) return undefined;
  const best: Record<number, number> = {};
  if (isObject(v.best)) {
    for (const [k, sec] of Object.entries(v.best).slice(0, MAX_LEVEL)) {
      const n = level(Number(k));
      const s = num(sec, 1, 86_400);
      if (n !== null && s !== null) best[n] = s;
    }
  }
  return { unlocked, best };
}

function plan(v: unknown): PlanPatch | null {
  if (!isObject(v)) return null;
  const out: PlanPatch = {};
  if (oneOf(v.stance, STANCES)) out.stance = v.stance;
  if (oneOf(v.engagementRange, RANGES)) out.engagementRange = v.engagementRange;
  if (oneOf(v.targetPriority, PRIORITIES)) out.targetPriority = v.targetPriority;
  const retreat = num(v.retreatHpThreshold, 0, 90);
  if (retreat !== null) out.retreatHpThreshold = retreat;
  if (typeof v.guardHarvesters === 'boolean') out.guardHarvesters = v.guardHarvesters;
  return Object.keys(out).length ? out : null;
}

function economy(v: unknown): EconomyAction | null {
  if (!isObject(v)) return null;
  switch (v.type) {
    case 'build_harvester': {
      const count = int(v.count, 1, 8);
      return count === null ? null : { type: v.type, count };
    }
    case 'build_power_plant':
    case 'build_factory':
      return { type: v.type };
    case 'build':
      return oneOf(v.building, Object.keys(PAD_BUILDINGS) as PadBuildingType[]) ? { type: 'build', building: v.building, ...(oneOf(v.where, ['base', 'forward', 'north', 'center', 'south'] as const) ? { where: v.where } : {}) } : null;
    case 'set_batch_size': {
      const size = int(v.size, 1, 20);
      return size === null ? null : { type: v.type, size };
    }
    case 'set_crystal_reserve': {
      const amount = int(v.amount, 0, 1000);
      return amount === null ? null : { type: v.type, amount };
    }
    case 'set_production':
      return typeof v.paused === 'boolean' ? { type: v.type, paused: v.paused } : null;
    default:
      return null;
  }
}

function settings(v: unknown): Partial<PlayerSettings> | null {
  if (!isObject(v)) return null;
  const out: Partial<PlayerSettings> = {};
  if (typeof v.autonomousTactics === 'boolean') out.autonomousTactics = v.autonomousTactics;
  if (typeof v.autoSpeakResponse === 'boolean') out.autoSpeakResponse = v.autoSpeakResponse;
  const limit = int(v.matchCoinLimit, 1, COINS.MAX_MATCH_LIMIT);
  if (limit !== null) out.matchCoinLimit = limit;
  return Object.keys(out).length ? out : null;
}

const instructions = (v: unknown): string | undefined => text(v, COMMANDER_INSTRUCTIONS_MAX) || undefined;
/** The arena prompt keeps its line breaks: players write rules as a list. */
const arenaPrompt = (v: unknown): string | undefined =>
  typeof v === 'string'
    ? v
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, ARENA_PROMPT_MAX) || undefined
    : undefined;

export function parseClientMessage(data: string): ClientMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isObject(m)) return null;
  switch (m.t) {
    case 'hello': {
      if (typeof m.version !== 'number' || !oneOf(m.lang, LANGS)) return null;
      const token = typeof m.token === 'string' && /^[\w-]{16,64}$/.test(m.token) ? m.token : undefined;
      return { t: 'hello', version: m.version, token, lang: m.lang, speech: m.speech === true, campaign: campaign(m.campaign) };
    }
    case 'lang':
      return oneOf(m.lang, LANGS) ? { t: 'lang', lang: m.lang } : null;
    case 'level': {
      const n = level(m.level);
      return n === null ? null : { t: 'level', level: n };
    }
    case 'start': {
      const n = level(m.level);
      if (n === null || !oneOf(m.mode, ['human', 'spectator'] as const)) return null;
      return { t: 'start', mode: m.mode, level: n, instructions: instructions(m.instructions) };
    }
    case 'pause':
      return typeof m.paused === 'boolean' ? { t: 'pause', paused: m.paused } : null;
    case 'timeScale':
      return typeof m.scale === 'number' ? { t: 'timeScale', scale: m.scale } : null;
    case 'order': {
      const order = text(m.text, ORDER_MAX);
      if (!order || !oneOf(m.agent, ['engineer', 'tactician'] as const) || !oneOf(m.input, ['text', 'voice', 'quick'] as const)) return null;
      // the length of a voice order is only a claim of the browser, so it stays within reason
      return { t: 'order', agent: m.agent, text: order, input: m.input, seconds: m.input === 'voice' ? (num(m.seconds, 0.5, 60) ?? 3) : undefined };
    }
    case 'plan': {
      const patch = plan(m.patch);
      return patch && { t: 'plan', patch };
    }
    case 'economy': {
      const action = economy(m.action);
      return action && { t: 'economy', action };
    }
    case 'cancelOrder':
    case 'cancelSite':
    case 'toggleFactory': {
      const target = id(m.id);
      return target ? { t: m.t, id: target } : null;
    }
    case 'settings': {
      const s = settings(m.settings);
      return s && { t: 'settings', settings: s };
    }
    case 'nickname':
      return typeof m.nickname === 'string' ? { t: 'nickname', nickname: m.nickname } : null;
    case 'buy': {
      const purchaseId = id(m.purchaseId);
      const pack = COIN_PACKS.find(p => p.id === m.pack);
      return pack && purchaseId ? { t: 'buy', pack: pack.id, purchaseId } : null;
    }
    case 'join': {
      const code = typeof m.code === 'string' ? m.code.trim().toUpperCase() : '';
      const known = code.length === ROOM_CODE_LENGTH && /^[A-Z0-9]+$/.test(code);
      return { t: 'join', code: known ? code : '', instructions: arenaPrompt(m.instructions) };
    }
    case 'queue':
    case 'room':
      return { t: m.t, instructions: arenaPrompt(m.instructions), field: oneOf(m.field, ARENA_FIELDS) ? m.field : undefined };
    case 'journals':
      return { t: 'journals', before: num(m.before, 0, Number.MAX_SAFE_INTEGER) ?? undefined };
    case 'journal': {
      const battle = id(m.id);
      return battle ? { t: 'journal', id: battle } : null;
    }
    case 'restart':
    case 'leave':
    case 'confirm':
    case 'cancel':
    case 'trial':
    case 'revert':
    case 'leaveLobby':
    case 'surrender':
      return { t: m.t };
    default:
      return null;
  }
}
