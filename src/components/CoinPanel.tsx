import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { COINS } from '../../shared/config/coins';
import { t } from '../../shared/i18n';
import { CoinsView } from '../../shared/protocol';
import { GameClient } from '../game/GameClient';
import { CoinShop } from './CoinShop';
import { cx, fmtCoins } from './ui';

const Row: React.FC<{ name: string; hint: string; s: CoinsView['services']['asr'] }> = ({ name, hint, s }) => (
  <tr className="border-t border-white/5">
    <td className="py-1 pr-2">
      <div className="text-slate-100 font-semibold">{name}</div>
      <div className="text-[9px] text-slate-400">{hint}</div>
    </td>
    <td className="text-right tabular-nums">{s.count}</td>
    <td className="text-right tabular-nums text-amber-200 font-semibold">{fmtCoins(s.coins)}</td>
  </tr>
);

/** Coins of this match (brief §10): balance, what the agents' work cost, the limit, and the shop. */
export const CoinPanel: React.FC<{ ctrl: GameClient }> = ({ ctrl }) => {
  const b = ctrl.view!.coins;
  return (
    <div className="coin-panel text-[11px] text-slate-200 flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2">
        <Stat label={t('coins.balance')} value={fmtCoins(b.balance)} />
        <Stat label={t('coins.spent')} value={fmtCoins(b.spent)} />
        <Stat label={t('coins.available')} value={fmtCoins(b.remaining)} tone={b.status} />
      </div>
      {b.status !== 'ok' && ctrl.mode !== 'spectator' && (
        <div className={cx('flex gap-2 items-start p-2 rounded-lg', b.status === 'low' ? 'bg-amber-500/15 text-amber-100' : 'bg-rose-500/15 text-rose-100')}>
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{b.status === 'low' ? t('coins.low') : t('coins.exhausted')}</span>
        </div>
      )}
      <CoinShop ctrl={ctrl} />
      <table className="w-full">
        <thead className="text-[9px] uppercase tracking-wider text-slate-400">
          <tr>
            <th className="text-left font-semibold pb-1">{t('coins.service')}</th>
            <th className="text-right font-semibold">{t('coins.count')}</th>
            <th className="text-right font-semibold">{t('coins.coins')}</th>
          </tr>
        </thead>
        <tbody>
          <Row name={t('coins.production')} hint={t('coins.productionHint')} s={b.services.production} />
          <Row name={t('coins.tactical')} hint={t('coins.tacticalHint')} s={b.services.tactical} />
          <Row name={t('coins.asr')} hint={t('coins.asrHint')} s={b.services.asr} />
          <Row name={t('coins.tts')} hint={t('coins.ttsHint')} s={b.services.tts} />
        </tbody>
      </table>
      <div className="flex items-center gap-2">
        <span className="text-slate-400 whitespace-nowrap">{t('coins.limit')}</span>
        {/* in the arena both players have the same limit */}
        {ctrl.mode !== 'arena' && <LimitSlider value={ctrl.profile?.settings.matchCoinLimit ?? b.matchLimit} onChange={v => ctrl.setSettings({ matchCoinLimit: v })} />}
        <span className="w-10 ml-auto text-right font-bold text-amber-200 tabular-nums">{b.matchLimit}</span>
      </div>
      <p className="text-[10px] text-slate-400">{t('coins.note')}</p>
    </div>
  );
};

export const LimitSlider: React.FC<{ value: number; onChange: (v: number) => void }> = ({ value, onChange }) => (
  <input
    type="range"
    min={5}
    max={COINS.MAX_MATCH_LIMIT}
    step={5}
    value={value}
    onChange={e => onChange(Number(e.target.value))}
    className="flex-1 accent-amber-400"
    aria-label={t('coins.limitAria')}
  />
);

const Stat: React.FC<{ label: string; value: string; tone?: CoinsView['status'] }> = ({ label, value, tone }) => (
  <div className="rounded-lg bg-slate-800/70 border border-white/5 px-2 py-1.5">
    <div className="text-[9px] uppercase tracking-wider text-slate-400">{label}</div>
    <div className={cx('font-heading font-bold text-base tabular-nums', tone === 'low' ? 'text-amber-300' : tone === 'exhausted' ? 'text-rose-300' : 'text-slate-50')}>
      {value}
    </div>
  </div>
);
