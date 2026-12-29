import React from 'react';
import { Box, Pickaxe, Radio, Shield, Users } from 'lucide-react';
import { MODULES_CATALOG, chassisName, partName } from '../../shared/config/catalog';
import { commanderName } from '../../shared/config/commanders';
import { GAME_BALANCE, TEAM_COLORS } from '../../shared/config/balance';
import { GameClient } from '../game/GameClient';
import { Team } from '../../shared/types/game';
import { CommanderPortrait } from './Portraits';
import { cx, useCompactHud } from './ui';
import { t } from '../../shared/i18n';

/**
 * AI-vs-AI mode: both commanders side by side — what they think, build and plan. On a phone it is
 * slimmer.
 */
export const SpectatorPanel: React.FC<{ ctrl: GameClient }> = ({ ctrl }) => {
  const compact = useCompactHud();
  return (
    <div
      className={cx(
        'hud-panel flex flex-col transition-opacity duration-700',
        'spectator-workspace p-2.5 gap-2',
        'pointer-events-auto',
      )}
    >
      <div className="flex items-center justify-between px-0.5">
        <div className="font-heading text-[11px] font-bold uppercase tracking-[0.12em] text-slate-300 flex items-center gap-1.5">
          <Radio className="w-3.5 h-3.5 text-cyan-300" /> {compact ? t('spec.titleShort') : t('spec.title')}
        </div>
        {!compact && (
          <div className="text-[10px] text-slate-400">
            {t('spec.pacing', { beat: GAME_BALANCE.AI_COMMANDER_HEARTBEAT_SEC, cd: GAME_BALANCE.AI_EVENT_REPLAN_COOLDOWN_SEC })}
          </div>
        )}
      </div>
      <div className="grid grid-cols-1 gap-2">
        <CommanderColumn ctrl={ctrl} team="player" compact={compact} />
        <CommanderColumn ctrl={ctrl} team="enemy" compact={compact} />
      </div>
    </div>
  );
};

const CommanderColumn: React.FC<{ ctrl: GameClient; team: Team; compact: boolean }> = ({ ctrl, team, compact }) => {
  const side = ctrl.view!.commanders![team];
  const color = TEAM_COLORS[team];
  const instructions = team === 'player' ? ctrl.allyInstructions : '';
  const hq = side.hqPct;
  const modules = side.design.modules.map(id => MODULES_CATALOG[id]).filter(Boolean);

  return (
    <div className={cx('rounded-xl bg-slate-900/60 border flex flex-col text-[11px]', compact ? 'p-1.5 gap-1' : 'p-2 gap-1.5')} style={{ borderColor: `${color.main}55` }}>
      <div className="flex items-center gap-2">
        <div className={cx('rounded-lg', side.thinking && 'animate-pulse')}>
          <CommanderPortrait team={team} size={compact ? 28 : 36} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-heading font-bold text-[13px] truncate" style={{ color: color.light }}>
            {commanderName(team)}
          </div>
          <div className="text-[10px] text-slate-400 truncate">
            {side.thinking ? <span className="text-cyan-300">{t('common.thinking')}</span> : side.decided ? t('console.online') : t('spec.firstDecision')}
          </div>
        </div>
      </div>

      <div className={cx('rounded-lg bg-slate-800/70 px-2 py-1 text-slate-100 leading-snug', compact ? 'line-clamp-1' : 'min-h-[30px]')}>
        {side.taunt ? `«${side.taunt}»` : <span className="text-slate-500">{t('spec.silent')}</span>}
      </div>
      {instructions && (
        <div className={cx('text-[10px] text-teal-200/90 leading-snug', compact ? 'line-clamp-1' : 'line-clamp-2')} title={instructions}>
          <span className="text-slate-400">{t('spec.orders')}</span>
          {instructions}
        </div>
      )}

      <div className={cx('leading-snug', compact && 'truncate')}>
        <span className="text-slate-400">{t('spec.series')}</span>
        <span className="text-slate-100 font-semibold">{side.design.name}</span>
        <span className="text-slate-400"> · {chassisName(side.design.chassisId)}</span>
        {!compact && (
          <div className="text-[10px] text-slate-400 truncate" title={modules.map(m => partName(m.id)).join(', ')}>
            {modules.map(m => partName(m.id)).join(' · ') || t('spec.noModules')}
          </div>
        )}
      </div>
      <div className={cx('text-[10px] text-slate-300 leading-snug', compact ? 'line-clamp-1' : 'line-clamp-2')} title={side.plan}>
        <span className="text-slate-400">{t('spec.plan')}</span>
        {side.plan}
      </div>

      <div className="grid grid-cols-4 gap-1 text-[10px] tabular-nums">
        <Stat icon={<Users className="w-3 h-3" />} value={side.army} title={t('spec.combat')} />
        <Stat icon={<Pickaxe className="w-3 h-3" />} value={side.harvesters} title={t('spec.harvesters')} />
        <Stat icon={<Box className="w-3 h-3" />} value={side.metal} title={t('spec.metal')} />
        <Stat icon={<Shield className="w-3 h-3" />} value={`${hq}%`} title={t('spec.hq')} />
      </div>
      <div className="h-1.5 rounded-full bg-slate-700 overflow-hidden" title={t('spec.hqPct', { n: hq })}>
        <div className="h-full rounded-full" style={{ width: `${hq}%`, background: color.main }} />
      </div>
      {!compact && (
        <div className="text-[10px] text-slate-400">
          {t('spec.totals', { kills: side.totals.kills, lost: side.totals.lost, built: side.totals.built })}
        </div>
      )}
    </div>
  );
};

const Stat: React.FC<{ icon: React.ReactNode; value: React.ReactNode; title: string }> = ({ icon, value, title }) => (
  <div className="flex items-center gap-1 rounded-md bg-slate-800/60 px-1.5 py-0.5 text-slate-200" title={title}>
    <span className="text-slate-400">{icon}</span>
    {value}
  </div>
);
