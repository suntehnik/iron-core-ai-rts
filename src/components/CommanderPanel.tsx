import React from 'react';
import { Box, Pickaxe, Shield, Users } from 'lucide-react';
import { t } from '../../shared/i18n';
import { GameClient } from '../game/GameClient';
import { Note } from './BattleJournal';
import { CommanderPortrait } from './Portraits';
import { cx } from './ui';

/** Arena: the player's commander at work. There is nothing to press here: the strategy was given before the fight. */
export const CommanderPanel: React.FC<{ ctrl: GameClient }> = ({ ctrl }) => {
  const view = ctrl.view!;
  const c = view.commander!;
  return (
    <div className="spectator-workspace p-3 flex flex-col gap-3 text-[13px] leading-snug text-slate-100">
      <div className="flex items-center gap-2.5">
        <div className={cx('rounded-lg', c.thinking && 'animate-pulse')}>
          <CommanderPortrait team="player" size={40} />
        </div>
        <div>
          <div className="font-heading font-bold">{t('arena.commander')}</div>
          <div className="text-xs text-slate-400 tabular-nums">{c.thinking ? <span className="text-cyan-300">{t('common.thinking')}</span> : t('arena.reviewIn', { n: c.reviewIn })}</div>
        </div>
      </div>
      <div className="rounded-lg bg-slate-800/70 border border-teal-400/25 p-2.5" aria-live="polite">
        {c.report || t('arena.firstDecision')}
      </div>
      <div className="grid grid-cols-4 gap-1 text-xs tabular-nums">
        <Stat icon={<Users className="w-3.5 h-3.5" />} value={view.economy.army} title={t('spec.combat')} />
        <Stat icon={<Pickaxe className="w-3.5 h-3.5" />} value={view.production.harvesters.count} title={t('spec.harvesters')} />
        <Stat icon={<Box className="w-3.5 h-3.5" />} value={view.economy.metal} title={t('spec.metal')} />
        <Stat icon={<Shield className="w-3.5 h-3.5" />} value={`${view.hq.own}%`} title={t('spec.hq')} />
      </div>
      {c.check && <Note label={t('arena.rules')} text={c.check} />}
      {c.strategy && <Note label={t('arena.longPlan')} text={c.strategy} />}
      <div className="border-t border-white/10 pt-2.5">
        <div className="text-xs text-slate-400 mb-1">{t('arena.yourPrompt')}</div>
        <div className="whitespace-pre-line text-teal-100/90">{c.prompt || t('arena.noPrompt')}</div>
      </div>
      <p className="text-xs text-slate-400">{t('arena.handsOff')}</p>
    </div>
  );
};

const Stat: React.FC<{ icon: React.ReactNode; value: React.ReactNode; title: string }> = ({ icon, value, title }) => (
  <div className="flex items-center gap-1.5 rounded-md bg-slate-800/60 px-2 py-1.5" title={title} aria-label={`${title}: ${value}`}>
    <span className="text-slate-400">{icon}</span>
    {value}
  </div>
);
