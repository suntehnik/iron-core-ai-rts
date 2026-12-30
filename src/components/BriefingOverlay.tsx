import React, { useState } from 'react';
import { ArrowLeft, ChevronRight, Coins, Eye, Flag, Maximize, Mic, Minimize, Play, Settings, Swords, Wrench } from 'lucide-react';
import { InstructionsField } from './InstructionsField';
import { GameClient } from '../game/GameClient';
import { useBackClose } from '../backButton';
import { ArenaPanel } from './ArenaPanel';
import { CoinShop } from './CoinShop';
import { LevelPicker } from './LevelPicker';
import { fullscreenOnFirstPlay, suggestHomeScreen, toggleFullscreen, useFullscreen, usePhoneLayout } from './device';
import { CommanderPortrait } from './Portraits';
import { IconButton, LanguageSwitch, cx, fmtCoins, useCompactHud } from './ui';
import { t } from '../../shared/i18n';
import { commanderName } from '../../shared/config/commanders';
import { ENDLESS_FROM } from '../../shared/config/levels';

export type StartScreen = 'home' | 'campaign' | 'arena' | 'ai';

const TITLES = {
  campaign: () => t('campaign.title'),
  arena: () => t('arena.title'),
  ai: () => t('brief.aiVsAi'),
};

interface Props {
  ctrl: GameClient;
  onOpenSettings: () => void;
  initial?: StartScreen;
}

/** Before a match: the home screen tells about the three modes, each mode has a screen of its own with its settings. */
export const BriefingOverlay: React.FC<Props> = ({ ctrl, onOpenSettings, initial = 'home' }) => {
  const [chosen, setChosen] = useState<StartScreen>(initial);
  const [shopOpen, setShopOpen] = useState(false);
  // a search or a room that is still open is shown, wherever the player was
  const waiting = ctrl.lobby.state !== 'idle';
  const screen = waiting ? 'arena' : chosen;
  const compact = useCompactHud();
  const phone = usePhoneLayout();
  const fs = useFullscreen();
  const back = () => {
    if (waiting) ctrl.leaveLobby();
    setChosen('home');
  };
  useBackClose(screen !== 'home', back);
  const start = (mode: 'human' | 'spectator') => {
    fullscreenOnFirstPlay();
    ctrl.start(mode);
  };

  const header = (
    <div className="flex items-center gap-2 flex-wrap">
      {screen === 'home' ? (
        <div className="text-[11px] uppercase tracking-[0.2em] text-teal-300 font-bold">Iron Core · AI Commander</div>
      ) : (
        <>
          <IconButton onClick={back} title={t('home.back')}>
            <ArrowLeft className="w-4 h-4" /> {t('home.back')}
          </IconButton>
          {compact && <h1 className="font-heading font-bold text-xl">{TITLES[screen]()}</h1>}
        </>
      )}
      <div className="ml-auto flex items-center gap-1.5">
        <button
          type="button"
          aria-expanded={shopOpen}
          title={t('shop.title')}
          aria-label={`${t('coins.balance')}: ${fmtCoins(ctrl.profile?.coins ?? 0)}. ${t('shop.title')}`}
          onClick={() => setShopOpen(o => !o)}
          className="h-8 px-2 rounded-lg border border-amber-400/30 bg-amber-500/10 hover:bg-amber-500/25 flex items-center gap-1.5 text-xs font-bold tabular-nums text-amber-200 phone:h-11 phone:rounded-xl"
        >
          <Coins className="w-4 h-4 text-amber-300" /> {fmtCoins(ctrl.profile?.coins ?? 0)}
        </button>
        <LanguageSwitch value={ctrl.language} onChange={lang => ctrl.setLanguage(lang)} short />
        <IconButton onClick={onOpenSettings} title={t('brief.configure')}>
          <Settings className="w-4 h-4" />
        </IconButton>
        {fs.supported && (
          <IconButton onClick={() => void toggleFullscreen()} title={fs.active ? t('top.exitFullscreen') : t('top.fullscreen')} active={fs.active}>
            {fs.active ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
          </IconButton>
        )}
      </div>
      {shopOpen && (
        <div className="w-full p-2.5 rounded-lg border text-xs bg-amber-500/10 border-amber-400/30">
          <CoinShop ctrl={ctrl} />
        </div>
      )}
    </div>
  );

  const heading = (title: string, text: string) => (
    <div className={compact ? 'mt-2' : 'mt-4'}>
      {/* a short screen shows the title of a mode in the header, so that the start button fits */}
      {(!compact || screen === 'home') && <h1 className={cx('font-heading font-bold', compact ? 'text-xl' : 'text-2xl')}>{title}</h1>}
      <p className={cx('text-slate-300 mt-1', compact ? 'text-xs' : 'text-sm')}>{text}</p>
    </div>
  );

  const { campaign, arena } = ctrl.profile ?? { campaign: { unlocked: 1 }, arena: { wins: 0, losses: 0 } };
  const home = () => (
    <>
      {heading(t('home.title'), t('home.intro'))}
      <div className={cx('grid gap-3', compact ? 'mt-2 grid-cols-3 gap-2' : 'mt-5 sm:grid-cols-3')}>
        <ModeCard
          tone="teal"
          icon={<Flag className="w-5 h-5" />}
          title={TITLES.campaign()}
          who={t('home.campaign.who')}
          points={[t('home.campaign.p1'), t('home.campaign.p2'), t('home.campaign.p3')]}
          status={campaign.unlocked >= ENDLESS_FROM ? t('home.campaign.endless') : t('home.campaign.progress', { n: campaign.unlocked, total: ENDLESS_FROM - 1 })}
          onClick={() => setChosen('campaign')}
        />
        <ModeCard
          tone="orange"
          icon={<Swords className="w-5 h-5" />}
          title={TITLES.arena()}
          who={t('home.arena.who')}
          points={[t('home.arena.p1'), t('home.arena.p2'), t('home.arena.p3')]}
          status={t('arena.record', { w: arena.wins, l: arena.losses })}
          onClick={() => setChosen('arena')}
        />
        <ModeCard
          tone="cyan"
          icon={<Eye className="w-5 h-5" />}
          title={TITLES.ai()}
          who={t('home.ai.who')}
          points={[t('home.ai.p1'), t('home.ai.p2'), t('home.ai.p3')]}
          status={t('home.ai.free')}
          onClick={() => setChosen('ai')}
        />
      </div>
      {phone && suggestHomeScreen() && <div className="mt-2 text-[11px] text-slate-400 leading-snug">{t('fs.homeScreen')}</div>}
    </>
  );

  const startButton = (mode: 'human' | 'spectator', label: string) => (
    <button
      type="button"
      onClick={() => start(mode)}
      className="w-full py-3 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-heading font-bold text-base flex items-center justify-center gap-2 shadow-lg shadow-teal-900/40"
    >
      <Play className="w-5 h-5" /> {label}
    </button>
  );
  // a short screen has room beside, not below
  const columns = cx('grid items-start', compact ? 'mt-2 grid-cols-2 gap-3' : 'mt-4 gap-4');

  const screens: Record<StartScreen, () => React.ReactNode> = {
    home,
    campaign: () => (
      <>
        {heading(TITLES.campaign(), t('brief.intro'))}
        <div className={columns}>
          <div className="flex flex-col gap-2">
            <LevelPicker ctrl={ctrl} />
            {startButton('human', t('brief.start'))}
          </div>
          <div>
            <div className={cx('grid gap-2 text-xs', !compact && 'sm:grid-cols-3')}>
              <Step icon={<Wrench className="w-4 h-4" />} title={t('brief.step.engineer')} text={t('brief.step.engineerText')} />
              <Step icon={<Swords className="w-4 h-4" />} title={t('brief.step.tactician')} text={t('brief.step.tacticianText')} />
              <Step icon={<Mic className="w-4 h-4" />} title={t('brief.step.voice')} text={t('brief.step.voiceText')} />
            </div>
            <div className="mt-3 text-[11px] text-slate-300 leading-relaxed">{t('brief.cycle')}</div>
            {!phone && <div className="text-[11px] text-slate-400 mt-2">{t('brief.camera')}</div>}
          </div>
        </div>
      </>
    ),
    arena: () => (
      <>
        {heading(TITLES.arena(), t('arena.hint'))}
        <ArenaPanel ctrl={ctrl} compact={compact} />
      </>
    ),
    ai: () => (
      <>
        {heading(TITLES.ai(), t('brief.aiVsAiText', { teal: commanderName('player'), rusty: commanderName('enemy') }))}
        <div className={columns}>
          <InstructionsField
            id="ally-instructions"
            value={ctrl.allyInstructions}
            onChange={text => ctrl.setAllyInstructions(text)}
            icon={<CommanderPortrait team="player" size={18} />}
            title={t('brief.ordersTitle')}
            placeholder={t('brief.ordersPlaceholder')}
            hint={t('brief.ordersHint', { teal: commanderName('player'), rusty: commanderName('enemy') })}
            rows={3}
            optional
          />
          <div className="flex flex-col gap-2">
            <LevelPicker ctrl={ctrl} mapOnly />
            {startButton('spectator', t('home.ai.start'))}
          </div>
        </div>
      </>
    ),
  };

  return (
    <div className="safe-pad fixed inset-0 z-40 flex items-center justify-center bg-[#1b1712]/55 backdrop-blur-[2px]">
      <div
        key={screen} // a new screen starts from its top
        className={cx('hud-panel w-full max-h-full overflow-y-auto overscroll-contain text-slate-100', screen === 'home' ? 'max-w-[920px]' : compact ? 'max-w-[780px]' : 'max-w-[640px]', compact ? 'p-3' : 'p-6')}
      >
        {header}
        {screens[screen]()}
      </div>
    </div>
  );
};

const TONES = {
  teal: { card: 'border-teal-300/30 bg-teal-500/10 hover:bg-teal-500/20', accent: 'text-teal-300' },
  orange: { card: 'border-orange-300/30 bg-orange-500/10 hover:bg-orange-500/20', accent: 'text-orange-300' },
  cyan: { card: 'border-cyan-300/30 bg-cyan-500/10 hover:bg-cyan-500/20', accent: 'text-cyan-300' },
};

interface ModeCardProps {
  tone: keyof typeof TONES;
  icon: React.ReactNode;
  title: string;
  /** who fights whom */
  who: string;
  points: string[];
  status: string;
  onClick: () => void;
}

/** One mode on the home screen: what it offers and how far the player got in it. The whole card opens it. */
const ModeCard: React.FC<ModeCardProps> = ({ tone, icon, title, who, points, status, onClick }) => (
  <button type="button" onClick={onClick} className={cx('rounded-xl border p-4 text-left flex flex-col transition phone:p-2.5', TONES[tone].card)}>
    <span className={cx('flex items-center gap-2 font-heading font-bold text-lg phone:text-base', TONES[tone].accent)}>
      {icon} {title}
    </span>
    <span className="mt-0.5 text-xs text-slate-300">{who}</span>
    <ul className="mt-3 mb-3 flex flex-col gap-2 text-[13px] leading-snug text-slate-100 phone:my-2 phone:gap-1 phone:text-[11px]">
      {points.map(p => (
        <li key={p} className="flex gap-2 phone:gap-1.5">
          <span className={TONES[tone].accent} aria-hidden>
            •
          </span>
          {p}
        </li>
      ))}
    </ul>
    <span className="mt-auto pt-2 border-t border-white/10 flex items-center justify-between gap-2 text-xs text-slate-300">
      {status}
      <ChevronRight className={cx('w-4 h-4 shrink-0', TONES[tone].accent)} />
    </span>
  </button>
);

const Step: React.FC<{ icon: React.ReactNode; title: string; text: string }> = ({ icon, title, text }) => (
  <div className="rounded-lg bg-slate-800/60 border border-white/10 p-2.5">
    <div className="flex items-center gap-1.5 font-semibold text-teal-200">
      {icon} {title}
    </div>
    <div className="text-slate-300 mt-1 leading-snug">{text}</div>
  </div>
);
