import { randomInt } from 'node:crypto';
import { CAMPAIGN, LevelConfig } from '../../shared/config/levels';

/**
 * Width of the gate in the walls. With the campaign's 10 two equal sides behind equal walls wear each other
 * out at the gates: most test fights had no winner after 25 minutes, against one in eight with this one.
 */
const ARENA_GATE = 26;

/**
 * The arena battlefield: the terrain of a campaign level (`field` is its number), or a new random map.
 * It is always a mirror, so neither side has the better ground: a level's wall in front of the enemy base
 * is given to both, with a wider gate, and the last level loses its asymmetry. The rules are those of campaign level 5 on
 * every field: crystals and most buildings, no laboratory to wait for.
 */
export function arenaLevel(field?: number, seed: number = randomInt(1, 2 ** 31)): LevelConfig {
  const level = CAMPAIGN.find(l => l.n === field);
  return {
    n: 5,
    id: level?.id ?? 'arena',
    map: level
      ? { ...level.map, id: `arena_${level.id}`, symmetric: true, ...(level.map.fortress && { fortress: { ...level.map.fortress, gate: ARENA_GATE, mirrored: true } }) }
      : { id: `arena${seed}`, seed, groves: 6 + (seed % 5), groveSize: [3.5, 6], ridges: 1 + (seed % 3), swamps: seed % 3, symmetric: true },
    enemy: { incomeMul: 1, chassis: ['light_biped', 'medium_tracked', 'heavy_quad'] },
    doctrine: 'balanced',
  };
}

/** Both wishes count: one of them if they differ, a random map (undefined) when neither player has one. */
export function agreeOnField(a?: number, b?: number): number | undefined {
  const wishes = [a, b].filter(f => f !== undefined);
  return wishes.length ? wishes[randomInt(wishes.length)] : undefined;
}
