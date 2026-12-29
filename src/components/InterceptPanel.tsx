import React from 'react';
import { GameClient } from '../game/GameClient';
import { GeneralPortrait } from './Portraits';
import { cx } from './ui';
import { t } from '../../shared/i18n';
import { commanderName } from '../../shared/config/commanders';

/** Intercepted radio of the enemy commander (humour allowed by the brief §7). */
export const InterceptPanel: React.FC<{ ctrl: GameClient }> = ({ ctrl }) => {
  const { intercepts, enemyBrief } = ctrl.view!;
  const last = intercepts.find(i => i.team === 'enemy');
  if (!last) return null;
  return (
    <div className="hud-panel pointer-events-auto w-[300px] p-2 flex gap-2 items-start">
      <GeneralPortrait size={38} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between text-[10px]">
          <span className="font-heading font-bold text-orange-300 tracking-wide">{t('intercept.title', { name: commanderName('enemy').toUpperCase() })}</span>
        </div>
        <div className="text-[11px] text-slate-100 leading-snug mt-0.5">«{last.text}»</div>
        {enemyBrief && (
          <div className="text-[10px] text-slate-400 mt-0.5 truncate" title={enemyBrief.plan}>
            {t('hud.series', { name: enemyBrief.design })} · {enemyBrief.plan}
          </div>
        )}
      </div>
    </div>
  );
};

export const Notices: React.FC<{ ctrl: GameClient }> = ({ ctrl }) => {
  const now = performance.now();
  const list = ctrl.notices.filter(n => now - n.time < (n.tone === 'warn' ? 9000 : 3500)).slice(0, 1);
  if (!list.length) return null;
  return (
    <div className="hud-notices" role="status">
      {list.map(n => (
        <div
          key={n.id}
          className={cx(
            'hud-panel px-3 py-1.5 text-xs max-w-[520px] text-center',
            n.tone === 'warn' ? 'text-amber-100 ring-1 ring-amber-400/60' : 'text-slate-100',
          )}
        >
          {n.text}
        </div>
      ))}
    </div>
  );
};
