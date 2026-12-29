import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCostLimitPct } from '../server/ai/prompts';
import { initialDesign } from '../shared/config/balance';
import { CHASSIS_IDS, MODULE_IDS, chassisDescription, chassisName, partDescription, partName } from '../shared/config/catalog';
import { commanderName } from '../shared/config/commanders';
import { GameState } from '../server/engine/GameState';
import { Table } from './harness';
import { Entry, LANGS, Lang, getLanguage, languageFromLocale, setLanguage, t } from '../shared/i18n';
import { enAgents, itAgents, ruAgents } from '../shared/i18n/dict/agents';
import { enArena, itArena, ruArena } from '../shared/i18n/dict/arena';
import { enCatalog, itCatalog, ruCatalog } from '../shared/i18n/dict/catalog';
import { enGame, itGame, ruGame } from '../shared/i18n/dict/game';
import { enHud, itHud, ruHud } from '../shared/i18n/dict/hud';

const DICTS: Record<Lang, Record<string, Entry>> = {
  ru: { ...ruHud, ...ruGame, ...ruAgents, ...ruCatalog, ...ruArena },
  en: { ...enHud, ...enGame, ...enAgents, ...enCatalog, ...enArena },
  it: { ...itHud, ...itGame, ...itAgents, ...itCatalog, ...itArena },
};

const placeholders = (e: Entry) =>
  [...new Set((typeof e === 'string' ? [e] : Object.values(e)).flatMap(s => [...(s ?? '').matchAll(/\{(\w+)\}/g)].map(m => m[1])))].sort();

afterEach(() => {
  setLanguage('ru');
  vi.unstubAllGlobals();
});

describe('dictionaries', () => {
  it('every language has every key, non-empty, with the same placeholders as Russian', () => {
    const problems: string[] = [];
    for (const [key, ru] of Object.entries(DICTS.ru)) {
      for (const lang of ['en', 'it'] as const) {
        const entry = DICTS[lang][key];
        if (entry === undefined) problems.push(`${lang}: missing ${key}`);
        else if (typeof entry === 'string' ? !entry.trim() : !entry.other.trim()) problems.push(`${lang}: empty ${key}`);
        else if (placeholders(entry).join() !== placeholders(ru).join()) problems.push(`${lang}: ${key} has {${placeholders(entry)}} instead of {${placeholders(ru)}}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('every chassis and part has a name and a description in every language', () => {
    for (const lang of LANGS) {
      setLanguage(lang);
      for (const id of CHASSIS_IDS) {
        expect(chassisName(id)).not.toBe(`chassis.${id}`);
        expect(chassisDescription(id)).not.toBe(`chassis.${id}.desc`);
      }
      for (const id of MODULE_IDS) {
        expect(partName(id)).not.toBe(`part.${id}`);
        expect(partDescription(id)).not.toBe(`part.${id}.desc`);
      }
    }
  });

  it('plural forms follow the language rules', () => {
    expect([1, 3, 5].map(count => t('tac.armyCount', { count }))).toEqual(['1 машина', '3 машины', '5 машин']);
    setLanguage('en');
    expect([1, 5].map(count => t('tac.armyCount', { count }))).toEqual(['1 robot', '5 robots']);
    setLanguage('it');
    expect([1, 5].map(count => t('tac.armyCount', { count }))).toEqual(['1 robot', '5 robot']);
  });

  it('the game texts follow the switch', () => {
    setLanguage('it');
    expect(commanderName('player')).toBe('Commodoro Turchese');
    expect(initialDesign('player').name).not.toBe(initialDesign('player').name.replace(/[a-z]/gi, ''));
    expect(new GameState().teams.player.design.name).toBe(initialDesign('player').name);
    setLanguage('en');
    expect(commanderName('enemy')).toBe('General Rusty');
  });
});

describe('language choice', () => {
  it('a device locale maps to a game language, English by default', () => {
    expect(languageFromLocale('ru-RU')).toBe('ru');
    expect(languageFromLocale('it-IT')).toBe('it');
    expect(languageFromLocale('en-GB')).toBe('en');
    expect(languageFromLocale('de-DE')).toBe('en');
    expect(languageFromLocale(undefined)).toBe('en');
  });

  it('on the start screen the switch rebuilds the waiting match and remembers the choice', async () => {
    const box = new Map<string, string>();
    const ctrl = await new Table().join(box);
    const ruName = ctrl.view!.serial.design.name;
    ctrl.setLanguage('en');
    expect(getLanguage()).toBe('en');
    expect(box.get('ironcore_lang')).toBe('en');
    const { name } = ctrl.view!.serial.design;
    expect(name).not.toBe(ruName);
    expect(ctrl.view!.chat).toHaveLength(1);
    expect(ctrl.view!.chat[0].text).toContain(name);
  });

  it('the cost cap is understood in every language', () => {
    expect(parseCostLimitPct('no more than a quarter more expensive')).toBe(25);
    expect(parseCostLimitPct('keep the cost within 30%')).toBe(30);
    expect(parseCostLimitPct('same price, please')).toBe(0);
    expect(parseCostLimitPct('non più caro di un terzo')).toBe(33);
    expect(parseCostLimitPct('costo al massimo 20 per cento in più')).toBe(20);
    expect(parseCostLimitPct('make it faster')).toBeNull();
    expect(parseCostLimitPct('rendilo più veloce')).toBeNull();
  });
});
