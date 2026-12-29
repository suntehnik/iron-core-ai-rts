import React from 'react';
import { Crosshair, Factory, FlaskConical, Gem, Hourglass, Lock, Minus, Package, Pause, Pickaxe, Play, Plus, Radar, Target, Wrench, X, Zap } from 'lucide-react';
import { BuildOption, EconomyAction } from '../../shared/protocol';
import { PadBuildingType } from '../../shared/types/game';
import { GameClient } from '../game/GameClient';
import { Panel, ProgressBar, cx } from './ui';
import { MessageKey, t } from '../../shared/i18n';

const PAD_ICONS: Record<PadBuildingType, React.ReactNode> = {
  turret: <Crosshair className="w-3.5 h-3.5" />,
  repair_dock: <Wrench className="w-3.5 h-3.5" />,
  radar: <Radar className="w-3.5 h-3.5" />,
  depot: <Package className="w-3.5 h-3.5" />,
  lab: <FlaskConical className="w-3.5 h-3.5" />,
  artillery: <Target className="w-3.5 h-3.5" />,
};

/** Mining, factory queues and base construction (brief §3, §7). */
export const ProductionPanel: React.FC<{ ctrl: GameClient }> = ({ ctrl }) => {
  const view = ctrl.view!;
  // in the arena the commander orders everything: the panel only shows
  const manual = view.mode !== 'arena';
  const p = view.production;
  const { factories, harvesters } = p;
  const allPaused = factories.length > 0 && factories.every(f => f.paused);

  return (
    <Panel
      className="embedded-panel"
      summary={`${factories.map(f => f.status).join(' · ') || t('prod.summaryNoFactories')} · ${t('prod.summaryHarvesters', { n: harvesters.count, max: harvesters.max })}`}
      title={<><Factory className="w-3.5 h-3.5 text-teal-300" /> {t('prod.title')}</>}
      right={
        manual && factories.length > 1 ? (
          <button
            type="button"
            onClick={() => ctrl.economyAction({ type: 'set_production', paused: !allPaused })}
            className="text-[10px] text-slate-300 hover:text-white flex items-center gap-1"
            title={allPaused ? t('prod.startAll') : t('prod.stopAll')}
          >
            {allPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />} {allPaused ? t('prod.all') : t('prod.stopAllShort')}
          </button>
        ) : undefined
      }
    >
      <div className="p-2.5 flex flex-col gap-2 text-[11px]">
        {factories.length === 0 && (
          <div className="text-rose-300">
            {t('prod.factoryDestroyed')}
            {p.hqBayPct !== null && <div className="text-[10px] text-amber-200 mt-0.5">{t('prod.hqBay', { pct: p.hqBayPct })}</div>}
          </div>
        )}
        {factories.map((f, i) => (
            <div key={f.id} className={cx('rounded-lg border p-2', f.paused ? 'bg-slate-900/70 border-amber-400/30' : 'bg-slate-800/60 border-white/5')}>
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-slate-100">{t('prod.factory', { n: i + 1 })}</span>
                <span className="flex items-center gap-1.5">
                  <span className={cx('text-[10px]', f.active ? 'text-teal-300' : 'text-amber-300')}>{f.status}</span>
                  {manual && f.built < 1 && <CancelButton title={t('prod.cancelSite')} onClick={() => ctrl.cancelSite(f.id)} />}
                  {manual && f.built >= 1 && (
                    <button
                      type="button"
                      onClick={() => ctrl.toggleFactory(f.id)}
                      title={f.paused ? t('prod.resume') : t('prod.stopHint')}
                      aria-label={f.paused ? t('prod.startFactory', { n: i + 1 }) : t('prod.stopFactory', { n: i + 1 })}
                      className={cx(
                        'w-6 h-6 rounded-md border flex items-center justify-center transition',
                        f.paused ? 'bg-amber-500/25 border-amber-300/60 text-amber-100 hover:bg-amber-500/40' : 'bg-slate-700/70 border-white/10 text-slate-200 hover:bg-slate-600',
                      )}
                    >
                      {f.paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                    </button>
                  )}
                </span>
              </div>
              {f.kind !== 'site' && (
                <div className={cx('text-[10px] mt-0.5 truncate', f.kind === 'idle' && f.paused ? 'text-amber-200/80' : 'text-slate-400')}>{f.line}</div>
              )}
              {f.progress !== null && (
                <ProgressBar value={f.progress} color={f.kind === 'unit' ? undefined : '#f2b134'} className={cx('mt-1', f.paused && 'opacity-50')} />
              )}
            </div>
        ))}

        {p.sites.map(p => (
          <div key={p.id} className="rounded-lg border p-2 bg-slate-800/60 border-white/5" title={t('prod.workersHint')}>
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-slate-100 flex items-center gap-1">
                {p.type === 'power_plant' ? <Zap className="w-3 h-3 text-amber-300" /> : <span className="text-amber-300">{PAD_ICONS[p.type as PadBuildingType]}</span>}
                {p.type === 'power_plant' ? t('prod.plantSite') : t(`building.${p.type}` as MessageKey)}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="text-[10px] text-amber-300">{p.status}</span>
                {manual && <CancelButton title={t('prod.cancelSite')} onClick={() => ctrl.cancelSite(p.id)} />}
              </span>
            </div>
            <ProgressBar value={p.built} color="#f2b134" className="mt-1.5" />
          </div>
        ))}

        {p.pending.length > 0 && (
          <div className="rounded-lg border border-dashed border-amber-300/30 p-2 bg-slate-900/50" title={t('prod.queueHint')}>
            <div className="text-[10px] text-amber-200/80 flex items-center gap-1">
              <Hourglass className="w-3 h-3" /> {t('prod.queue')}
            </div>
            {p.pending.map(o => (
              <div key={o.id} className="flex items-center gap-1.5 mt-1">
                <span className="font-semibold text-slate-100 shrink-0">
                  {o.name}
                  {o.count > 1 ? ` ×${o.count}` : ''}
                </span>
                <span className="flex-1 min-w-0 text-right text-[10px] text-amber-300 truncate" title={o.why}>
                  {o.why}
                </span>
                <span className="shrink-0 text-[10px] text-slate-400 tabular-nums">{t('unit.sec', { n: o.left })}</span>
                {manual && <CancelButton title={t('prod.queueCancel')} onClick={() => ctrl.cancelPendingOrder(o.id)} />}
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between">
          <span className="text-slate-300">{t('prod.batchSize')}</span>
          <div className="flex items-center gap-1">
            {manual && <button
              type="button"
              className="w-6 h-6 rounded bg-slate-800 border border-white/10 flex items-center justify-center hover:bg-slate-700"
              onClick={() => ctrl.economyAction({ type: 'set_batch_size', size: p.batchSize - 1 })}
              aria-label={t('prod.less')}
            >
              <Minus className="w-3 h-3" />
            </button>}
            <span className="w-5 text-center font-bold tabular-nums">{p.batchSize}</span>
            {manual && <button
              type="button"
              className="w-6 h-6 rounded bg-slate-800 border border-white/10 flex items-center justify-center hover:bg-slate-700"
              onClick={() => ctrl.economyAction({ type: 'set_batch_size', size: p.batchSize + 1 })}
              aria-label={t('prod.more')}
            >
              <Plus className="w-3 h-3" />
            </button>}
          </div>
        </div>

        {view.crystals && (
          <div className="flex items-center justify-between" title={t('top.crystals')}>
            <span className="text-slate-300 flex items-center gap-1">
              <Gem className="w-3.5 h-3.5 text-fuchsia-300" /> {t('prod.crystals')}
            </span>
            <div className="flex items-center gap-1">
              {manual && <button
                type="button"
                className="w-6 h-6 rounded bg-slate-800 border border-white/10 flex items-center justify-center hover:bg-slate-700"
                onClick={() => ctrl.economyAction({ type: 'set_crystal_reserve', amount: p.crystalReserve - 20 })}
                aria-label={t('prod.less')}
              >
                <Minus className="w-3 h-3" />
              </button>}
              <span className="w-7 text-center font-bold tabular-nums">{p.crystalReserve}</span>
              {manual && <button
                type="button"
                className="w-6 h-6 rounded bg-slate-800 border border-white/10 flex items-center justify-center hover:bg-slate-700"
                onClick={() => ctrl.economyAction({ type: 'set_crystal_reserve', amount: p.crystalReserve + 20 })}
                aria-label={t('prod.more')}
              >
                <Plus className="w-3 h-3" />
              </button>}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between">
          <span className="text-slate-300 flex items-center gap-1">
            <Pickaxe className="w-3.5 h-3.5 text-amber-300" /> {t('prod.harvesters', { n: harvesters.count, max: harvesters.max })}
          </span>
          <span className="text-[10px] text-slate-400">
            {t('prod.mining', { n: harvesters.mining })}
            {harvesters.building > 0 && <span className="text-amber-200"> · {t('prod.onSite', { n: harvesters.building })}</span>}
            {harvesters.inProduction > 0 && <span className="text-amber-200"> · {t('prod.onLine', { n: harvesters.inProduction })}</span>}
          </span>
        </div>

        {manual && <div className="grid grid-cols-1 gap-1.5">
          {p.options.map(o => (
            <BuildButton key={o.kind} option={o} hasFactory={factories.length > 0} onClick={() => ctrl.economyAction(orderOf(o))} />
          ))}
          <details className="locked-buildings">
            <summary>{t('layout.later')}</summary>
            {p.locked.map(({ type, level }) => <div key={type}>
              <Lock className="w-3 h-3" /><span>{t(`building.${type}` as MessageKey)}</span><span>{t('pad.locked', { n: level })}</span>
            </div>)}
          </details>
        </div>}
      </div>
    </Panel>
  );
};

const CancelButton: React.FC<{ title: string; onClick: () => void }> = ({ title, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-label={title}
    className="w-6 h-6 shrink-0 rounded-md border flex items-center justify-center transition bg-slate-700/70 border-white/10 text-slate-200 hover:bg-rose-700/60 hover:border-rose-300/50"
  >
    <X className="w-3 h-3" />
  </button>
);

const orderOf = ({ kind }: BuildOption): EconomyAction =>
  kind === 'harvester' ? { type: 'build_harvester', count: 1 } : kind === 'power_plant' ? { type: 'build_power_plant' } : kind === 'factory' ? { type: 'build_factory' } : { type: 'build', building: kind };

function describe(o: BuildOption, hasFactory: boolean): { icon: React.ReactNode; label: string; hint: string } {
  const count = { n: o.count, max: o.max };
  switch (o.kind) {
    case 'harvester':
      return { icon: <Pickaxe className="w-3.5 h-3.5" />, label: t(hasFactory ? 'prod.harvesterFactory' : 'prod.harvesterHq'), hint: t(hasFactory ? 'prod.harvesterHint' : 'prod.harvesterHqHint') };
    case 'power_plant':
      return { icon: <Zap className="w-3.5 h-3.5" />, label: t('prod.powerPlant', count), hint: '' };
    case 'factory':
      return { icon: <Factory className="w-3.5 h-3.5" />, label: t('prod.factoryBuild', count), hint: '' };
    default:
      return { icon: PAD_ICONS[o.kind], label: `${t(`building.${o.kind}` as MessageKey)} (${o.count}/${o.max})`, hint: t(`pad.desc.${o.kind}` as MessageKey) };
  }
}

function price(o: BuildOption): string {
  if (o.free) return t('prod.emergencyFree');
  const parts = [`${o.metal} ${t('unit.metalShort')}`];
  if (o.components) parts.push(`${o.components} ${t('unit.componentsShort')}`);
  if (o.crystals) parts.push(t('console.crystals', { n: o.crystals }));
  if (o.sec) parts.push(t('unit.sec', { n: o.sec }));
  return parts.join(' · ');
}

const BuildButton: React.FC<{ option: BuildOption; hasFactory: boolean; onClick: () => void }> = ({ option, hasFactory, onClick }) => {
  const { icon, label, hint } = describe(option, hasFactory);
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!option.ok}
      title={option.reason || hint}
      className="flex items-center justify-between px-2 py-1.5 rounded-md bg-slate-800/70 border border-white/10 hover:bg-teal-700/40 hover:border-teal-400/40 disabled:opacity-40 disabled:hover:bg-slate-800/70 transition text-left"
    >
      <span className="flex items-center gap-1.5 text-slate-100 min-w-0">
        {icon} {label}
      </span>
      <span className="text-[10px] text-amber-200 tabular-nums shrink-0">{price(option)}</span>
    </button>
  );
};
