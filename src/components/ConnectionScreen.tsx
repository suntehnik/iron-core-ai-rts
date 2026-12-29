import React from 'react';
import { Loader } from 'lucide-react';
import { t } from '../../shared/i18n';
import { GameClient } from '../game/GameClient';

/** Covers the game while there is no server to play on. */
export const ConnectionScreen: React.FC<{ ctrl: GameClient }> = ({ ctrl }) => {
  const { net } = ctrl;
  if (net === 'online') return null;
  const waiting = net === 'connecting' || net === 'lost';
  return (
    <div className="safe-pad fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm" role="status">
      <div className="hud-panel p-5 text-sm text-slate-100 flex flex-col items-center gap-3 text-center max-w-[360px]">
        {waiting && <Loader className="w-6 h-6 animate-spin text-teal-300" />}
        {t(net === 'connecting' ? 'net.connecting' : net === 'lost' ? 'net.lost' : net === 'replaced' ? 'net.replaced' : 'net.version')}
        {!waiting && (
          <button type="button" onClick={() => (net === 'replaced' ? ctrl.connect() : location.reload())} className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 font-semibold">
            {t(net === 'replaced' ? 'net.useHere' : 'net.reload')}
          </button>
        )}
      </div>
    </div>
  );
};
