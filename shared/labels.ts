import { EngagementRange, Stance, TargetPriority } from './types/game';
import { MessageKey, t } from './i18n';

export const STANCES: Stance[] = ['advance', 'hold_center', 'defend_base', 'raid_economy'];
export const RANGES: EngagementRange[] = ['max_range', 'balanced', 'close_brawl'];
export const PRIORITIES: TargetPriority[] = ['closest', 'high_threat_heavies', 'scouts_harvesters', 'focus_fire', 'buildings'];

/** Plan labels in the game language: full for summaries and hints, short for the plan chips. */
export const stanceLabel = (k: Stance, short = false) => t(`stance.${k}${short ? '.short' : ''}` as MessageKey);
export const rangeLabel = (k: EngagementRange, short = false) => t(`range.${k}${short ? '.short' : ''}` as MessageKey);
export const priorityLabel = (k: TargetPriority, short = false) => t(`priority.${k}${short ? '.short' : ''}` as MessageKey);
