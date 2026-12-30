import React from "react";
import { fieldName } from "../../shared/config/arenaFields";
import {
  Box,
  Clock,
  Cog,
  Flag,
  Gem,
  Menu,
  Pause,
  Play,
  Users,
  Zap,
} from "lucide-react";
import { GameClient } from "../game/GameClient";
import { formatTime } from "./ui";
import { t } from "../../shared/i18n";

const Resource: React.FC<{
  icon: React.ReactNode;
  value: React.ReactNode;
  label: string;
  warn?: boolean;
}> = ({ icon, value, label, warn }) => (
  <div
    className={`hud-resource ${warn ? "is-warning" : ""}`}
    title={label}
    aria-label={`${label}: ${value}`}
  >
    {icon}
    <div>
      <strong>{value}</strong>
      <span>{label.split(":")[0]}</span>
    </div>
  </div>
);

export const TopBar: React.FC<{
  ctrl: GameClient;
}> = ({ ctrl }) => {
  const s = ctrl.view!,
    e = s.economy;
  return (
    <>
      <header className="hud-top hud-panel" aria-label={t("layout.controls")}>
        <div className="hud-resources">
          <Resource
            icon={<Box />}
            value={e.metal}
            label={t("top.metal")}
          />
          <Resource
            icon={<Cog />}
            value={e.components}
            label={t("top.components")}
          />
          <Resource
            icon={<Zap />}
            value={`${e.powerDemand}/${e.powerCapacity}`}
            label={t("top.power")}
            warn={!e.powerOk}
          />
          {s.crystals && (
            <Resource
              icon={<Gem />}
              value={e.crystals}
              label={t("top.crystals")}
            />
          )}
          <Resource
            icon={<Users />}
            value={`${e.army}/${e.armyMax}`}
            label={t("top.armySub")}
          />
        </div>
        <div className="hud-time" title={t("top.time")}>
          <Clock />
          <strong>{formatTime(ctrl.gameTime)}</strong>
        </div>
        <div className="hq-pair">
          <BaseHp
            label={t("top.ourHq")}
            pct={s.hq.own}
            team="player"
          />
          <BaseHp
            label={s.opponent?.nickname ?? t("top.enemyHq")}
            pct={s.hq.enemy}
            team="enemy"
          />
        </div>
        {s.mode === "arena" && (
          <span className="hud-level">
            <Flag />
            {fieldName(s.field)}
          </span>
        )}
        {s.level && (
          <span className="hud-level">
            <Flag />
            {t("campaign.levelShort", { n: s.level })}
          </span>
        )}
      </header>
      <div className="hud-top-actions">
        {s.mode !== "arena" && (
          <button
            className="hud-panel hud-square"
            onClick={() => ctrl.togglePause()}
            aria-label={s.paused ? t("top.resume") : t("top.pause")}
          >
            {s.paused ? <Play /> : <Pause />}
          </button>
        )}
        <button
          id="match-menu-trigger"
          className="hud-panel hud-square"
          onClick={() => ctrl.backToMenu()}
          aria-label={t("layout.menu")}
          aria-expanded={ctrl.menuOpen}
        >
          <Menu />
        </button>
      </div>
    </>
  );
};
const BaseHp: React.FC<{ label: string; pct: number; team: string }> = ({
  label,
  pct,
  team,
}) => (
  <div className={`hq-status ${team}`} aria-label={`${label}: ${pct}%`}>
    <div>
      <span>{label}</span>
      <strong>{pct}%</strong>
    </div>
    <div className="hq-track">
      <div style={{ width: `${pct}%` }} />
    </div>
  </div>
);
