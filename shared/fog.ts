/** Cell size (world units) of the fog-of-war grid drawn on screen and on the minimap. */
export const FOG_CELL = 2;

export interface FogGrid {
  cols: number;
  rows: number;
  /** 1 — in sight now, 0 — fogged */
  cells: Uint8Array;
}
