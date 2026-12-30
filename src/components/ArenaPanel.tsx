import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, DoorOpen, Loader, Users } from 'lucide-react';
import { COINS } from '../../shared/config/coins';
import { ARENA_PROMPT_MAX, NICKNAME_MAX, ROOM_CODE_LENGTH } from '../../shared/protocol';
import { t } from '../../shared/i18n';
import { GameClient } from '../game/GameClient';
import { fullscreenOnFirstPlay } from './device';
import { JournalsModal } from './BattleJournal';
import { FieldPicker } from './FieldPicker';
import { InstructionsField } from './InstructionsField';
import { CommanderPortrait } from './Portraits';
import { cx } from './ui';

const SECONDARY = 'rounded-lg bg-slate-700 hover:bg-slate-600 disabled:opacity-40 px-2.5 py-1.5 font-semibold phone:min-h-[40px]';

/** The arena lobby: a call sign, a quick opponent, or a private room by code. */
export const ArenaPanel: React.FC<{ ctrl: GameClient; compact: boolean }> = ({ ctrl, compact }) => {
  const { profile, lobby } = ctrl;
  const [name, setName] = useState(profile?.nickname ?? '');
  const [code, setCode] = useState('');
  const [journals, setJournals] = useState(false);
  useEffect(() => setName(profile?.nickname ?? ''), [profile?.nickname]);
  if (!profile) return null;
  const search = () => {
    fullscreenOnFirstPlay();
    ctrl.findOpponent();
  };
  return (
    <section className={cx(compact ? 'mt-2' : 'mt-4', 'rounded-lg bg-orange-500/10 border border-orange-300/30 p-2.5 text-xs')} aria-label={t('arena.title')}>
      {/* a short screen: the strategy on the left, the buttons beside it */}
      <div className={cx(compact && 'grid grid-cols-2 gap-x-3 items-start')}>
        <div className={cx(compact && 'col-start-2 row-start-1', 'flex items-center gap-2 flex-wrap')}>
          <span className="text-[11px] text-slate-300 tabular-nums">{t('arena.record', { w: profile.arena.wins, l: profile.arena.losses })}</span>
          <button type="button" onClick={() => setJournals(true)} className="flex items-center gap-1 text-[11px] text-teal-300 hover:text-teal-200 phone:min-h-[40px]">
            <BookOpen className="w-3.5 h-3.5" /> {t('arena.journals')}
          </button>
          <label className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-400">
            {t('arena.nickname')}
            <input
              value={name}
              maxLength={NICKNAME_MAX}
              onChange={e => setName(e.target.value)}
              onBlur={() => ctrl.setNickname(name)}
              onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
              className="w-[120px] rounded-md bg-slate-900/80 border border-white/10 px-2 py-1 text-slate-100 phone:min-h-[36px]"
            />
          </label>
        </div>
        <div className={compact ? 'col-start-1 row-start-1 row-span-4' : 'mt-2'}>
          <ArenaPrompt ctrl={ctrl} compact={compact} />
        </div>
        <div className={cx(compact && 'col-start-2', 'mt-2')}>
          <FieldPicker ctrl={ctrl} compact={compact} />
        </div>
        {profile.coins < COINS.ARENA_MATCH_LIMIT && <p className={cx(compact && 'col-start-2', 'mt-1.5 text-[11px] text-amber-200')}>{t('arena.fewCoins', { n: COINS.ARENA_MATCH_LIMIT })}</p>}
        {lobby.state === 'idle' ? (
          <div className={cx(compact && 'col-start-2', 'mt-2 flex flex-wrap items-center gap-1.5')}>
            <button type="button" onClick={search} className="rounded-lg bg-orange-600 hover:bg-orange-500 px-3 py-1.5 font-heading font-bold text-white flex items-center gap-1.5 phone:min-h-[40px]">
              <Users className="w-4 h-4" /> {t('arena.play')}
            </button>
            <button type="button" onClick={() => ctrl.createRoom()} className={SECONDARY}>
              {t('arena.create')}
            </button>
            <form
              className="flex items-center gap-1"
              onSubmit={e => {
                e.preventDefault();
                ctrl.joinRoom(code);
              }}
            >
              <input
                value={code}
                maxLength={ROOM_CODE_LENGTH}
                onChange={e => setCode(e.target.value.toUpperCase())}
                placeholder={t('arena.codePlaceholder')}
                aria-label={t('arena.codePlaceholder')}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                className="w-[112px] rounded-md bg-slate-900/80 border border-white/10 px-2 py-1.5 text-slate-100 tracking-wider phone:min-h-[40px]"
              />
              <button type="submit" disabled={code.length !== ROOM_CODE_LENGTH} className={SECONDARY} aria-label={t('arena.join')}>
                <DoorOpen className="w-4 h-4" />
              </button>
            </form>
          </div>
        ) : (
          <div className={cx(compact && 'col-start-2', 'mt-2 flex items-center gap-2')} role="status">
            <Loader className="w-4 h-4 animate-spin text-orange-300 shrink-0" />
            <div className="flex-1">
              {lobby.state === 'queue' ? (
                t('arena.searching')
              ) : (
                <>
                  <b className="text-sm tracking-wider select-all">{t('arena.room', { code: lobby.code })}</b>
                  <div className="text-slate-300">{t('arena.roomHint')}</div>
                </>
              )}
            </div>
            <button type="button" onClick={() => ctrl.leaveLobby()} className={SECONDARY}>
              {t('common.cancel')}
            </button>
          </div>
        )}
      </div>
      {journals && createPortal(<JournalsModal ctrl={ctrl} onClose={() => setJournals(false)} />, document.body)}
    </section>
  );
};

/** The strategy for the commander: the one thing an arena player decides. Also on the result screen, before a rematch. */
export const ArenaPrompt: React.FC<{ ctrl: GameClient; compact: boolean }> = ({ ctrl, compact }) => (
  <InstructionsField
    id="arena-instructions"
    value={ctrl.arenaInstructions}
    onChange={text => ctrl.setArenaInstructions(text)}
    icon={<CommanderPortrait team="player" size={18} />}
    title={t('arena.ordersTitle')}
    placeholder={t('arena.ordersPlaceholder')}
    hint={t('arena.ordersHint')}
    max={ARENA_PROMPT_MAX}
    rows={compact ? 3 : 5}
    disabled={ctrl.lobby.state !== 'idle'} // already sent with the request
  />
);
