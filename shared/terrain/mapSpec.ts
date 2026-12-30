/** Parameters of a generated battlefield. The same spec and seed always give the same map. */
export interface MapSpec {
  id: string;
  seed: number;
  /** forest groves per half of the map */
  groves: number;
  /** grove radius range, world units */
  groveSize: [number, number];
  /** rock ridges per half of the map */
  ridges: number;
  /** swamp patches per half of the map */
  swamps: number;
  /** mirror the player's half onto the enemy's (fair maps) */
  symmetric: boolean;
  /** horizontal forest strips across the middle that split it into corridors */
  bands?: { y: number; x0: number; x1: number; thickness: number }[];
  /** radius of a swamp in the middle of the map */
  centerSwamp?: number;
  /**
   * A forest wall across the whole map in front of the enemy base, between x0 and x1, with a single
   * gate centred on gateY (late campaign levels). It is the defender's advantage, unless `mirrored`
   * gives the other base the same wall (the arena).
   */
  fortress?: { x0: number; x1: number; gateY: number; gate: number; mirrored?: boolean };
}
