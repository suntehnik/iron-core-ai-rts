import { Team } from '../types/game';
import { t } from '../i18n';

/** The AI commander's name in the game language. */
export function commanderName(team: Team): string {
  return t(team === 'enemy' ? 'commander.enemy' : 'commander.player');
}
