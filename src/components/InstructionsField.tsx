import React, { useState } from 'react';
import { MessageSquarePlus } from 'lucide-react';
import { COMMANDER_INSTRUCTIONS_MAX } from '../../shared/protocol';
import { t } from '../../shared/i18n';
import { cx } from './ui';

interface Props {
  id: string;
  value: string;
  onChange: (text: string) => void;
  icon: React.ReactNode;
  /** the link that opens the field */
  open: string;
  title: string;
  placeholder: string;
  hint: string;
  compact: boolean;
  disabled?: boolean;
  max?: number;
  rows?: number;
  /** shown at once and not called optional: the arena is played with it */
  unfolded?: boolean;
}

/** Orders an agent gets before the match. Folded to a link until the player wants to write some. */
export const InstructionsField: React.FC<Props> = ({ id, value, onChange, icon, open, title, placeholder, hint, compact, disabled, max = COMMANDER_INSTRUCTIONS_MAX, rows = compact ? 2 : 3, unfolded = false }) => {
  const [shown, setShown] = useState(unfolded || !!value);
  if (!shown) {
    return (
      <button
        type="button"
        onClick={() => setShown(true)}
        disabled={disabled}
        className="mt-1.5 flex items-center gap-1 text-[11px] text-teal-300 hover:text-teal-200 disabled:opacity-40 phone:min-h-[40px] phone:text-xs"
      >
        <MessageSquarePlus className="w-3.5 h-3.5" /> {open}
      </button>
    );
  }
  return (
    <div className="mt-1.5 rounded-lg bg-slate-800/60 border border-teal-400/20 p-2">
      <label htmlFor={id} className="flex items-center gap-1.5 text-[11px] font-semibold text-teal-200">
        {icon} {title}
        {!unfolded && <span className="font-normal text-slate-400">{t('brief.optional')}</span>}
      </label>
      <textarea
        id={id}
        rows={rows}
        maxLength={max}
        value={value}
        disabled={disabled}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-1.5 w-full resize-y rounded-md bg-slate-900/80 border border-white/10 px-2 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-teal-400/60 disabled:opacity-60 phone:text-sm"
      />
      <div className="flex justify-between gap-2 text-[10px] text-slate-400">
        <span>{hint}</span>
        <span className="tabular-nums shrink-0">
          {value.length}/{max}
        </span>
      </div>
    </div>
  );
};
