import React from 'react';
import { Map } from 'lucide-react';
import { ARENA_FIELDS, fieldDescription, fieldName } from '../../shared/config/arenaFields';
import { t } from '../../shared/i18n';
import { GameClient } from '../game/GameClient';
import { cx } from './ui';

/** The field of an arena fight: one of the campaign's maps, or any. All of them are open from the start. */
export const FieldPicker: React.FC<{ ctrl: GameClient; compact: boolean }> = ({ ctrl, compact }) => {
  const { arenaField: chosen } = ctrl;
  const disabled = ctrl.lobby.state !== 'idle'; // already sent with the request
  const label = (n: number) => (n ? fieldName(n) : t('arena.field.any'));
  const title = (
    <>
      <Map className="w-3.5 h-3.5" /> {t('arena.field.title')}
    </>
  );
  return (
    <div className="rounded-lg bg-slate-800/60 border border-teal-400/20 p-2">
      {compact ? (
        <label className="flex items-center gap-1.5 text-[11px] font-semibold text-teal-200">
          {title}
          <select
            value={chosen}
            disabled={disabled}
            onChange={e => ctrl.setArenaField(Number(e.target.value))}
            className="ml-auto min-w-0 flex-1 max-w-[220px] rounded-md bg-slate-900 border border-white/10 px-2 py-1 text-xs font-normal text-slate-100 disabled:opacity-60 phone:min-h-[36px]"
          >
            {[0, ...ARENA_FIELDS].map(n => (
              <option key={n} value={n}>
                {label(n)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <div role="group" aria-label={t('arena.field.title')}>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-teal-200">{title}</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {[0, ...ARENA_FIELDS].map(n => (
              <button
                key={n}
                type="button"
                disabled={disabled}
                aria-pressed={n === chosen}
                onClick={() => ctrl.setArenaField(n)}
                className={cx(
                  'rounded-md border px-2.5 py-1.5 text-xs font-semibold transition disabled:opacity-60',
                  n === chosen ? 'bg-teal-600 border-teal-300/60 text-white' : 'bg-slate-800 border-white/10 text-slate-200 hover:bg-slate-700',
                )}
              >
                {label(n)}
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="mt-1.5 text-[11px] leading-snug text-slate-300">{chosen ? fieldDescription(chosen) : t('arena.field.anyText')}</p>
      {!compact && <p className="mt-0.5 text-[10px] leading-snug text-slate-400">{t('arena.field.hint')}</p>}
    </div>
  );
};
