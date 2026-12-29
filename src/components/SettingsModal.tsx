import React, { useState } from 'react';
import { Settings, X } from 'lucide-react';
import { GAME_BALANCE } from '../../shared/config/balance';
import { t } from '../../shared/i18n';
import { analytics } from '../analytics';
import { GameClient } from '../game/GameClient';
import { LimitSlider } from './CoinPanel';
import { LanguageSwitch } from './ui';

export const SettingsModal: React.FC<{ ctrl: GameClient; onClose: () => void }> = ({ ctrl, onClose }) => {
  const [s, setS] = useState(ctrl.profile!.settings);
  const [stats, setStats] = useState(analytics.enabled);

  const save = () => {
    ctrl.setSettings(s);
    // an untouched switch is not an answer: the start screen still asks
    if (stats !== analytics.enabled) analytics.setConsent(stats);
    onClose();
  };

  return (
    <div className="safe-pad fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="hud-panel settings-dialog w-full max-w-[620px] text-slate-100">
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 phone:py-1.5">
          <div className="flex items-center gap-2 font-heading font-bold">
            <Settings className="w-5 h-5 text-teal-300" /> {t('set.title')}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white phone:w-11 phone:h-11 phone:-mr-2.5 phone:flex phone:items-center phone:justify-center"
            aria-label={t('common.close')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 flex flex-col gap-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">{t('brief.language')}</div>
            <LanguageSwitch value={ctrl.language} onChange={lang => ctrl.setLanguage(lang)} />
          </div>
          <div className="border-t border-white/10 pt-3 grid grid-cols-1 gap-2">
            <Toggle checked={s.autonomousTactics} onChange={v => setS({ ...s, autonomousTactics: v })} label={t('set.autoTactics')} hint={t('set.autoTacticsHint', { n: GAME_BALANCE.AI_EVENT_REPLAN_COOLDOWN_SEC })} />
            <Toggle checked={s.autoSpeakResponse} onChange={v => setS({ ...s, autoSpeakResponse: v })} label={t('set.speak')} />
            {analytics.available && (
              <Toggle
                checked={stats}
                onChange={setStats}
                label={t('set.stats')}
                hint={analytics.debug ? `${t('set.statsHint')} ${t('set.statsDebug')}` : t('set.statsHint')}
              />
            )}
            <div className="flex items-center gap-2">
              <span className="text-slate-300">{t('set.coinLimit')}</span>
              <LimitSlider value={s.matchCoinLimit} onChange={v => setS({ ...s, matchCoinLimit: v })} />
              <span className="w-10 text-right font-bold text-amber-200">{s.matchCoinLimit}</span>
            </div>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-white/10 flex justify-end gap-2 phone:py-2 phone:sticky phone:bottom-0 phone:bg-[#18212c]">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-semibold phone:min-h-[44px] phone:text-sm">
            {t('common.cancel')}
          </button>
          <button type="button" onClick={save} className="px-5 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold phone:min-h-[44px] phone:text-sm">
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
};

const Toggle: React.FC<{ checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }> = ({ checked, onChange, label, hint }) => (
  <label className="flex items-start gap-2 cursor-pointer phone:min-h-[40px] phone:items-center phone:gap-3">
    <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="mt-0.5 accent-teal-400 phone:mt-0 phone:w-5 phone:h-5 phone:shrink-0" />
    <span>
      <span className="text-slate-100">{label}</span>
      {hint && <span className="block text-[10px] text-slate-400">{hint}</span>}
    </span>
  </label>
);
