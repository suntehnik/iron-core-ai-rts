import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../shared/i18n';
import { Table } from './harness';

async function match() {
  const table = new Table();
  const ctrl = await table.join();
  ctrl.start();
  table.run(12);
  return { table, ctrl };
}

afterEach(() => {
  setLanguage('ru');
  vi.unstubAllGlobals();
});

describe('match menu preserves the active match', () => {
  it('pauses without replacing the world, queue, design, proposal, chat or spending', async () => {
    const { table, ctrl } = await match();
    ctrl.sendOrder('Больше брони, меньше скорости');
    await vi.waitFor(() => {
      table.run(0.1);
      expect(ctrl.view!.proposal).not.toBeNull();
    });
    const server = table.match(ctrl);
    ctrl.backToMenu();
    ctrl.backToMenu(); // repeated opening must not overwrite the original running state
    table.run(0.3);
    const before = ctrl.view!;
    const time = server.state.gameTime;
    table.run(10);
    expect(ctrl.menuOpen).toBe(true);
    expect(ctrl.started).toBe(true);
    expect(table.match(ctrl)).toBe(server);
    expect(server.state.gameTime).toBe(time);
    expect(ctrl.view).toEqual(before);
    ctrl.closeMenu();
    table.run(1);
    expect(ctrl.view!.paused).toBe(false);
    expect(server.state.gameTime).toBeGreaterThan(time);
  });

  it('keeps a manually paused match paused after closing the menu', async () => {
    const { table, ctrl } = await match();
    ctrl.togglePause();
    table.run(0.1);
    ctrl.backToMenu();
    ctrl.closeMenu();
    table.run(0.1);
    expect(ctrl.view!.paused).toBe(true);
  });

  it('only explicit restart replaces the match and clears its menu', async () => {
    const { ctrl } = await match();
    const { id } = ctrl.view!;
    ctrl.backToMenu();
    ctrl.restart();
    expect(ctrl.menuOpen).toBe(false);
    expect(ctrl.view!.id).not.toBe(id);
    expect(ctrl.gameTime).toBe(0);
    expect(ctrl.started).toBe(true);
    expect(ctrl.view!.paused).toBe(false);
  });

  it('explicit exit returns to mode selection, which can start a new match', async () => {
    const { ctrl } = await match();
    ctrl.backToMenu();
    ctrl.leaveMatch();
    expect(ctrl.started).toBe(false);
    expect(ctrl.menuOpen).toBe(false);
    expect(ctrl.gameTime).toBe(0);
    ctrl.start('spectator');
    expect(ctrl.started).toBe(true);
    expect(ctrl.mode).toBe('spectator');
  });

  it('does not open a match menu before a match exists', async () => {
    const ctrl = await new Table().join();
    ctrl.backToMenu();
    expect(ctrl.menuOpen).toBe(false);
    expect(ctrl.started).toBe(false);
  });
});
