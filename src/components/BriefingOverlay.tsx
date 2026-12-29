import React, { useState } from 'react';
import { Coins, Eye, Flag, Lock, Maximize, MessageSquarePlus, Mic, Minimize, Play, Settings, Swords, Wrench } from 'lucide-react';
import { COMMANDER_INSTRUCTIONS_MAX } from '../../shared/protocol';
import { GameClient } from '../game/GameClient';
import { ArenaPanel } from './ArenaPanel';
import { CoinShop } from './CoinShop';
import { fullscreenOnFirstPlay, suggestHomeScreen, toggleFullscreen, useFullscreen, usePhoneLayout } from './device';
import { CommanderPortrait, EngineerPortrait } from './Portraits';
import { IconButton, LanguageSwitch, cx, fmtCoins, formatTime, useCompactHud } from './ui';
import { t } from '../../shared/i18n';
import { commanderName } from '../../shared/config/commanders';
import { CAMPAIGN, ENDLESS_FROM, levelConfig } from '../../shared/config/levels';
import { enemyEdge, levelDescription, levelName } from '../game/levelText';

export const BriefingOverlay: React.FC<{ ctrl: GameClient; onOpenSettings: () => void }> = ({ ctrl, onOpenSettings }) => {
  const [shopOpen, setShopOpen] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(!!ctrl.allyInstructions);
  // Short screens (a phone in landscape): no tutorial cards, both modes side by side, so nothing hides below the edge
  const compact = useCompactHud();
  // Phone in the browser: two columns — the game and the AI on the left, the level and the modes on the right
  const phone = usePhoneLayout();
  const fs = useFullscreen();
  const start = (mode: 'human' | 'spectator') => {
    fullscreenOnFirstPlay();
    ctrl.start(mode);
  };

  const controls = (
    <div className="flex items-center gap-1.5">
      <LanguageSwitch value={ctrl.language} onChange={lang => ctrl.setLanguage(lang)} short />
      {fs.supported && (
        <IconButton onClick={() => void toggleFullscreen()} title={fs.active ? t('top.exitFullscreen') : t('top.fullscreen')} active={fs.active}>
          {fs.active ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
        </IconButton>
      )}
    </div>
  );
  const kicker = <div className="text-[11px] uppercase tracking-[0.2em] text-teal-300 font-bold">Iron Core · AI Commander</div>;
  const title = (
    <>
      <h1 className={cx('font-heading font-bold mt-1', compact ? 'text-xl' : 'text-2xl')}>{t('brief.title')}</h1>
      <p className={cx('text-slate-300 mt-1', compact ? 'text-xs' : 'text-sm')}>
        {t('brief.intro')}
      </p>
    </>
  );

  const coins = ctrl.profile?.coins ?? 0;
  const status = (
    <div className={cx(compact ? 'mt-3' : 'mt-4', 'p-2.5 rounded-lg border text-xs bg-amber-500/10 border-amber-400/30')}>
      <div className="flex items-center gap-2">
        <Coins className="w-4 h-4 shrink-0 text-amber-300" />
        <div className="flex-1">
          {t('coins.balance')}: <b className="tabular-nums text-amber-200">{fmtCoins(coins)}</b>
        </div>
        <button type="button" aria-expanded={shopOpen} onClick={() => setShopOpen(o => !o)} className="px-2 py-1 rounded-md bg-amber-500/25 hover:bg-amber-500/40 font-semibold shrink-0 phone:min-h-[40px] phone:px-3">
          {t('shop.title')}
        </button>
        <button type="button" onClick={onOpenSettings} className="flex items-center gap-1 px-2 py-1 rounded-md bg-slate-700 hover:bg-slate-600 font-semibold shrink-0 phone:min-h-[40px] phone:px-3">
          <Settings className="w-3.5 h-3.5" /> {t('brief.configure')}
        </button>
      </div>
      {shopOpen && (
        <div className="mt-2">
          <CoinShop ctrl={ctrl} />
        </div>
      )}
    </div>
  );

  const arena = <ArenaPanel ctrl={ctrl} compact={compact} />;
  const modes = (
    <div className={cx(phone ? 'mt-2 grid grid-cols-2 gap-2' : compact ? 'mt-2 grid grid-cols-2 gap-2' : 'mt-3 flex flex-col gap-2')}>
      <button
        type="button"
        onClick={() => start('human')}
        className="w-full py-3 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-heading font-bold text-base flex items-center justify-center gap-2 shadow-lg shadow-teal-900/40"
      >
        <Play className="w-5 h-5" /> {t('brief.start')}
      </button>
      {!compact && arena}
      <button
        type="button"
        onClick={() => start('spectator')}
        className="w-full py-2.5 px-3 rounded-xl bg-slate-800/80 hover:bg-slate-700 border border-white/10 text-slate-100 flex items-center gap-3 text-left transition phone:justify-center"
      >
        {!phone && (
          <span className="flex -space-x-2 shrink-0">
            <CommanderPortrait team="player" size={compact ? 28 : 34} />
            <CommanderPortrait team="enemy" size={compact ? 28 : 34} />
          </span>
        )}
        <span className="flex-1 min-w-0 phone:flex-none">
          <span className="font-heading font-bold text-sm flex items-center gap-1.5">
            <Eye className="w-4 h-4 text-cyan-300 shrink-0" /> {compact ? t('brief.aiVsAi') : t('brief.aiVsAiLong')}
          </span>
          {phone ? null : compact ? (
            <span className="block text-[11px] text-slate-400 leading-snug">{t('brief.aiVsAiShort')}</span>
          ) : (
            <span className="block text-[11px] text-slate-400 leading-snug">
              {t('brief.aiVsAiText', { teal: commanderName('player'), rusty: commanderName('enemy') })}
            </span>
          )}
        </span>
      </button>
    </div>
  );

  const instructions = instructionsOpen ? (
    <div className="mt-1.5 rounded-lg bg-slate-800/60 border border-teal-400/20 p-2">
      <label htmlFor="ally-instructions" className="flex items-center gap-1.5 text-[11px] font-semibold text-teal-200">
        <CommanderPortrait team="player" size={18} /> {t('brief.ordersTitle')}
        <span className="font-normal text-slate-400">{t('brief.optional')}</span>
      </label>
      <textarea
        id="ally-instructions"
        rows={compact ? 2 : 3}
        maxLength={COMMANDER_INSTRUCTIONS_MAX}
        value={ctrl.allyInstructions}
        onChange={e => ctrl.setAllyInstructions(e.target.value)}
        placeholder={t('brief.ordersPlaceholder')}
        className="mt-1.5 w-full resize-none rounded-md bg-slate-900/80 border border-white/10 px-2 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-teal-400/60 phone:text-sm"
      />
      <div className="flex justify-between gap-2 text-[10px] text-slate-400">
        <span>
          {t('brief.ordersHint', { teal: commanderName('player'), rusty: commanderName('enemy') })}
        </span>
        <span className="tabular-nums shrink-0">
          {ctrl.allyInstructions.length}/{COMMANDER_INSTRUCTIONS_MAX}
        </span>
      </div>
    </div>
  ) : (
    <button
      type="button"
      onClick={() => setInstructionsOpen(true)}
      className="mt-1.5 flex items-center gap-1 text-[11px] text-teal-300 hover:text-teal-200 phone:min-h-[40px] phone:text-xs"
    >
      <MessageSquarePlus className="w-3.5 h-3.5" /> {t('brief.giveOrders')}
    </button>
  );

  if (phone) {
    return (
      <div className="safe-pad fixed inset-0 z-40 flex items-center justify-center bg-[#1b1712]/55 backdrop-blur-[2px]">
        <div className="hud-panel w-full max-w-[780px] max-h-full overflow-y-auto overscroll-contain text-slate-100 p-3">
          <div className="flex items-center justify-between gap-2">
            {kicker}
            {controls}
          </div>
          <div className="grid grid-cols-2 gap-3 items-start">
            <div>
              <div className="flex items-start gap-3">
                <EngineerPortrait size={44} />
                <div className="flex-1 min-w-0">{title}</div>
              </div>
              {status}
              {arena}
              {suggestHomeScreen() && <div className="mt-2 text-[11px] text-slate-400 leading-snug">{t('fs.homeScreen')}</div>}
            </div>
            <div>
              <LevelPicker ctrl={ctrl} compact={compact} />
              {modes}
              {instructions}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="safe-pad fixed inset-0 z-40 flex items-center justify-center bg-[#1b1712]/55 backdrop-blur-[2px]">
      <div className={cx('hud-panel w-full max-w-[640px] max-h-full overflow-y-auto text-slate-100', compact ? 'p-4' : 'p-6')}>
        <div className="flex items-start gap-4">
          <EngineerPortrait size={compact ? 52 : 72} />
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              {kicker}
              {controls}
            </div>
            {title}
          </div>
        </div>

        {!compact && (
          <>
          <div className="grid grid-cols-3 gap-2 mt-5 text-xs">
            <Step icon={<Wrench className="w-4 h-4" />} title={t('brief.step.engineer')} text={t('brief.step.engineerText')} />
            <Step icon={<Swords className="w-4 h-4" />} title={t('brief.step.tactician')} text={t('brief.step.tacticianText')} />
            <Step icon={<Mic className="w-4 h-4" />} title={t('brief.step.voice')} text={t('brief.step.voiceText')} />
          </div>
          </>
        )}

        {status}
        <LevelPicker ctrl={ctrl} compact={compact} />
        {modes}
        {instructions}
        {compact && arena}
        {!compact && (
          <>
            <div className="mt-4 text-[11px] text-slate-300 leading-relaxed">{t('brief.cycle')}</div>
            <div className="text-[10px] text-slate-400 text-center mt-2">{t('brief.camera')}</div>
          </>
        )}
      </div>
    </div>
  );
};

/** Campaign ladder: open levels can be replayed, the next locked one shows what it takes. */
const LevelPicker: React.FC<{ ctrl: GameClient; compact: boolean }> = ({ ctrl, compact }) => {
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
    <div className={cx(compact ? 'mt-3' : 'mt-4', 'rounded-lg bg-slate-800/50 border border-white/10 p-2.5')}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="flex items-center gap-1 text-[11px] uppercase tracking-[0.15em] font-bold text-teal-300 mr-1">
          <Flag className="w-3.5 h-3.5" /> {t('campaign.title')}
        </span>
        {CAMPAIGN.map(l => chip(l.n, String(l.n)))}
        {endless && chip(unlocked, t('campaign.endlessChip', { n: ctrl.selectedLevel >= ENDLESS_FROM ? ctrl.selectedLevel : unlocked }))}
      </div>
      <div className="mt-2 text-xs">
        <div className="font-semibold text-slate-100">
          {t('campaign.level', { n: selected.n })} · {levelName(selected)}
          {best[selected.n] ? <span className="ml-2 font-normal text-amber-300">{t('campaign.best', { time: formatTime(best[selected.n]) })}</span> : null}
        </div>
        {!compact && <div className="text-slate-300 mt-0.5 leading-snug">{levelDescription(selected)}</div>}
        <div className="text-[11px] text-orange-200/90 mt-0.5 leading-snug">{enemyEdge(selected)}</div>
      </div>
    </div>
  );
};

const Step: React.FC<{ icon: React.ReactNode; title: string; text: string }> = ({ icon, title, text }) => (
  <div className="rounded-lg bg-slate-800/60 border border-white/10 p-2.5">
    <div className="flex items-center gap-1.5 font-semibold text-teal-200">
      {icon} {title}
    </div>
    <div className="text-slate-300 mt-1 leading-snug">{text}</div>
  </div>
);
