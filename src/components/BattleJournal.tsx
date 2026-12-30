import React, { useEffect, useRef, useState } from 'react';
import { fieldName } from '../../shared/config/arenaFields';
import { ArrowLeft, BookOpen, X } from 'lucide-react';
import { JournalEntry, JournalSummary } from '../../shared/protocol';
import { MessageKey, t } from '../../shared/i18n';
import { GameClient } from '../game/GameClient';
import { cx, formatTime } from './ui';

/** The journal of an arena fight: what the commander's side saw, and what the commander decided and why. */
export const BattleJournal: React.FC<{ entries: JournalEntry[]; newestFirst?: boolean }> = ({ entries, newestFirst }) => {
  if (!entries.length) return <p className="text-xs text-slate-400">{t('arena.journalEmpty')}</p>;
  return (
    <ol className="battle-journal flex flex-col gap-1.5 text-left text-xs">
      {(newestFirst ? [...entries].reverse() : entries).map((e, i) => (
        <li key={newestFirst ? entries.length - i : i} className={cx('flex gap-2 leading-snug', e.kind === 'decision' && 'rounded-lg bg-slate-800/70 border border-teal-400/25 p-2')}>
          <span className="shrink-0 w-9 text-slate-400 tabular-nums">{formatTime(e.time)}</span>
          {e.kind === 'event' ? <span className={e.significant ? 'text-rose-200' : 'text-slate-200'}>{e.text}</span> : <Decision e={e} />}
        </li>
      ))}
    </ol>
  );
};

const Decision: React.FC<{ e: JournalEntry }> = ({ e }) => (
  <div className="min-w-0 flex flex-col gap-1">
    <div className="text-[11px] font-semibold text-teal-300">{t(`journal.cause.${e.cause ?? 'review'}` as MessageKey)}</div>
    <div className="text-slate-100">{e.text}</div>
    {!!e.orders?.length && (
      <ul className="text-amber-200/90">
        {e.orders.map((o, i) => (
          <li key={i}>→ {o}</li>
        ))}
      </ul>
    )}
    {e.check && <Note label={t('arena.rules')} text={e.check} />}
    {e.strategy && <Note label={t('arena.longPlan')} text={e.strategy} />}
    {e.forces && <div className="text-[11px] text-slate-400 tabular-nums">{t('journal.forces', { ...e.forces })}</div>}
  </div>
);

export const Note: React.FC<{ label: string; text: string }> = ({ label, text }) => (
  <div className="text-slate-300">
    <span className="text-slate-400">{label}: </span>
    {text}
  </div>
);

/** Saved fights of this player: the list, and one of them opened. */
export const JournalsModal: React.FC<{ ctrl: GameClient; onClose: () => void }> = ({ ctrl, onClose }) => {
  const { list, more, open } = ctrl.journals;
  const [asked, setAsked] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ctrl.loadJournals();
    setAsked(true);
    closeRef.current?.focus();
    return () => ctrl.closeJournal();
  }, [ctrl]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div className="safe-pad fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={t('arena.journals')}>
      <div className="hud-panel w-full max-w-[620px] max-h-full flex flex-col text-slate-100">
        <div className="flex items-center gap-2 px-4 py-2 border-b border-white/10">
          {open ? (
            <button type="button" onClick={() => ctrl.closeJournal()} aria-label={t('arena.journals')} className="w-11 h-11 -ml-2.5 flex items-center justify-center text-slate-300 hover:text-white">
              <ArrowLeft className="w-5 h-5" />
            </button>
          ) : (
            <BookOpen className="w-5 h-5 text-orange-300" />
          )}
          <div className="flex-1 min-w-0 font-heading font-bold truncate">{open ? t('arena.vs', { name: open.opponent }) : t('arena.journals')}</div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label={t('common.close')} className="w-11 h-11 -mr-2.5 flex items-center justify-center text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto flex flex-col gap-2 text-xs">
          {open ? (
            <>
              <Outcome j={open} />
              <Note label={t('arena.yourPrompt')} text={open.prompt || t('arena.noPrompt')} />
              <div className="border-t border-white/10 pt-2">
                <BattleJournal entries={open.entries} />
              </div>
            </>
          ) : (
            <>
              {asked && !list.length && <p className="text-slate-400">{t('arena.noJournals')}</p>}
              {list.map(j => (
                <button key={j.id} type="button" onClick={() => ctrl.openJournal(j.id)} className="min-h-[44px] rounded-lg bg-slate-800/70 hover:bg-slate-700 border border-white/10 px-3 py-2 text-left flex items-center gap-3">
                  <span className="flex-1 min-w-0 font-semibold truncate">{t('arena.vs', { name: j.opponent })}</span>
                  <Outcome j={j} />
                </button>
              ))}
              {more && (
                <button type="button" onClick={() => ctrl.loadJournals(true)} className="min-h-[44px] rounded-lg bg-slate-700 hover:bg-slate-600 font-semibold">
                  {t('arena.older')}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

const Outcome: React.FC<{ j: JournalSummary }> = ({ j }) => (
  <span className="shrink-0 tabular-nums text-slate-300">
    <b className={j.won ? 'text-amber-200' : 'text-rose-300'}>{t(j.won ? 'arena.wonShort' : 'arena.lostShort')}</b> · {formatTime(j.duration)} · {fieldName(j.field)} ·{' '}
    {new Date(j.at).toLocaleString(undefined, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
  </span>
);
