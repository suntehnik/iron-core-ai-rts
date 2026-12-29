import { estimateLLMCost } from '../config/tariffs';
import { ChatMessage, LLMSettings, ProductionProposal, TacticalDecision } from './types';
import { LLMMatchStats, classifyLLMError } from './llmStats';
import { GAME_BALANCE } from '../../shared/config/balance';
import { LLM_PROVIDERS } from './llm/providers';
import { GameState } from '../engine/GameState';
import { RobotBuilder, designSignature } from '../engine/RobotBuilder';
import { AgentId } from '../../shared/types/agent';
import { ProductionAction, TacticalPlan, Team } from '../../shared/types/game';
import { RobotDesign } from '../../shared/types/robot';
import { AIBilling, AIParticipant, Wallet, DecisionRateLimiter } from './AIBilling';
import { localCommanderDecision, localEngineer, localTactician } from './fallbacks';
import { llmGate } from './llm/gate';
import { LLMConnection, LLMError, LLMResponse, chatJSON, cloudReady } from './llm/LLMClient';
import { asString, describePlan, normalizeActions, normalizePlan } from './parsing';
import { PROMPTS_RU, PromptSet, parseCostLimitPct } from './prompts';
import { englishPrompts } from './promptsEn';
import { BattleLog } from './BattleLog';
import { ARENA_PROMPT_MAX, COMMANDER_INSTRUCTIONS_MAX, JournalEntry } from '../../shared/protocol';
import { getLanguage, t } from '../../shared/i18n';

/** 'ally' = the teal AI commander that replaces the human in AI-vs-AI mode. */
export type AgentKey = 'engineer' | 'tactician' | 'enemy' | 'ally';
/** 'human' — a player against an AI commander; 'spectator' — AI vs AI; 'arena' — player against player, each with a commander who runs the side by the player's prompt. */
export type DirectorMode = 'human' | 'spectator' | 'arena';

export interface AgentCallInfo {
  source: 'llm' | 'fallback';
  latencyMs: number;
  coins: number;
  error?: string;
  model?: string;
  at: number;
}

export interface DirectorEvents {
  chat(msg: ChatMessage): void;
  proposal(p: ProductionProposal | null): void;
  tactical(d: TacticalDecision): void;
  intercept(text: string, source: 'llm' | 'fallback', team: Team): void;
  changed(): void;
  /** The player confirmed or cancelled the engineer's proposal (by button or by an order in the chat). */
  decided?(decision: 'confirm' | 'cancel', p: ProductionProposal): void;
}

// Expected token budgets used for the pre-flight affordability check
const BUDGET = {
  engineer: { in: 1500, out: 320, max: 480 },
  tactician: { in: 900, out: 160, max: 280 },
  enemy: { in: 1600, out: 320, max: 480 },
  /** quick plan-only re-plan of an AI commander on battle events */
  replan: { in: 450, out: 90, max: 200 },
  /** a commander who runs a player's side in the arena: the scheduled review and the quick answer to battle events */
  arena: { in: 3600, out: 380, max: 900 },
  arenaQuick: { in: 1700, out: 260, max: 700 },
};

/** Commanders' full reports come every ~30 s in the background, so a slow (local) model may take its time. */
const COMMANDER_TIMEOUT_MS = 45000;
/** A re-plan on a battle event that arrives later than this is stale: the game AI keeps the last plan. */
const REPLAN_TIMEOUT_MS = 20000;
/** Arena: battle events this close to a scheduled review are left to it. */
const ARENA_REVIEW_SOON_SEC = 5;

interface AgentCallResult {
  res: LLMResponse | null;
  coins: number;
  /** for the server log */
  error?: string;
  /** refused by the player's own balance or match limit: the only failure a player is told the reason of */
  noCoins?: boolean;
}

/** Voice-friendly answers to a pending proposal, in every game language */
const CONFIRM_COMMAND = /^(да|подтвер|утвер|в серию|запуска|принято|ок\b|окей|yes|yep|confirm|approve|go ahead|ok\b|okay|sì|si\b|conferma|approva|in produzione|va bene)/;
const CANCEL_COMMAND = /^(нет|отмен|отбой|стоп|no\b|nope|cancel|stop|abort|annulla|ferma)/;

let msgCounter = 0;
const newId = (p: string) => `${p}_${Date.now().toString(36)}_${(msgCounter++).toString(36)}`;

/**
 * Orchestrates the GenAI agents. Agents are called only on new orders and significant
 * events, never per frame; between calls the game AI executes the last valid plan.
 */
export class AIDirector {
  public readonly billing: AIBilling;
  public busy: Record<AgentKey, boolean> = { engineer: false, tactician: false, enemy: false, ally: false };
  public lastCall: Record<AgentKey, AgentCallInfo | null> = { engineer: null, tactician: null, enemy: null, ally: null };
  public mode: DirectorMode = 'human';
  public pendingProposal: ProductionProposal | null = null;
  public lastTactical: TacticalDecision | null = null;
  public standingOrders: string[] = [];
  /** Instructions given before the match, per side: to the teal commander in AI-vs-AI, to the player's own commander in the arena */
  public commanderInstructions: Record<Team, string> = { player: '', enemy: '' };
  /** Outcomes of this match's LLM calls (counts and kinds only) for the match-end analytics */
  public readonly llmStats = new LLMMatchStats();

  private settings: LLMSettings;
  /** AI commanders' full strategic decisions, keyed by commander */
  private heartbeat = new DecisionRateLimiter(GAME_BALANCE.AI_COMMANDER_HEARTBEAT_SEC);
  /** Re-plans on battle events, keyed by side: the same pace for both (brief §10) */
  private replanCooldown = new DecisionRateLimiter(GAME_BALANCE.AI_EVENT_REPLAN_COOLDOWN_SEC);
  /** Anti-spam for the player's own orders, in real seconds: game time stands still while paused. */
  private orderCooldown = new DecisionRateLimiter(GAME_BALANCE.AI_PLAYER_ORDER_COOLDOWN_SEC);
  /** Event watermark per side: significant events counted so far, and the last event id already handled */
  private seenSignificant = { player: 0, enemy: 0 };
  private handledEventId: Record<Team, number> = { player: 0, enemy: 0 };
  /** arena: re-plans on battle events between the scheduled reviews */
  private arenaCooldown = new DecisionRateLimiter(GAME_BALANCE.AI_ARENA_REPLAN_COOLDOWN_SEC);
  /** arena: the journal of this side, and what its commander remembers */
  public battleLog = new BattleLog();
  private logTimer = 0;
  /** arena: the commander has made a decision by the player's prompt at least once */
  private commanded = false;
  private macroTimer = 0;
  private generation = 0;

  constructor(
    settings: LLMSettings,
    private events: DirectorEvents,
    /** the side whose player gives this director orders (each arena player has a director of their own) */
    public readonly humanTeam: Team = 'player',
    wallet?: Wallet,
  ) {
    this.settings = settings;
    this.billing = new AIBilling(settings.matchCoinLimit, wallet);
    this.billing.chargeEnemyToPlayer = settings.chargeEnemyToPlayer;
  }

  updateSettings(s: LLMSettings) {
    this.settings = s;
    this.billing.setMatchLimit(s.matchCoinLimit);
    this.billing.chargeEnemyToPlayer = s.chargeEnemyToPlayer;
    this.events.changed();
  }

  get connection(): LLMConnection {
    const { provider, apiKey, model, baseUrl, routing } = this.settings;
    return { provider, apiKey, model, baseUrl, routing };
  }

  /** Prompts in the player's language. */
  private get prompts(): PromptSet {
    const lang = getLanguage();
    if (lang === 'ru') return PROMPTS_RU;
    return englishPrompts({ replyLanguage: lang === 'it' ? 'Italian' : 'English' });
  }

  cloudEnabled(): boolean {
    return cloudReady(this.connection);
  }

  /** Called when a match restarts: in-flight replies from the old match are ignored. */
  resetMatch() {
    this.generation++;
    this.busy = { engineer: false, tactician: false, enemy: false, ally: false };
    this.lastCall = { engineer: null, tactician: null, enemy: null, ally: null };
    this.pendingProposal = null;
    this.lastTactical = null;
    this.standingOrders = [];
    this.arenaCooldown.reset();
    this.battleLog = new BattleLog();
    this.logTimer = 0;
    this.commanded = false;
    this.heartbeat.reset();
    this.replanCooldown.reset();
    this.orderCooldown.reset();
    this.seenSignificant = { player: 0, enemy: 0 };
    this.handledEventId = { player: 0, enemy: 0 };
    this.billing.resetMatch();
    this.llmStats.reset();
    this.events.changed();
  }

  /** Cheap per-frame check for autonomous triggers. */
  update(state: GameState, dt: number) {
    if (state.isPaused || state.gameOver) return;

    if (this.mode === 'arena') return this.updateArena(state, dt);

    // Baseline game AI for the opponent's economy (runs regardless of LLM availability)
    const spectator = this.mode === 'spectator';
    this.macroTimer -= dt;
    if (this.macroTimer <= 0) {
      this.macroTimer = 3;
      this.baselineMacro(state, 'enemy');
      if (spectator) this.baselineMacro(state, 'player');
    }

    // AI commanders: the enemy always; the teal side too in AI-vs-AI mode, by the same rules
    // (brief §10). A local server answers one request at a time, so in AI-vs-AI the two take turns
    // instead of querying the model at once; whoever reported longer ago goes first.
    const commanders: Team[] = spectator
      ? (['enemy', 'player'] as Team[]).sort((a, b) => this.heartbeat.lastAt(commanderKey(a)) - this.heartbeat.lastAt(commanderKey(b)))
      : ['enemy'];
    const commanderBusy = (team: Team) => (spectator ? this.busy.enemy || this.busy.ally : this.busy[commanderKey(team)]);
    const commandersThink = this.settings.enemyUsesLLM && this.cloudEnabled();

    // 1. A full report that is due goes first: it covers the events seen so far, and quick re-plans
    //    must not starve design and economy when the model is busy with a heavy battle
    for (const team of commanders) {
      const key = commanderKey(team);
      const first = GAME_BALANCE.AI_FIRST_ENEMY_DECISION_SEC + (team === 'player' ? 6 : 0);
      if (commanderBusy(team) || state.gameTime < first || !this.heartbeat.ready(key, state.gameTime)) continue;
      this.heartbeat.mark(key, state.gameTime);
      this.markEventsHandled(state, team);
      void this.decideCommander(state, team);
    }
    // 2. Battle events: a quick plan-only re-plan (the rule-based commander has no use for it)
    for (const team of commanders) {
      const trigger = this.takeEventTrigger(state, team, commandersThink, commanderBusy(team));
      if (trigger) void this.replanCommander(state, team, trigger);
    }
    if (!spectator) this.updateTactician(state); // AI vs AI has no human orders and no player-side tactician
  }

  /** Autonomous plan reviews of the human side on battle events. */
  private updateTactician(state: GameState) {
    const trigger = this.takeEventTrigger(state, this.humanTeam, this.settings.autonomousTactics && this.cloudEnabled(), this.busy.tactician);
    if (trigger) void this.autonomousTactical(state, trigger);
  }

  /**
   * Significant battle events of a side → the text of one re-plan call, or null if it is not time yet.
   * A burst is gathered for AI_EVENT_BATCH_SEC and sent at once, no more often than
   * AI_EVENT_REPLAN_COOLDOWN_SEC; events that arrive while a call is in flight wait for it.
   */
  private takeEventTrigger(state: GameState, team: Team, canReplan: boolean, busy: boolean): string | null {
    if (state.significantCounter[team] <= this.seenSignificant[team]) return null;
    const after = this.handledEventId[team];
    const fresh = canReplan ? state.events.filter(e => e.team === team && e.significant && e.id > after) : [];
    if (!fresh.length) {
      this.markEventsHandled(state, team);
      return null;
    }
    const cooldown = this.mode === 'arena' ? this.arenaCooldown : this.replanCooldown;
    // The burst is timed from its first event (events are stored newest first)
    const burstStart = fresh[fresh.length - 1].time;
    if (busy || state.gameTime - burstStart < GAME_BALANCE.AI_EVENT_BATCH_SEC || !cooldown.ready(team, state.gameTime)) return null;
    this.markEventsHandled(state, team);
    cooldown.mark(team, state.gameTime);
    return fresh
      .slice(0, 4)
      // the enemy commander names its models, and in the arena such a name could hide an order for ours
      .map(e => (this.mode === 'arena' && e.type === 'enemy_new_design' ? t('journal.newEnemyModel') : e.text))
      .join('; ');
  }

  private markEventsHandled(state: GameState, team: Team) {
    this.seenSignificant[team] = state.significantCounter[team];
    this.handledEventId[team] = state.events[0]?.id ?? 0;
  }

  setMode(mode: DirectorMode) {
    this.mode = mode;
    this.events.changed();
  }

  setCommanderInstructions(team: Team, text: string) {
    this.commanderInstructions[team] = text.trim().slice(0, this.mode === 'arena' ? ARENA_PROMPT_MAX : COMMANDER_INSTRUCTIONS_MAX);
    this.events.changed();
  }

  /** Baseline game AI economy for an AI-run side (runs regardless of LLM availability). */
  private baselineMacro(state: GameState, team: Team) {
    const econ = state.teams[team].economy;
    // ordered harvesters count too: they are already paid and on the factory line
    const harvesters = state.harvesterCount(team) + state.harvestersInProduction(team);
    // Economy first: grow mining over time so production does not starve harvesters
    // Harvesters take factory time from the army, so grow mining gradually and not while defenceless
    const army = state.fieldArmyCount(team);
    const targetHarvesters = Math.min(6, 2 + Math.floor(state.gameTime / 75));
    const canSpareFactory = army >= 3 || harvesters < 2 || !state.buildings.some(b => b.team === team && b.type === 'factory');
    if (harvesters < targetHarvesters && canSpareFactory && (econ.metal >= GAME_BALANCE.HARVESTER_COST_METAL || harvesters === 0)) {
      state.orderHarvester(team);
    }
    // A harvester builds each building and stops mining meanwhile: build with enough miners and not under fire
    const canBuild = state.harvesterCount(team) >= 3 && !state.baseUnderFire(team);
    if (canBuild && econ.powerEfficiency < 0.9 && econ.metal >= GAME_BALANCE.POWER_PLANT_COST_METAL) {
      const building = state.buildings.some(b => b.team === team && b.type === 'power_plant' && b.built < 1);
      if (!building) state.buildStructure(team, 'power_plant');
    }
    // Metal piling up while components are short → fabricate more components
    econ.componentReserve = econ.metal > 500 ? Math.max(econ.componentReserve, 350) : Math.min(econ.componentReserve, 220);
    if (state.buildingCount(team, 'factory') === 0 && state.harvesterCount(team) > 0 && econ.metal >= GAME_BALANCE.FACTORY_COST_METAL) {
      state.buildStructure(team, 'factory');
    }
  }

  // ───────────────────────────── Shared LLM call with billing ─────────────────────────────

  private async callAgent(
    participant: AIParticipant,
    service: 'production' | 'tactical',
    budget: { in: number; out: number; max: number },
    system: string,
    user: string,
    timeoutMs: number = service === 'tactical' ? 18000 : 25000,
  ): Promise<AgentCallResult> {
    if (!this.cloudEnabled()) {
      const off = LLM_PROVIDERS[this.settings.provider].protocol === 'none';
      if (!off) this.llmStats.fail('not_configured');
      return { res: null, coins: 0, error: off ? undefined : 'not configured' };
    }
    const afford = this.billing.canAfford(participant, estimateLLMCost(budget.in, budget.out));
    if (!afford.ok) {
      this.llmStats.fail('no_coins');
      return { res: null, coins: 0, error: afford.reason, noCoins: true };
    }

    const requestId = newId(`${participant}_${service}`);
    const started = performance.now();
    try {
      const res = await llmGate.run(() => chatJSON(this.connection, {
        system,
        user,
        maxTokens: budget.max,
        temperature: participant === 'enemy' ? 0.7 : 0.35,
        timeoutMs,
      }), timeoutMs);
      const coins = this.billing.recordLLM(requestId, participant, service, res.usage.tokensIn, res.usage.tokensOut, res.latencyMs);
      this.llmStats.ok(res.latencyMs);
      return { res, coins };
    } catch (e) {
      const err = e instanceof LLMError ? e : new LLMError('network', String(e));
      this.billing.recordError(participant, service, Math.round(performance.now() - started));
      this.llmStats.fail(classifyLLMError(err));
      this.log(`${participant}/${service} call failed: ${err.kind} ${err.message}`);
      return { res: null, coins: 0, error: err.message };
    }
  }

  // ───────────────────────────── Production agent ─────────────────────────────

  /** Returns the engineer's reply to this order (null if the match was restarted meanwhile). */
  async sendEngineerOrder(state: GameState, order: string): Promise<ChatMessage | null> {
    const text = order.trim();
    if (!text) return null;

    // Voice-friendly confirmation shortcuts handled locally (no inference needed)
    if (this.pendingProposal) {
      const p = text.toLowerCase();
      if (CONFIRM_COMMAND.test(p)) return this.confirmProposal(state);
      if (CANCEL_COMMAND.test(p)) return this.cancelProposal();
    }
    const refusal = this.orderRefusal('engineer');
    if (refusal) return refusal;

    this.busy.engineer = true;
    this.events.changed();
    const gen = this.generation;
    const current = state.teams[this.humanTeam].design;
    const prevStats = RobotBuilder.calculateStats(current);
    const pending = this.pendingProposal;

    let proposal: ProductionProposal;
    let call: AgentCallInfo;
    const { res, coins, error, noCoins } = await this.callAgent(
      'player',
      'production',
      BUDGET.engineer,
      this.prompts.engineerSystem,
      this.prompts.engineerUser(state, text, pending, this.humanTeam),
    );
    if (gen !== this.generation) return null;

    if (res) {
      let totalCoins = coins;
      let latency = res.latencyMs;
      let data = res.data;
      let normalized = data.design ? RobotBuilder.normalizeDesign(data.design, current, this.humanTeam) : null;
      const warnings: string[] = [];
      let repaired = false;

      // The game, not the model, checks the commander's cost cap
      const modelLimit = Number(data.costLimitPct);
      const costLimitPct = Number.isFinite(modelLimit) && data.costLimitPct !== null ? modelLimit : parseCostLimitPct(text);
      const maxCost = costLimitPct !== null ? Math.round(prevStats.metalCost * (1 + costLimitPct / 100)) : Infinity;
      const constraintErrors = (stats: ReturnType<typeof RobotBuilder.calculateStats>) => {
        const errs = [...stats.validationErrors];
        if (stats.metalCost > maxCost) {
          errs.push(t('dir.costOverCap', { cost: stats.metalCost, max: maxCost, pct: costLimitPct ?? 0, current: prevStats.metalCost }));
        }
        return errs;
      };

      // One repair round-trip when the model ignored a physical limit or the cost cap
      if (normalized) {
        const stats = RobotBuilder.calculateStats(normalized.design);
        const errs = constraintErrors(stats);
        if (errs.length) {
          const retry = await this.callAgent(
            'player',
            'production',
            BUDGET.engineer,
            this.prompts.engineerSystem,
            `${this.prompts.engineerUser(state, text, pending, this.humanTeam)}\n\n${this.prompts.engineerRepair(errs)}`,
          );
          if (gen !== this.generation) return null;
          if (retry.res) {
            totalCoins += retry.coins;
            latency += retry.res.latencyMs;
            const second = retry.res.data.design ? RobotBuilder.normalizeDesign(retry.res.data.design, current, this.humanTeam) : null;
            if (second) {
              normalized = second;
              data = { ...data, ...retry.res.data };
            }
          }
        }
        const finalStats = RobotBuilder.calculateStats(normalized.design);
        if (!finalStats.isValid) {
          const fix = RobotBuilder.repairDesign(normalized.design);
          normalized = { design: fix.design, dropped: normalized.dropped };
          repaired = true;
          if (fix.notes.length) warnings.push(t('dir.gameFixed', { notes: fix.notes.join('; ') }));
        }
        if (normalized.dropped.length) warnings.push(t('dir.droppedParts', { parts: normalized.dropped.join(', ') }));
        const cost = RobotBuilder.calculateStats(normalized.design).metalCost;
        if (cost > maxCost) {
          warnings.push(t('dir.costAboveCap', { cost, max: maxCost, pct: costLimitPct ?? 0 }));
        }
      }

      // A "new" design identical to the serial one is not a proposal worth confirming
      const design = normalized && designSignature(normalized.design) !== designSignature(current) ? normalized.design : null;
      if (normalized && !design) warnings.push(t('dir.unchanged'));
      // a laboratory needed on late levels, the crystal price where the map has crystals
      if (design) warnings.push(...state.designTechNotes(this.humanTeam, design));
      proposal = {
        id: newId('proposal'),
        order: text,
        replyRu: asString(data.reply, t('dir.done')),
        compromiseRu: asString(data.compromise) || undefined,
        design,
        stats: design ? RobotBuilder.calculateStats(design) : null,
        prevDesign: current,
        prevStats,
        actions: normalizeActions(data.actions),
        warnings,
        source: 'llm',
        repaired,
      };
      call = { source: 'llm', latencyMs: latency, coins: totalCoins, model: res.model, at: state.gameTime };
    } else {
      const draft = localEngineer(text, pending?.design ?? current);
      proposal = {
        id: newId('proposal'),
        order: text,
        replyRu: draft.reply,
        compromiseRu: draft.compromise || undefined,
        design: draft.design,
        stats: draft.design ? RobotBuilder.calculateStats(draft.design) : null,
        prevDesign: current,
        prevStats,
        actions: draft.actions,
        warnings: [...(error ? [noCoins ? t('dir.noCoins', { why: error }) : t('dir.badLink')] : []), ...(draft.design ? state.designTechNotes(this.humanTeam, draft.design) : [])],
        source: 'fallback',
        repaired: false,
      };
      call = { source: 'fallback', latencyMs: 0, coins: 0, error, at: state.gameTime };
    }

    this.lastCall.engineer = call;
    this.busy.engineer = false;
    // a building the level has not opened yet is dropped, and the player is told so instead of a false promise
    const screened = state.screenActions(proposal.actions);
    if (screened.notes.length) {
      proposal.actions = screened.actions;
      proposal.warnings.push(...screened.notes);
      proposal.replyRu = `${proposal.replyRu.replace(/[.\s]+$/, '')}. ${screened.notes.join('. ')}.`;
    }
    const hasContent = !!proposal.design || proposal.actions.length > 0;
    this.pendingProposal = hasContent ? proposal : null;
    const reply = this.say({
      id: newId('eng'),
      role: 'engineer',
      text: proposal.compromiseRu
        ? t('dir.compromise', { reply: proposal.replyRu, compromise: proposal.compromiseRu.replace(/[.\s]+$/, '') })
        : proposal.replyRu,
      timestamp: Date.now(),
      source: proposal.source,
      latencyMs: call.latencyMs,
      costCoins: call.coins,
    });
    this.events.proposal(this.pendingProposal);
    this.events.changed();
    return reply;
  }

  confirmProposal(state: GameState): ChatMessage | null {
    const p = this.pendingProposal;
    if (!p) return null;
    const results: string[] = [];
    if (p.design) {
      state.setDesign(this.humanTeam, p.design);
      results.push(t('dir.approved', { name: p.design.name }));
    }
    // what the base cannot pay for yet waits in the order queue instead of being refused
    for (const a of p.actions) results.push(state.applyAgentAction(this.humanTeam, a));
    this.pendingProposal = null;
    this.events.decided?.('confirm', p);
    this.events.proposal(null);
    const reply = this.say({ id: newId('confirm'), role: 'engineer', text: `${results.join('. ')}.`, timestamp: Date.now(), source: 'local' });
    this.events.changed();
    return reply;
  }

  cancelProposal(): ChatMessage | null {
    const p = this.pendingProposal;
    if (!p) return null;
    this.pendingProposal = null;
    this.events.decided?.('cancel', p);
    this.events.proposal(null);
    const reply = this.say({ id: newId('cancel'), role: 'engineer', text: t('dir.cancelled'), timestamp: Date.now(), source: 'local' });
    this.events.changed();
    return reply;
  }

  /**
   * A player order the agent cannot take right now gets an answer instead of vanishing:
   * the commander's message is already in the chat and is waiting for a reply.
   */
  private orderRefusal(agent: AgentId): ChatMessage | null {
    const now = performance.now() / 1000;
    let text: string | null = null;
    if (this.busy[agent]) text = t('dir.busy');
    else if (!this.orderCooldown.ready(agent, now)) {
      text = t('dir.cooldown', { n: GAME_BALANCE.AI_PLAYER_ORDER_COOLDOWN_SEC });
    }
    if (text) return this.say({ id: newId('wait'), role: agent, text, timestamp: Date.now(), source: 'local' });
    this.orderCooldown.mark(agent, now);
    return null;
  }

  private say(msg: ChatMessage): ChatMessage {
    this.events.chat(msg);
    return msg;
  }

  // ───────────────────────────── Combat-control agent ─────────────────────────────

  /** Returns the tactician's reply to this order (null if the match was restarted meanwhile). */
  async sendTacticalOrder(state: GameState, order: string): Promise<ChatMessage | null> {
    const text = order.trim();
    if (!text) return null;
    const refusal = this.orderRefusal('tactician');
    if (refusal) return refusal;
    this.standingOrders = [...this.standingOrders, text].slice(-3);
    return this.runTactical(state, text, null);
  }

  private async autonomousTactical(state: GameState, trigger: string) {
    await this.runTactical(state, null, trigger);
  }

  private async runTactical(state: GameState, order: string | null, trigger: string | null): Promise<ChatMessage | null> {
    this.busy.tactician = true;
    this.events.changed();
    const gen = this.generation;
    const prev = state.teams[this.humanTeam].plan;
    const { res, coins, error, noCoins } = await this.callAgent(
      'player',
      'tactical',
      BUDGET.tactician,
      this.prompts.tacticianSystem,
      this.prompts.tacticianUser(state, order, this.standingOrders, trigger, this.humanTeam),
    );
    if (gen !== this.generation) return null;
    this.busy.tactician = false;

    let decision: TacticalDecision | null = null;
    if (res) {
      const plan = normalizePlan(res.data.plan, prev, order ? 'player' : 'agent');
      decision = { replyRu: asString(res.data.reply, t('dir.planUpdated')), plan, previous: prev, source: 'llm', autonomous: !order };
      this.lastCall.tactician = { source: 'llm', latencyMs: res.latencyMs, coins, model: res.model, at: state.gameTime };
    } else if (order) {
      const local = localTactician(order, prev);
      decision = {
        replyRu: error ? `${local.reply} ${noCoins ? t('dir.noCoins', { why: error }) : t('dir.badLink')}` : local.reply,
        plan: local.plan,
        previous: prev,
        source: 'fallback',
        autonomous: false,
      };
      this.lastCall.tactician = { source: 'fallback', latencyMs: 0, coins: 0, error, at: state.gameTime };
    } else {
      // Autonomous re-plan impossible: keep executing the last valid plan with the game AI
      this.lastCall.tactician = { source: 'fallback', latencyMs: 0, coins: 0, error, at: state.gameTime };
      this.events.changed();
      return null;
    }

    const changed = planChanged(prev, decision.plan);
    let reply: ChatMessage | null = null;
    if (changed || order) {
      state.setPlan(this.humanTeam, decision.plan);
      this.lastTactical = decision;
      this.events.tactical(decision);
      reply = this.say({
        id: newId('tac'),
        role: 'tactician',
        text: decision.autonomous ? t('dir.autonomous', { reply: decision.replyRu }) : decision.replyRu,
        timestamp: Date.now(),
        source: decision.source,
        latencyMs: this.lastCall.tactician?.latencyMs,
        costCoins: coins,
      });
    }
    this.events.changed();
    return reply;
  }

  revertTactical(state: GameState) {
    const d = this.lastTactical;
    if (!d) return;
    state.setPlan(this.humanTeam, { ...d.previous, source: 'player' });
    this.lastTactical = null;
    this.events.chat({ id: newId('revert'), role: 'tactician', text: t('dir.reverted'), timestamp: Date.now(), source: 'local' });
    this.events.changed();
  }

  setManualPlan(state: GameState, patch: Partial<TacticalPlan>) {
    const prev = state.teams[this.humanTeam].plan;
    const plan = normalizePlan({ ...prev, ...patch, summary: undefined }, prev, 'player');
    state.setPlan(this.humanTeam, plan);
    this.events.changed();
  }

  // ───────────────────────────── Enemy commander ─────────────────────────────

  private async decideCommander(state: GameState, team: Team) {
    const key = commanderKey(team);
    const participant: AIParticipant = team === 'enemy' ? 'enemy' : 'ally';
    const vsAI = this.mode === 'spectator';
    this.busy[key] = true;
    const gen = this.generation;
    // In AI-vs-AI both commanders follow the same switch, so neither side gets a smarter brain
    const useCloud = this.settings.enemyUsesLLM && this.cloudEnabled();
    let taunt = '';
    let design: RobotDesign | null = null;
    let plan: TacticalPlan | null = null;
    let actions: ProductionAction[] = [];
    let source: 'llm' | 'fallback' = 'fallback';
    const current = () => state.teams[team];

    if (useCloud) {
      const { res, coins, error } = await this.callAgent(
        participant,
        'tactical',
        BUDGET.enemy,
        this.prompts.commanderSystem(team, vsAI, this.commanderInstructions[team]),
        this.prompts.commanderUser(state, team, this.commanderInstructions[team]),
        COMMANDER_TIMEOUT_MS,
      );
      if (gen !== this.generation) return;
      if (res) {
        source = 'llm';
        taunt = asString(res.data.taunt) || asString(res.data.reply) || asString(res.data.message);
        const n = res.data.design ? RobotBuilder.normalizeDesign(res.data.design, current().design, team) : null;
        if (n) design = RobotBuilder.calculateStats(n.design).isValid ? n.design : RobotBuilder.repairDesign(n.design).design;
        plan = res.data.plan ? normalizePlan(res.data.plan, current().plan, 'agent') : null;
        actions = normalizeActions(res.data.actions);
        this.lastCall[key] = { source: 'llm', latencyMs: res.latencyMs, coins, model: res.model, at: state.gameTime };
      } else {
        this.lastCall[key] = { source: 'fallback', latencyMs: 0, coins: 0, error, at: state.gameTime };
      }
    }

    if (source === 'fallback') {
      const draft = localCommanderDecision(state, team);
      taunt = draft.taunt;
      design = draft.design;
      plan = draft.plan;
      actions = draft.actions;
      if (!useCloud) this.lastCall[key] = { source: 'fallback', latencyMs: 0, coins: 0, at: state.gameTime };
    }

    if (gen !== this.generation || state.gameOver) {
      this.busy[key] = false;
      return;
    }
    // campaign levels limit the enemy's chassis: a design outside them is refitted or dropped
    if (design) design = state.fitDesign(team, design);
    if (design && designSignature(design) !== designSignature(current().design)) state.setDesign(team, design);
    if (plan) state.setPlan(team, plan);
    // a model's unaffordable order waits in the queue; the rule-based commander orders only what it can pay for
    for (const a of actions) {
      if (source === 'llm') state.applyAgentAction(team, a);
      else state.applyProductionAction(team, a);
    }
    if (taunt) this.events.intercept(taunt, source, team);
    this.busy[key] = false;
    this.events.changed();
  }

  /**
   * Quick re-plan of an AI commander on battle events: only the army plan, from a short context.
   * If the model fails or is late, the game AI keeps executing the last valid plan.
   */
  private async replanCommander(state: GameState, team: Team, trigger: string) {
    const key = commanderKey(team);
    const participant: AIParticipant = team === 'enemy' ? 'enemy' : 'ally';
    this.busy[key] = true;
    const gen = this.generation;
    const { res, coins, error } = await this.callAgent(
      participant,
      'tactical',
      BUDGET.replan,
      this.prompts.replanSystem(team, this.mode === 'spectator', this.commanderInstructions[team]),
      this.prompts.replanUser(state, team, trigger, this.commanderInstructions[team]),
      REPLAN_TIMEOUT_MS,
    );
    if (gen !== this.generation) return;
    this.busy[key] = false;
    if (!res) {
      this.lastCall[key] = { source: 'fallback', latencyMs: 0, coins: 0, error, at: state.gameTime };
      this.events.changed();
      return;
    }
    this.lastCall[key] = { source: 'llm', latencyMs: res.latencyMs, coins, model: res.model, at: state.gameTime };
    if (!state.gameOver && res.data.plan) state.setPlan(team, normalizePlan(res.data.plan, state.teams[team].plan, 'agent'));
    const taunt = asString(res.data.taunt);
    if (taunt && !state.gameOver) this.events.intercept(taunt, 'llm', team);
    this.events.changed();
  }

  // ───────────────────────────── Arena commander ─────────────────────────────

  /**
   * Each arena player's side is run by a commander of its own: a review every
   * AI_COMMANDER_HEARTBEAT_SEC and quick re-plans on battle events in between.
   */
  private updateArena(state: GameState, dt: number) {
    const team = this.humanTeam;
    const key = commanderKey(team);
    this.logTimer -= dt;
    if (this.logTimer <= 0) {
      this.logTimer = 1;
      if (this.battleLog.observe(state, team)) this.events.changed();
    }
    // Mining is the commander's business: the player may have rules for it. The game steps in only
    // while the commander is out of reach, or the base would starve.
    this.macroTimer -= dt;
    if (this.macroTimer <= 0 && this.lastCall[key]?.source === 'fallback') {
      this.macroTimer = 3;
      this.baselineMacro(state, team);
    }
    const now = state.gameTime;
    if (!this.busy[key] && now >= GAME_BALANCE.AI_ARENA_FIRST_DECISION_SEC && this.heartbeat.ready(key, now)) {
      this.heartbeat.mark(key, now);
      this.markEventsHandled(state, team);
      void this.commandArena(state, null);
    }
    // events just before a review wait for it: it sees them too and decides more
    const reviewSoon = this.reviewIn(state) < ARENA_REVIEW_SOON_SEC;
    const trigger = this.takeEventTrigger(state, team, this.cloudEnabled(), this.busy[key] || reviewSoon);
    if (trigger) void this.commandArena(state, trigger);
  }

  /** Seconds until the next scheduled review of the arena commander. */
  reviewIn(state: GameState): number {
    return this.heartbeat.secondsUntil(commanderKey(this.humanTeam), state.gameTime);
  }

  /** One decision of the arena commander; `trigger` — battle events that ask for a quick, plan-only one. */
  private async commandArena(state: GameState, trigger: string | null) {
    const team = this.humanTeam;
    const key = commanderKey(team);
    const log = this.battleLog;
    const quick = trigger !== null;
    this.busy[key] = true;
    this.events.changed();
    const gen = this.generation;
    const { res, coins, error, noCoins } = await this.callAgent(
      'player',
      'tactical',
      quick ? BUDGET.arenaQuick : BUDGET.arena,
      this.prompts.arenaSystem(quick),
      this.prompts.arenaUser(state, team, log.memory(state), this.commanderInstructions[team], trigger),
      quick ? REPLAN_TIMEOUT_MS : COMMANDER_TIMEOUT_MS,
    );
    if (gen !== this.generation) return;
    this.busy[key] = false;
    if (state.gameOver) return;
    if (res) {
      this.lastCall[key] = { source: 'llm', latencyMs: res.latencyMs, coins, model: res.model, at: state.gameTime };
      const orders = this.carryOut(state, team, {
        design: quick || !res.data.design ? null : (RobotBuilder.normalizeDesign(res.data.design, state.teams[team].design, team)?.design ?? null),
        plan: res.data.plan ? normalizePlan(res.data.plan, state.teams[team].plan, 'agent') : null,
        actions: quick ? [] : normalizeActions(res.data.actions),
      });
      this.commanded = true;
      const text = (field: string, max: number) => asString(res.data[field]).slice(0, max);
      const cause: JournalEntry['cause'] = quick ? 'battle' : log.lastDecision ? 'review' : 'start';
      log.decision(state, team, {
        cause,
        text: text('report', 400) || state.teams[team].plan.summaryRu,
        check: text('check', 500),
        strategy: text('strategy', 400),
        orders,
      });
    } else if (!quick) {
      const wasInTouch = this.lastCall[key]?.source !== 'fallback';
      this.lastCall[key] = { source: 'fallback', latencyMs: 0, coins: 0, error, at: state.gameTime };
      if (wasInTouch) log.event(state.gameTime, t(noCoins ? 'journal.noCoins' : 'journal.outOfTouch'), true, false);
      // A plan made by the player's prompt stays in force. Only a side that never had one is run by the book.
      if (!this.commanded) {
        const { design, plan, actions } = localCommanderDecision(state, team, 'player');
        const orders = this.carryOut(state, team, { design, plan, actions });
        log.decision(state, team, { cause: log.lastDecision ? 'review' : 'start', text: t('journal.byBook'), orders });
      }
    }
    this.events.changed();
  }

  /** Applies a decision; returns what was ordered, in words. */
  private carryOut(state: GameState, team: Team, d: { design: RobotDesign | null; plan: TacticalPlan | null; actions: ProductionAction[] }): string[] {
    const orders: string[] = [];
    const current = state.teams[team];
    let { design } = d;
    if (design && !RobotBuilder.calculateStats(design).isValid) design = RobotBuilder.repairDesign(design).design;
    if (design) design = state.fitDesign(team, design);
    if (design && designSignature(design) !== designSignature(current.design)) {
      state.setDesign(team, design);
      orders.push(t('journal.newModel', { name: design.name }));
    }
    if (d.plan) {
      if (planChanged(current.plan, d.plan)) orders.push(describePlan(d.plan));
      state.setPlan(team, d.plan);
    }
    // what the base cannot pay for yet waits in the order queue
    for (const a of d.actions) if (!isIdle(state, team, a)) orders.push(state.applyAgentAction(team, a));
    return orders;
  }

  private log(text: string) {
    if (!process.env.VITEST) console.warn(`[agents] ${text}`);
  }
}

function planChanged(a: TacticalPlan, b: TacticalPlan): boolean {
  return (
    a.stance !== b.stance ||
    a.engagementRange !== b.engagementRange ||
    a.targetPriority !== b.targetPriority ||
    a.retreatHpThreshold !== b.retreatHpThreshold ||
    a.guardHarvesters !== b.guardHarvesters
  );
}

/** Models like to repeat settings that already stand: such an "order" would only litter the journal. */
function isIdle(state: GameState, team: Team, a: ProductionAction): boolean {
  const e = state.teams[team].economy;
  switch (a.type) {
    case 'set_batch_size':
      return a.size === e.batchSize;
    case 'set_component_reserve':
      return a.amount === e.componentReserve;
    case 'set_crystal_reserve':
      return a.amount === e.crystalReserve;
    case 'set_production':
      return state.buildings.filter(b => b.team === team && b.type === 'factory').every(f => f.paused === a.paused);
    default:
      return false;
  }
}

function commanderKey(team: Team): 'enemy' | 'ally' {
  return team === 'enemy' ? 'enemy' : 'ally';
}
