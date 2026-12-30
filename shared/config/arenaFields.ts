import { MessageKey, t } from '../i18n';
import { CAMPAIGN } from './levels';

/** Arena fields are the campaign's maps by level number; all are open to everybody. */
export const ARENA_FIELDS: readonly number[] = CAMPAIGN.map(l => l.n);

const idOf = (field: number | null | undefined) => CAMPAIGN.find(l => l.n === field)?.id;

/** "Marsh"; without a field — the random map. */
export function fieldName(field: number | null | undefined): string {
  const id = idOf(field);
  return id ? t(`level.${id}.name` as MessageKey) : t('arena.field.random');
}

/** The ground only: the level's description also tells about the campaign enemy. */
export function fieldDescription(field: number | null | undefined): string {
  const id = idOf(field);
  return id ? t(`arena.field.${id}` as MessageKey) : t('arena.field.randomText');
}
