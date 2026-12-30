import React from 'react';
import { Flag, Lock, Map } from 'lucide-react';
import { GameClient } from '../game/GameClient';
import { cx, formatTime } from './ui';
import { t } from '../../shared/i18n';
import { CAMPAIGN, ENDLESS_FROM, levelConfig } from '../../shared/config/levels';
import { enemyEdge, levelDescription, levelName } from '../game/levelText';

/** Campaign ladder: open levels can be replayed, the next locked one shows what it takes. With `mapOnly` a level only chooses the map. */
export const LevelPicker: React.FC<{ ctrl: GameClient; mapOnly?: boolean }> = ({ ctrl, mapOnly = false }) => {
  const { unlocked, best } = ctrl.profile?.campaign ?? { unlocked: 1, best: {} as Record<number, number> };
  const selected = levelConfig(ctrl.selectedLevel);
  const endless = unlocked >= ENDLESS_FROM;
  const chip = (n: number, label: string) => {
    const locked = n > unlocked;
    const active = n === ctrl.selectedLevel || (n >= ENDLESS_FROM && ctrl.selectedLevel >= ENDLESS_FROM);
    return (
      <button
        key={n}
        type="button"
        disabled={locked}
        onClick={() => ctrl.selectLevel(n)}
        title={locked ? t('campaign.locked', { n: n - 1 }) : levelName(levelConfig(n))}
        className={cx(
          'min-w-[34px] px-2 py-1 rounded-md text-xs font-heading font-bold tabular-nums flex items-center justify-center gap-1 border transition phone:min-w-[40px] phone:min-h-[40px] phone:text-sm',
          active ? 'bg-teal-600 border-teal-300/60 text-white' : locked ? 'bg-slate-900/60 border-white/5 text-slate-500 cursor-not-allowed' : 'bg-slate-800 border-white/10 text-slate-200 hover:bg-slate-700',
        )}
      >
        {locked ? <Lock className="w-3 h-3" /> : null}
        {label}
      </button>
    );
  };
  return (
    <div className={cx('rounded-lg bg-slate-800/50 border border-white/10 p-2.5')}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="flex items-center gap-1 text-[11px] uppercase tracking-[0.15em] font-bold text-teal-300 mr-1">
          {mapOnly ? <Map className="w-3.5 h-3.5" /> : <Flag className="w-3.5 h-3.5" />} {t(mapOnly ? 'home.ai.map' : 'home.campaign.levels')}
        </span>
        {CAMPAIGN.map(l => chip(l.n, String(l.n)))}
        {endless && chip(unlocked, t('campaign.endlessChip', { n: ctrl.selectedLevel >= ENDLESS_FROM ? ctrl.selectedLevel : unlocked }))}
      </div>
      <div className="mt-2 text-xs">
        <div className="font-semibold text-slate-100">
          {t('campaign.level', { n: selected.n })} · {levelName(selected)}
          {!mapOnly && best[selected.n] ? <span className="ml-2 font-normal text-amber-300">{t('campaign.best', { time: formatTime(best[selected.n]) })}</span> : null}
        </div>
        {!mapOnly && <div className="text-slate-300 mt-0.5 leading-snug">{levelDescription(selected)}</div>}
        <div className={cx('text-[11px] mt-0.5 leading-snug', mapOnly ? 'text-slate-400' : 'text-orange-200/90')}>{mapOnly ? t('campaign.spectatorNote') : enemyEdge(selected)}</div>
      </div>
    </div>
  );
};
