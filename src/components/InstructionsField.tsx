import React from 'react';
import { COMMANDER_INSTRUCTIONS_MAX } from '../../shared/protocol';
import { t } from '../../shared/i18n';

interface Props {
  id: string;
  value: string;
  onChange: (text: string) => void;
  icon: React.ReactNode;
  title: string;
  placeholder: string;
  hint: string;
  disabled?: boolean;
  max?: number;
  rows?: number;
  optional?: boolean;
}

/** Orders an agent gets before the match. */
export const InstructionsField: React.FC<Props> = ({ id, value, onChange, icon, title, placeholder, hint, disabled, max = COMMANDER_INSTRUCTIONS_MAX, rows = 3, optional = false }) => {
  return (
    <div className="rounded-lg bg-slate-800/60 border border-teal-400/20 p-2">
      <label htmlFor={id} className="flex items-center gap-1.5 text-[11px] font-semibold text-teal-200">
        {icon} {title}
        {optional && <span className="font-normal text-slate-400">{t('brief.optional')}</span>}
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
