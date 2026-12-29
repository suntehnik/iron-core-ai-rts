import { randomInt } from 'node:crypto';
import { LevelConfig } from '../../shared/config/levels';

/**
 * The arena battlefield: a new mirrored map every time, so neither side has the better ground. The
 * rules are those of campaign level 5: crystals and most buildings, no laboratory to wait for.
 */
export function arenaLevel(seed: number = randomInt(1, 2 ** 31)): LevelConfig {
  return {
    n: 5,
    id: 'arena',
    map: { id: `arena${seed}`, seed, groves: 6 + (seed % 5), groveSize: [3.5, 6], ridges: 1 + (seed % 3), swamps: seed % 3, symmetric: true },
    enemy: { incomeMul: 1, chassis: ['light_biped', 'medium_tracked', 'heavy_quad'] },
    doctrine: 'balanced',
  };
}
