import React from 'react';
import { Coins } from 'lucide-react';
import { COIN_PACKS } from '../../shared/config/coins';
import { t } from '../../shared/i18n';
import { GameClient } from '../game/GameClient';

/** Virtual coins: a click adds them, no money is involved. The server keeps the balance and the daily limit. */
export const CoinShop: React.FC<{ ctrl: GameClient }> = ({ ctrl }) => {
  const left = ctrl.profile?.purchaseLeft ?? 0;
  return (
    <section aria-label={t('shop.title')}>
      <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1">{t('shop.title')}</div>
      <div className="grid grid-cols-3 gap-1.5">
        {COIN_PACKS.map(p => (
          <button
            key={p.id}
            type="button"
            disabled={p.coins > left}
            onClick={() => ctrl.buyCoins(p.id)}
            className="rounded-lg border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/30 disabled:opacity-40 px-2 py-1.5 text-amber-100 text-center phone:min-h-[44px]"
          >
            <span className="flex items-center justify-center gap-1 font-heading font-bold text-xs">
              <Coins className="w-3.5 h-3.5" /> {t('shop.pack', { n: p.coins })}
            </span>
            <span className="block text-[10px]">{t('shop.buy')}</span>
          </button>
        ))}
      </div>
      <p className="mt-1 text-[10px] text-slate-400 leading-snug">
        {t('shop.virtual')} {t('shop.left', { n: Math.floor(left) })}.
      </p>
    </section>
  );
};
