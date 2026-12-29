import { FOG_CELL, FogGrid } from '../../shared/fog';
import { GAME_BALANCE } from '../../shared/config/balance';
import { MatchView, TickMessage, UnitInfo, UnitTick } from '../../shared/protocol';
import { TerrainGrid } from '../../shared/terrain/TerrainGrid';
import { Projectile, Team, UnitState, VisualEffect } from '../../shared/types/game';

export interface RenderUnit extends UnitInfo {
  x: number;
  y: number;
  facing: number;
  vel: number;
  hp: number;
  state: UnitState;
  target: string;
  sinceShot: number;
  loaded: boolean;
}

export interface RenderShot {
  id: string;
  team: Team;
  kind: Projectile['kind'];
  x: number;
  y: number;
  /** direction of flight on the map */
  angle: number;
  progress: number;
}

export interface RenderEffect {
  type: VisualEffect['type'];
  x: number;
  y: number;
  team: Team | 'neutral';
  size: number;
}

/** What the renderer draws in one frame. */
export interface RenderFrame {
  view: MatchView;
  terrain: TerrainGrid;
  fog: FogGrid | null;
  units: RenderUnit[];
  shots: RenderShot[];
  /** flashes that start in this frame */
  effects: RenderEffect[];
}

/**
 * The picture runs this far behind the newest snapshot (seconds of real time), so between two
 * snapshots there is always something to move towards, even when one comes late.
 */
const DELAY = 0.15;
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const lerpAngle = (a: number, b: number, k: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;

export function decodeBase64(text: string): Uint8Array {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** The field between two server snapshots: positions are smoothed, nothing is calculated or predicted. */
export class World {
  readonly terrain: TerrainGrid;
  private infos = new Map<string, UnitInfo>();
  private ticks: TickMessage[] = [];
  private clock = 0;
  private pendingFx: { time: number; fx: RenderEffect }[] = [];
  private fogKey: string | null = null;
  private fogGrid: FogGrid | null = null;

  constructor(terrain: { cols: number; rows: number; cells: string }) {
    this.terrain = new TerrainGrid(terrain.cols, terrain.rows, decodeBase64(terrain.cells));
  }

  /** Game time of the newest snapshot. */
  get time(): number {
    return this.ticks[this.ticks.length - 1]?.time ?? 0;
  }

  push(tick: TickMessage) {
    for (const u of tick.intro ?? []) this.infos.set(u.id, u);
    if (!this.ticks.length) this.clock = tick.time;
    this.ticks.push(tick);
    if (this.ticks.length > 60) this.ticks.shift();
    for (const [, type, x, y, team, size] of tick.fx) this.pendingFx.push({ time: tick.time, fx: { type, x, y, team, size } });
  }

  /** Machines of the newest snapshot, for the minimap. */
  latest(): { info: UnitInfo; x: number; y: number }[] {
    const tick = this.ticks[this.ticks.length - 1];
    return (tick?.units ?? []).flatMap(([id, x, y]) => {
      const info = this.infos.get(id);
      return info ? [{ info, x, y }] : [];
    });
  }

  fog(view: MatchView): FogGrid | null {
    if (view.fog === this.fogKey) return this.fogGrid;
    this.fogKey = view.fog;
    if (view.fog === null) return (this.fogGrid = null);
    const cols = Math.ceil(GAME_BALANCE.MAP_WIDTH / FOG_CELL);
    const rows = Math.ceil(GAME_BALANCE.MAP_HEIGHT / FOG_CELL);
    const bits = decodeBase64(view.fog);
    const cells = new Uint8Array(cols * rows);
    for (let i = 0; i < cells.length; i++) cells[i] = (bits[i >> 3] >> (i & 7)) & 1;
    return (this.fogGrid = { cols, rows, cells });
  }

  frame(view: MatchView, dt: number): RenderFrame {
    const newest = this.time;
    if (!view.paused) {
      const target = newest - DELAY * view.timeScale;
      const drift = target - this.clock;
      if (Math.abs(drift) > 0.6 * view.timeScale) this.clock = target;
      else this.clock += dt * view.timeScale + drift * Math.min(1, dt * 2);
      this.clock = Math.min(this.clock, newest);
    }
    while (this.ticks.length > 2 && this.ticks[1].time <= this.clock) this.ticks.shift();
    const [a, b] = this.ticks;
    const k = b ? Math.max(0, Math.min(1, (this.clock - a.time) / Math.max(1e-6, b.time - a.time))) : 0;
    const next = new Map<string, UnitTick>(b?.units.map(u => [u[0], u]) ?? []);
    const nextShots = new Map(b?.shots.map(s => [s[0], s]) ?? []);
    const units: RenderUnit[] = [];
    for (const u of a?.units ?? []) {
      const info = this.infos.get(u[0]);
      if (!info) continue;
      const n = next.get(u[0]) ?? u;
      units.push({
        ...info,
        x: lerp(u[1], n[1], k),
        y: lerp(u[2], n[2], k),
        facing: lerpAngle(u[3], n[3], k),
        vel: lerp(u[4], n[4], k),
        hp: n[5],
        state: u[6],
        target: u[7],
        sinceShot: u[8] < 0 ? Infinity : u[8] + (this.clock - a.time),
        loaded: u[9] === 1,
      });
    }
    const shots = (a?.shots ?? []).map(([id, team, kind, fx, fy, tx, ty, x, y, progress]) => {
      const n = nextShots.get(id);
      return {
        id,
        team,
        kind,
        x: n ? lerp(x, n[7], k) : x,
        y: n ? lerp(y, n[8], k) : y,
        angle: Math.atan2(ty - fy, tx - fx),
        progress: n ? lerp(progress, n[9], k) : progress,
      };
    });
    const due = this.pendingFx.filter(e => e.time <= this.clock + 1e-6).map(e => e.fx);
    if (due.length) this.pendingFx = this.pendingFx.filter(e => e.time > this.clock + 1e-6);
    return { view, terrain: this.terrain, fog: this.fog(view), units, shots, effects: due };
  }
}
