import { afterEach, describe, expect, it, vi } from 'vitest';
import { FC, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentConsole } from '../src/components/AgentConsole';
import { BattleJournal } from '../src/components/BattleJournal';
import { CommanderPanel } from '../src/components/CommanderPanel';
import { BriefingOverlay } from '../src/components/BriefingOverlay';
import { CoinPanel } from '../src/components/CoinPanel';
import { EventFeed } from '../src/components/EventFeed';
import { InterceptPanel, Notices } from '../src/components/InterceptPanel';
import { Minimap } from '../src/components/Minimap';
import { ProductionPanel } from '../src/components/ProductionPanel';
import { SettingsModal } from '../src/components/SettingsModal';
import { SpectatorPanel } from '../src/components/SpectatorPanel';
import { TacticalPanel } from '../src/components/TacticalPanel';
import { TopBar } from '../src/components/TopBar';
import { TrialPanel } from '../src/components/TrialPanel';
import { VictoryModal } from '../src/components/VictoryModal';
import { GameMenu } from '../src/components/GameMenu';
import { ArenaPanel } from '../src/components/ArenaPanel';
import { ConnectionScreen } from '../src/components/ConnectionScreen';
import { GameClient } from '../src/game/GameClient';
import { LANG_LABEL, setLanguage } from '../shared/i18n';
import { Table } from './harness';

const noop = () => {};

/** Every HUD panel of a match that has been running for a while, as static HTML. */
function renderHud(ctrl: GameClient): Record<string, string> {
  const panels: Record<string, [FC<never>, object]> = {
    GameMenu: [GameMenu, { ctrl, onSettings: noop, onCoins: noop }],
    TopBar: [TopBar, { ctrl }],
    ...Object.fromEntries((['home', 'campaign', 'arena', 'ai'] as const).map(initial => [`BriefingOverlay ${initial}`, [BriefingOverlay, { ctrl, onOpenSettings: noop, initial }] as [FC<never>, object]])),
    SettingsModal: [SettingsModal, { ctrl, onClose: noop }],
    CoinPanel: [CoinPanel, { ctrl }],
    ProductionPanel: [ProductionPanel, { ctrl }],
    TacticalPanel: [TacticalPanel, { ctrl }],
    AgentConsole: [AgentConsole, { ctrl }],
    TrialPanel: [TrialPanel, { ctrl }],
    ...(ctrl.mode === 'spectator' ? { SpectatorPanel: [SpectatorPanel, { ctrl }] as [FC<never>, object] } : {}),
    ...(ctrl.mode === 'arena' ? { CommanderPanel: [CommanderPanel, { ctrl }] as [FC<never>, object], BattleJournal: [BattleJournal, { entries: ctrl.view!.journal! }] as [FC<never>, object] } : {}),
    ArenaPanel: [ArenaPanel, { ctrl, compact: false }],
    ConnectionScreen: [ConnectionScreen, { ctrl }],
    InterceptPanel: [InterceptPanel, { ctrl }],
    Notices: [Notices, { ctrl }],
    EventFeed: [EventFeed, { ctrl }],
    Minimap: [Minimap, { ctrl, version: 0 }],
    VictoryModal: [VictoryModal, { ctrl }],
  };
  return Object.fromEntries(Object.entries(panels).map(([name, [C, props]]) => [name, renderToStaticMarkup(createElement(C, props as never))]));
}

afterEach(() => {
  setLanguage('ru');
  vi.unstubAllGlobals();
});

/** A match in this mode that has run for a while and is over. */
async function finished(mode: 'human' | 'spectator' | 'arena', lang: 'ru' | 'en' | 'it') {
  setLanguage(lang);
  const table = new Table();
  const ctrl = await table.join();
  if (mode === 'arena') {
    const rival = await table.join();
    ctrl.findOpponent();
    rival.findOpponent();
  } else ctrl.start(mode);
  table.run(90);
  const { state } = table.match(ctrl);
  if (!state.gameOver) state.getHQ('enemy')!.hp = 0;
  table.run(1);
  expect(ctrl.view!.result).not.toBeNull();
  return { table, ctrl };
}

describe('HUD text', () => {
  for (const lang of ['en', 'it'] as const) {
    for (const mode of ['human', 'spectator', 'arena'] as const) {
      it(`${lang}, ${mode}: no Russian left on screen`, async () => {
        const { ctrl } = await finished(mode, lang);
        const leftovers = Object.entries(renderHud(ctrl))
          .map(([name, html]) => [name, html.replaceAll(LANG_LABEL.ru, '').match(/[а-яё][^<]*/gi)] as const)
          .filter(([, found]) => found)
          .map(([name, found]) => `${name}: ${found!.slice(0, 3).join(' | ')}`);
        expect(leftovers).toEqual([]);
      });
    }
  }

  for (const mode of ['human', 'spectator', 'arena'] as const) {
    it(`${mode}: neither the screen nor the wire tells how the agents work`, async () => {
      const { table, ctrl } = await finished(mode, 'en');
      const told = /\bLLM\b|language model|\btokens?\b|latency|\bAPI\b|openrouter|qwen|heuristic|"source":"(llm|fallback)"/i;
      for (const [name, html] of Object.entries(renderHud(ctrl))) expect(`${name}: ${html}`).not.toMatch(told);
      const later = table.received(ctrl).filter(m => !m.startsWith('{"t":"welcome"'));
      expect(later.find(m => told.test(m))).toBeUndefined();
    });
  }
});
