import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Crosshair,
  FlaskConical,
  Gauge,
  Mic,
  MicOff,
  Radar,
  Send,
  Shield,
  X,
} from "lucide-react";
import {
  MODULES_CATALOG,
  chassisName,
  partDescription,
  partName,
} from "../../shared/config/catalog";
import { ORDER_MAX } from "../../shared/protocol";
import { GameClient } from "../game/GameClient";
import { AgentId } from "../../shared/types/agent";
import { ModuleCategory } from "../../shared/types/robot";
import { EngineerPortrait, TacticianPortrait } from "./Portraits";
import { RobotVisualizer } from "./RobotVisualizer";
import { TrialPanel } from "./TrialPanel";
import { StatBar, fmtCoins } from "./ui";
import { MessageKey, t } from "../../shared/i18n";

const QUICK: Record<AgentId, MessageKey[]> = {
  engineer: [
    "quick.engineer.1",
    "quick.engineer.2",
    "quick.engineer.3",
    "quick.engineer.4",
  ],
  tactician: [
    "quick.tactician.1",
    "quick.tactician.2",
    "quick.tactician.3",
    "quick.tactician.4",
  ],
};
const AGENT_NAME: Record<AgentId, MessageKey> = {
  engineer: "agent.engineer",
  tactician: "agent.tactician",
};
const CAT_ICON: Record<ModuleCategory, React.ReactNode> = {
  armor: <Shield />,
  weapon: <Crosshair />,
  engine: <Gauge />,
  utility: <Radar />,
};

/** One persistent agent workspace. Only its body scrolls; orders and approval stay on screen. */
export const AgentConsole: React.FC<{ ctrl: GameClient }> = ({ ctrl }) => {
  const [drafts, setDrafts] = useState<Record<AgentId, string>>({
    engineer: "",
    tactician: "",
  });
  const view = ctrl.view!;
  const agent = ctrl.activeAgent,
    proposal = view.proposal;
  const next = proposal?.design ?? null,
    shownView = next ?? view.serial,
    shown = shownView.design;
  const curBars = view.serial.bars,
    nextBars = next?.bars;
  const busy = view.busy[agent],
    voice = ctrl.voice;
  const chat = view.chat
    .filter((m) =>
      m.role === "commander"
        ? m.to === agent
        : m.role === agent || m.role === "system",
    )
    .slice(-6);
  const lastReply = [...chat].reverse().find((m) => m.role !== "commander");
  const logRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [chat.length, busy, agent]);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const order = drafts[agent].trim();
    if (!order || busy) return;
    ctrl.sendOrder(order);
    setDrafts((d) => ({ ...d, [agent]: "" }));
  };
  return (
    <div className="agent-workspace">
      <div className="agent-tabs" role="group" aria-label={t("layout.agent")}>
        {(["engineer", "tactician"] as AgentId[]).map((a) => (
          <button
            key={a}
            aria-pressed={agent === a}
            onClick={() => ctrl.setActiveAgent(a)}
          >
            {t(AGENT_NAME[a])}
          </button>
        ))}
      </div>
      <div className="agent-scroll">
        <div className="agent-status">
          <span>{busy ? t("common.thinking") : lastCallLine(ctrl, agent)}</span>
        </div>
        {proposal && agent === "engineer" ? (
          <>
            <div className="design-summary">
              <RobotVisualizer design={shown} width={88} height={78} />
              <div>
                <strong>{shown.name}</strong>
                <span>
                  {t("console.costLine", {
                    metal: shownView.metal,
                    comp: shownView.components,
                    sec: shownView.buildSec,
                  })}
                </span>
                <b className="text-amber-200">{t("console.proposal")}</b>
              </div>
            </div>
            <div className="proposal-diff">
              {proposal.diff.map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>
            <p className="design-cost">
              {t("console.costLine", {
                metal: shownView.metal,
                comp: shownView.components,
                sec: shownView.buildSec,
              })}
              {shownView.crystals > 0
                ? ` · ${t("console.crystals", { n: shownView.crystals })}`
                : ""}
            </p>
            {proposal.actions.length > 0 && (
              <ul className="proposal-orders">
                {proposal.actions.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            )}
            {proposal.warnings.map((w) => (
              <p className="proposal-warning" key={w}>
                <AlertTriangle />
                {w}
              </p>
            ))}
            <p className="proposal-hint">{t("console.voiceHint")}</p>
            <TrialPanel ctrl={ctrl} />
          </>
        ) : (
          <>
            <div className="agent-last-reply">
              {agent === "engineer" ? (
                <EngineerPortrait size={40} talking={busy || voice.speaking} />
              ) : (
                <TacticianPortrait size={40} talking={busy || voice.speaking} />
              )}
              <p aria-live="polite">
                {busy ? t("common.thinking") : lastReply?.text}
              </p>
            </div>
          </>
        )}
        <details className="agent-details">
          <summary>
            {t("layout.model")} · {shown.name}
          </summary>
          <div className="design-summary">
            <RobotVisualizer design={shown} width={100} height={84} />
            <div>
              <strong>{shown.name}</strong>
              <span>{chassisName(shown.chassisId)}</span>
              <b>
                {proposal?.design
                  ? t("console.proposal")
                  : t("console.inSeries")}
              </b>
            </div>
          </div>
          <StatBar
            label={t("bar.armor")}
            value={curBars.armor}
            next={nextBars?.armor}
          />
          <StatBar
            label={t("bar.power")}
            value={curBars.power}
            next={nextBars?.power}
          />
          <StatBar
            label={t("bar.speed")}
            value={curBars.speed}
            next={nextBars?.speed}
          />
          <StatBar
            label={t("bar.range")}
            value={curBars.range}
            next={nextBars?.range}
          />
          <p>
            {t("console.costLine", {
              metal: shownView.metal,
              comp: shownView.components,
              sec: shownView.buildSec,
            })}
          </p>
          <p>
            {shownView.mass}/{shownView.maxMass} {t("unit.kg")} ·{" "}
            {shownView.powerDraw}/{shownView.powerOutput} {t("unit.kw")}
          </p>
          <div className="module-slots">
            {Array.from({ length: shownView.slots }, (_, i) => {
              const m = MODULES_CATALOG[shown.modules[i]];
              return (
                <span
                  key={i}
                  title={
                    m
                      ? `${partName(m.id)}: ${partDescription(m.id)}`
                      : t("console.freeSlot")
                  }
                >
                  {m ? CAT_ICON[m.category] : null}
                </span>
              );
            })}
          </div>
        </details>
        <details className="agent-details">
          <summary>{t("layout.history")}</summary>
          <div
            ref={logRef}
            className="chat-history"
            role="log"
            aria-live="polite"
          >
            {chat.map((m) => (
              <p
                key={m.id}
                className={m.role === "commander" ? "commander-message" : ""}
              >
                {m.text}
              </p>
            ))}
          </div>
        </details>
        <div className="quick-orders">
          {QUICK[agent].map((q) => (
            <button
              key={q}
              disabled={busy}
              onClick={() => ctrl.sendOrder(t(q), agent, "quick")}
            >
              {t(q)}
            </button>
          ))}
        </div>
      </div>
      <div className="agent-footer">
        {voice.error && (
          <p className="voice-error" role="alert">
            {voice.error}
          </p>
        )}
        <form onSubmit={submit} className="order-form">
          <button
            type="button"
            className={`order-mic ${voice.listening ? "listening" : ""}`}
            onClick={() => ctrl.toggleListening()}
            aria-label={t(
              voice.listening ? "console.stopRec" : "console.voiceOrder",
            )}
          >
            {voice.listening ? <MicOff /> : <Mic />}
          </button>
          {voice.listening ? (
            <div className="live-transcript" aria-live="polite">
              {voice.transcript || t("console.listening")}
            </div>
          ) : (
            <input
              aria-label={t(
                agent === "engineer"
                  ? "console.placeholderEngineer"
                  : "console.placeholderTactician",
              )}
              maxLength={ORDER_MAX}
              value={drafts[agent]}
              onChange={(e) =>
                setDrafts((d) => ({ ...d, [agent]: e.target.value }))
              }
              placeholder={t(
                agent === "engineer"
                  ? "console.placeholderEngineer"
                  : "console.placeholderTactician",
              )}
            />
          )}
          <button
            type="submit"
            disabled={busy || !drafts[agent].trim()}
            aria-label={t("console.send")}
          >
            <Send />
          </button>
        </form>
        {proposal && agent === "engineer" && (
          <div className="proposal-actions">
            <button className="primary" onClick={() => ctrl.confirmProposal()}>
              <Check />
              {proposal.design ? t("console.approve") : t("console.execute")}
            </button>
            {proposal.design && (
              <button
                onClick={() => ctrl.startTrial()}
                disabled={
                  view.trial?.proposalId === proposal.id &&
                  view.trial.status === "running"
                }
                title={t("console.trialHint")}
              >
                <FlaskConical />
                {t("console.trial")}
              </button>
            )}
            <button
              onClick={() => ctrl.cancelProposal()}
              aria-label={t("common.cancel")}
            >
              <X />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
/** What the last answer cost, or just that the agent is there. */
function lastCallLine(ctrl: GameClient, agent: AgentId): string {
  const last = [...ctrl.view!.chat].reverse().find((m) => m.role === agent);
  return last?.coins
    ? t("console.lastCost", { coins: fmtCoins(last.coins) })
    : t("console.online");
}
