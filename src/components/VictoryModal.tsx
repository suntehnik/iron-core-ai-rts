import React, { useEffect } from 'react';
import confetti from 'canvas-confetti';
import { ArrowRight, Home, RotateCcw, Skull, Trophy } from 'lucide-react';
import { commanderName } from '../../shared/config/commanders';
import { TEAM_COLORS } from '../../shared/config/balance';
import { GameClient } from '../game/GameClient';
import { Team } from '../../shared/types/game';
import { usePhoneLayout } from './device';
import { ArenaPrompt } from './ArenaPanel';
import { BattleJournal } from './BattleJournal';
import { FieldPicker } from './FieldPicker';
import { CommanderPortrait } from './Portraits';
import { cx, fmtCoins, formatTime } from './ui';
import { MessageKey, t } from '../../shared/i18n';
import { fieldName } from '../../shared/config/arenaFields';
import { levelConfig } from '../../shared/config/levels';
import { levelName } from '../game/levelText';

const ARENA_TEXT: Record<`${'won' | 'lost'}_${'hq' | 'surrender' | 'disconnect'}`, MessageKey> = {
  won_hq: 'arena.wonHq',
  won_surrender: 'arena.wonSurrender',
  won_disconnect: 'arena.wonDisconnect',
  lost_hq: 'arena.lostHq',
  lost_surrender: 'arena.lostSurrender',
  lost_disconnect: 'arena.lostDisconnect',
};

export const VictoryModal: React.FC<{ ctrl: GameClient }> = ({ ctrl }) => {
  const s = ctrl.view!;
  const spectator = ctrl.mode === 'spectator';
  const won = !!s.result?.won;
  const winner: Team = won ? 'player' : 'enemy';
  // Phone in landscape: the trophy beside the title and the stats in two rows, so the buttons stay on screen
  const phone = usePhoneLayout();

  useEffect(() => {
    if (won || spectator) {
      const c = TEAM_COLORS[winner];
      confetti({ particleCount: 140, spread: 80, origin: { y: 0.6 }, colors: [c.main, c.light, '#f2b134', '#efe4cc'] });
    }
  }, [won, spectator, winner]);

  if (spectator) return <SpectatorResult ctrl={ctrl} winner={winner} />;

  const { totals, opponent } = s;
  const arena = ctrl.mode === 'arena';
  const level = s.level === null ? null : levelConfig(s.level);
  const answers = s.coins.services.production.count + s.coins.services.tactical.count;
  const reason = s.result?.reason ?? 'hq';

  return (
    <div className="safe-pad fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className={cx('hud-panel w-full max-h-full overflow-y-auto text-center text-slate-100', phone ? 'max-w-[700px] p-4' : 'max-w-[520px] p-6')}>
        <div className={cx(phone && 'flex items-center gap-4 text-left')}>
          <div className={`${phone ? 'shrink-0' : 'mx-auto'} w-16 h-16 rounded-2xl flex items-center justify-center ${won ? 'bg-amber-400/20 text-amber-300' : 'bg-rose-500/20 text-rose-300'}`}>
            {won ? <Trophy className="w-9 h-9" /> : <Skull className="w-9 h-9" />}
          </div>
          <div>
            <h1 className={cx('font-heading font-bold', phone ? 'text-2xl' : 'text-3xl mt-3')}>{t(won ? 'victory.won' : reason === 'hq' ? 'victory.lost' : 'arena.defeat')}</h1>
            <p className="text-sm text-slate-300 mt-1">
              {opponent ? t(ARENA_TEXT[`${won ? 'won' : 'lost'}_${reason}`], { name: opponent.nickname }) : won ? t('victory.wonText') : t('victory.lostText')}
            </p>
            {arena && ctrl.profile && <p className="text-sm font-semibold mt-1 text-amber-200">{t('arena.record', { w: ctrl.profile.arena.wins, l: ctrl.profile.arena.losses })} · {fieldName(s.field)}</p>}
            {level && (
              <p className={`text-sm font-semibold mt-1 ${won ? 'text-amber-200' : 'text-slate-200'}`}>
                {t(won ? 'victory.levelCleared' : 'victory.levelFailed', { n: level.n, name: levelName(level) })}
              </p>
            )}
          </div>
        </div>
        <div className={cx('grid text-xs', phone ? 'grid-cols-5 gap-1.5 mt-3' : 'grid-cols-3 gap-2 mt-4')}>
          <Stat label={t('stat.matchTime')} value={formatTime(ctrl.gameTime)} />
          <Stat label={t('stat.metal')} value={totals.metal} />
          <Stat label={t('stat.built')} value={totals.built} />
          <Stat label={t('stat.kills')} value={totals.kills} />
          <Stat label={t('stat.lost')} value={totals.lost} />
          <Stat label={t('stat.finalModel')} value={s.serial.design.name} />
          <Stat label={t('stat.orders')} value={answers} />
          <Stat label={t('stat.coins')} value={fmtCoins(s.coins.spent)} />
        </div>
        {arena && (
          <div className="mt-3 text-left">
            <details className="rounded-lg bg-slate-900/50 border border-white/10 px-3 py-2">
              <summary className="cursor-pointer text-xs font-semibold text-teal-200">{t('arena.journal')}</summary>
              <div className="mt-2 max-h-[45vh] overflow-y-auto">
                <BattleJournal entries={s.journal ?? []} newestFirst />
              </div>
            </details>
            <div className="mt-2 flex flex-col gap-2">
              <ArenaPrompt ctrl={ctrl} compact={phone} />
              <FieldPicker ctrl={ctrl} compact />
            </div>
          </div>
        )}
        {level ? (
          won ? (
            <Buttons
              ctrl={ctrl}
              again={t('victory.nextLevel', { n: level.n + 1, name: levelName(levelConfig(level.n + 1)) })}
              icon={<ArrowRight className="w-5 h-5" />}
              onAgain={() => ctrl.nextLevel()}
            />
          ) : (
            <Buttons ctrl={ctrl} again={t('victory.retryLevel')} />
          )
        ) : (
          <Buttons ctrl={ctrl} again={t('arena.again')} onAgain={() => ctrl.findOpponent()} waiting={ctrl.lobby.state === 'queue'} />
        )}
      </div>
    </div>
  );
};

const SpectatorResult: React.FC<{ ctrl: GameClient; winner: Team }> = ({ ctrl, winner }) => {
  const sides = ctrl.view!.commanders!;
  const color = TEAM_COLORS[winner];
  const phone = usePhoneLayout();
  return (
    <div className="safe-pad fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className={cx('hud-panel w-full max-w-[600px] max-h-full overflow-y-auto text-center text-slate-100', phone ? 'p-4' : 'p-6')}>
        <div className={cx(phone && 'flex items-center gap-3 text-left')}>
          <div className={phone ? 'shrink-0' : 'mx-auto w-fit'}>
            <CommanderPortrait team={winner} size={phone ? 48 : 64} />
          </div>
          <div>
            <h1 className={cx('font-heading font-bold', phone ? 'text-2xl' : 'text-3xl mt-2')} style={{ color: color.light }}>
              {t('victory.spectatorWinner', { name: commanderName(winner) })}
            </h1>
            <p className="text-sm text-slate-300 mt-1">
              {t('victory.spectatorText', { time: formatTime(ctrl.gameTime), loser: winner === 'player' ? t('army.orangeGen') : t('army.tealGen') })}
            </p>
          </div>
        </div>
        <table className={cx('w-full text-xs tabular-nums', phone ? 'mt-2' : 'mt-4')}>
          <thead className="text-[10px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="text-left font-semibold pb-1" />
              {(['player', 'enemy'] as Team[]).map(team => (
                <th key={team} className="text-right font-semibold pb-1" style={{ color: TEAM_COLORS[team].light }}>
                  {commanderName(team)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <Row label={t('stat.metal')} v={team => sides[team].totals.metal} />
            <Row label={t('stat.built')} v={team => sides[team].totals.built} />
            <Row label={t('stat.kills')} v={team => sides[team].totals.kills} />
            <Row label={t('stat.lost')} v={team => sides[team].totals.lost} />
            <Row label={t('stat.finalModel')} v={team => sides[team].design.name} />
          </tbody>
        </table>
        <div className="text-[10px] text-slate-400 mt-2">{t('victory.spectatorNote')}</div>
        <Buttons ctrl={ctrl} again={t('victory.againAi')} />
      </div>
    </div>
  );
};

const Row: React.FC<{ label: string; v: (team: Team) => React.ReactNode }> = ({ label, v }) => (
  <tr className="border-t border-white/5">
    <td className="text-left py-1 text-slate-400">{label}</td>
    <td className="text-right py-1 font-semibold truncate max-w-[180px]">{v('player')}</td>
    <td className="text-right py-1 font-semibold truncate max-w-[180px]">{v('enemy')}</td>
  </tr>
);

const Buttons: React.FC<{ ctrl: GameClient; again: string; icon?: React.ReactNode; onAgain?: () => void; waiting?: boolean }> = ({ ctrl, again, icon, onAgain, waiting }) => (
  <div className="mt-5 flex gap-2 phone:mt-3">
    <button
      type="button"
      disabled={waiting}
      onClick={() => (onAgain ? onAgain() : ctrl.restart())}
      className="flex-1 py-3 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-heading font-bold flex items-center justify-center gap-2 disabled:opacity-60"
    >
      {icon ?? <RotateCcw className="w-5 h-5" />} {waiting ? t('arena.searching') : again}
    </button>
    <button
      type="button"
      onClick={() => ctrl.leaveMatch()}
      className="px-4 py-3 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-100 font-semibold flex items-center justify-center gap-2"
    >
      <Home className="w-5 h-5" /> {t('common.toMenu')}
    </button>
  </div>
);

const Stat: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="rounded-lg bg-slate-800/60 border border-white/10 p-2">
    <div className="text-[9px] uppercase tracking-wider text-slate-400">{label}</div>
    <div className="font-heading font-bold text-sm truncate">{value}</div>
  </div>
);
