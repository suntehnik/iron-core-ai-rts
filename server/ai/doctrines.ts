import { Doctrine } from '../../shared/config/levels';

/** Doctrine line for the enemy general's report, in the prompt language. */
export const DOCTRINE_TEXT: Record<Doctrine, { ru: string; en: string }> = {
  balanced: {
    ru: 'играй сбалансированно: держи центр и наступай, когда армия сильнее',
    en: 'play a balanced game: hold the centre and push when your army is stronger',
  },
  defensive: {
    ru: 'твоя база прикрыта лесом: обороняйся, копи армию и контратакуй, когда противник выдохнется',
    en: 'your base is behind a forest wall: defend, build up and counter-attack once the enemy is spent',
  },
  aggressive: {
    ru: 'атакуй рано и постоянно, не давай противнику развернуть экономику',
    en: 'attack early and keep attacking, do not let the enemy grow its economy',
  },
};
