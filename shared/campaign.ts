/** Campaign progress of an account: the furthest open level and the best victory times. */
export interface CampaignProgress {
  /** highest level the player may start (1 at the beginning) */
  unlocked: number;
  /** fastest victory per level, in game seconds */
  best: Record<number, number>;
}

/** A won level opens the next one and may set a new best time. */
export function recordVictory(p: CampaignProgress, level: number, seconds: number): CampaignProgress {
  const prev = p.best[level];
  return {
    unlocked: Math.max(p.unlocked, level + 1),
    best: { ...p.best, [level]: prev ? Math.min(prev, Math.round(seconds)) : Math.round(seconds) },
  };
}
