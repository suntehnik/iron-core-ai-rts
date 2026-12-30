import { CoinPackId } from '../../shared/config/coins';
import { ARENA_FIELDS } from '../../shared/config/arenaFields';
import { ENDLESS_FROM } from '../../shared/config/levels';
import { GAME_BALANCE } from '../../shared/config/balance';
import { LANGS, Lang, MessageKey, getLanguage, languageFromLocale, setLanguage, t } from '../../shared/i18n';
import {
  COMMANDER_INSTRUCTIONS_MAX,
  ClientMessage,
  EconomyAction,
  GameMode,
  LobbyView,
  MatchView,
  ARENA_PROMPT_MAX,
  Journal,
  JournalSummary,
  PROTOCOL_VERSION,
  PlanPatch,
  PlayerProfile,
  PlayerSettings,
  ServerMessage,
} from '../../shared/protocol';
import { AgentId } from '../../shared/types/agent';
import { OutcomeKind, PlanField, analytics, durationBucket } from '../analytics';
import { sounds } from '../audio/SoundEffects';
import { voiceService } from '../audio/VoiceService';
import { OpenSocket, Socket, openWebSocket } from '../net/socket';
import type { SceneManager } from '../rendering/SceneManager';
import { World } from './World';

const TOKEN_KEY = 'ironcore_token';
const LANGUAGE_KEY = 'ironcore_lang';
const MUTED_KEY = 'ironcore_muted';
const ALLY_INSTRUCTIONS_KEY = 'ironcore_ally_instructions_v1';
const ARENA_FIELD_KEY = 'ironcore_arena_field_v1';
const ARENA_INSTRUCTIONS_KEY = 'ironcore_arena_instructions_v1';
/** Saved by the version that ran in the browser alone: progress moves to the account, the rest is deleted. */
const OLD_CAMPAIGN_KEY = 'ironcore_campaign_v1';
const OLD_KEYS = [OLD_CAMPAIGN_KEY, 'ironcore_settings_v2', 'ironcore_test_wallet_v1'];

const storage = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* private mode: lasts this visit */
    }
  },
  remove(key: string) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};

function applyLanguage(lang: Lang) {
  setLanguage(lang);
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

function oldCampaign(): { unlocked: number; best: Record<number, number> } | undefined {
  try {
    const p = JSON.parse(storage.get(OLD_CAMPAIGN_KEY) ?? 'null');
    return p && typeof p.unlocked === 'number' ? { unlocked: p.unlocked, best: p.best ?? {} } : undefined;
  } catch {
    return undefined;
  }
}

/** crypto.randomUUID needs https; a server on the local network is often plain http */
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');

export type NetState = 'connecting' | 'online' | 'lost' | 'replaced' | 'version';

export interface Notice {
  id: number;
  text: string;
  time: number;
  tone: 'warn' | 'info';
}

/**
 * The browser's side of the game: it keeps what the server last said, draws it and passes the
 * player's wishes on. No rule of the game lives here.
 */
export class GameClient {
  net: NetState = 'connecting';
  profile: PlayerProfile | null = null;
  online = 0;
  view: MatchView | null = null;
  world: World | null = null;
  lobby: LobbyView = { state: 'idle' };
  notices: Notice[] = [];
  menuOpen = false;
  activeAgent: AgentId = 'engineer';
  selectedLevel = 1;
  muted = storage.get(MUTED_KEY) === '1';
  /** Optional orders for the teal commander in AI vs AI, kept between visits */
  allyInstructions = storage.get(ALLY_INSTRUCTIONS_KEY) ?? '';
  /** The strategy for the player's own commander in the arena, kept between visits */
  arenaInstructions = storage.get(ARENA_INSTRUCTIONS_KEY) ?? '';
  /** the arena field to ask for: a campaign level's number, 0 — any; kept between visits */
  arenaField = ARENA_FIELDS.find(n => String(n) === storage.get(ARENA_FIELD_KEY)) ?? 0;
  /** saved arena fights: the pages loaded so far, and the one being read */
  journals: { list: JournalSummary[]; more: boolean; open: Journal | null } = { list: [], more: false, open: null };
  voice = { listening: false, transcript: '', speaking: false, supported: voiceService.isSupported(), error: '' };

  private socket: Socket | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private attempts = 0;
  /** a purchase whose answer has not come yet: asked again after a reconnect, counted once by the server */
  private purchase: { pack: CoinPackId; purchaseId: string } | null = null;
  private pausedBeforeMenu = false;

  private scene: SceneManager | null = null;
  private raf = 0;
  private lastFrame = 0;
  private uiTimer = 0;
  private version = 0;
  private listeners = new Set<() => void>();
  private nextId = 1;
  private soundBudget = 0;
  private heardShots = new Set<string>();
  private lastEvent = 0;

  /** the match analytics follows; its end is reported once */
  private tracked: string | null = null;
  private builtSeen = new Set<string>();
  private lastPlanTrack = { field: '', at: -Infinity };

  constructor(private open: OpenSocket = openWebSocket) {
    const saved = storage.get(LANGUAGE_KEY) as Lang | null;
    if (typeof window !== 'undefined') applyLanguage(saved && LANGS.includes(saved) ? saved : languageFromLocale(navigator.language));
    sounds.setMuted(this.muted);
    if (analytics.available) window.addEventListener('pagehide', () => this.endTracking('closed'));
  }

  // ───────────────────────────── Subscription (useSyncExternalStore) ─────────────────────────────

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = () => this.version;

  private bump() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  // ───────────────────────────── Connection ─────────────────────────────

  connect() {
    clearTimeout(this.retry);
    this.socket?.close();
    if (this.net !== 'lost') this.net = 'connecting';
    const socket: Socket = this.open({
      open: () => {
        if (this.socket !== socket) return;
        const token = storage.get(TOKEN_KEY) ?? undefined;
        this.send({ t: 'hello', version: PROTOCOL_VERSION, token, lang: getLanguage(), speech: voiceService.canSpeak(), campaign: token ? undefined : oldCampaign() });
      },
      message: data => {
        if (this.socket === socket) this.receive(JSON.parse(data) as ServerMessage);
      },
      closed: () => {
        if (this.socket !== socket) return;
        this.socket = null;
        if (this.net === 'replaced' || this.net === 'version') return;
        this.net = 'lost';
        this.lobby = { state: 'idle' };
        this.retry = setTimeout(() => this.connect(), Math.min(8000, 500 * 2 ** this.attempts++));
        this.bump();
      },
    });
    this.socket = socket;
    this.bump();
  }

  private send(msg: ClientMessage) {
    this.socket?.send(JSON.stringify(msg));
  }

  private receive(msg: ServerMessage) {
    switch (msg.t) {
      case 'welcome':
        if (msg.token) storage.set(TOKEN_KEY, msg.token);
        // the old settings could hold a player's own API key: it is not needed any more
        for (const key of OLD_KEYS) storage.remove(key);
        this.net = 'online';
        this.attempts = 0;
        this.online = msg.online;
        this.setProfile(msg.profile);
        this.selectedLevel = msg.profile.campaign.unlocked;
        if (this.purchase) this.send({ t: 'buy', ...this.purchase });
        break;
      case 'profile':
        this.setProfile(msg.profile);
        break;
      case 'match':
        this.enterMatch(msg.view, new World(msg.terrain));
        break;
      case 'sync':
        if (this.view) this.updateView({ ...this.view, ...msg.patch });
        break;
      case 'tick':
        this.world?.push(msg);
        this.hearShots(msg.shots);
        return; // drawn by the frame loop, not by React
      case 'lobby':
        this.lobby = msg.lobby;
        break;
      case 'journals':
        this.journals = { ...this.journals, list: [...this.journals.list, ...msg.list], more: msg.more };
        break;
      case 'journal':
        this.journals = { ...this.journals, open: msg.journal };
        break;
      case 'notice':
        this.notify(msg.text, msg.tone);
        return;
      case 'speak':
        this.speak(msg.text);
        break;
      case 'purchased':
        this.purchase = null;
        this.notify(t('shop.done', { n: msg.coins }), 'info');
        return;
      case 'error':
        if (msg.code === 'replaced' || msg.code === 'version') this.net = msg.code;
        else {
          if (msg.code === 'purchase_cap') this.purchase = null;
          this.notify(t(`net.err.${msg.code}` as MessageKey), 'warn');
        }
        break;
    }
    this.bump();
  }

  private setProfile(p: PlayerProfile) {
    const before = this.profile?.campaign.unlocked;
    this.profile = p;
    analytics.setUserProperty('highest_level', p.campaign.unlocked);
    if (before !== undefined && p.campaign.unlocked > before) analytics.track('campaign_progress', { level: before, unlocked: p.campaign.unlocked });
  }

  // ───────────────────────────── Match ─────────────────────────────

  get started(): boolean {
    return !!this.view?.started;
  }

  get mode(): GameMode {
    return this.view?.mode ?? 'human';
  }

  get gameTime(): number {
    return this.world?.time ?? 0;
  }

  private enterMatch(view: MatchView, world: World) {
    const same = this.view?.id === view.id;
    this.world = world;
    this.view = view;
    this.heardShots.clear();
    this.lastEvent = view.events[0]?.id ?? 0;
    if (view.level && !view.started) this.selectedLevel = view.level;
    this.scene?.reset();
    if (same) return; // back after a lost connection: the camera and the menu stay as they were
    this.menuOpen = false;
    this.notices = [];
    this.activeAgent = 'engineer';
    this.placeCamera();
    if (view.started) this.beginTracking(view);
  }

  private placeCamera() {
    if (!this.view) return;
    if (this.view.mode === 'spectator') this.scene?.overview();
    else this.scene?.showBase(this.view.home);
  }

  private updateView(view: MatchView) {
    const wasOver = !!this.view?.result;
    this.view = view;
    const fresh = view.events.filter(e => e.id > this.lastEvent);
    this.lastEvent = Math.max(this.lastEvent, ...fresh.map(e => e.id));
    if (fresh.some(e => e.type === 'batch_complete')) sounds.playBatchReady();
    this.trackBuilt(view);
    if (view.result && !wasOver) {
      this.menuOpen = false;
      this.endTracking(view.result.won ? 'won' : 'lost');
    }
  }

  start(mode: 'human' | 'spectator' = 'human') {
    sounds.playClick();
    this.send({ t: 'start', mode, level: this.selectedLevel, instructions: mode === 'spectator' ? this.allyInstructions : undefined });
  }

  selectLevel(level: number) {
    if (level < 1 || level > (this.profile?.campaign.unlocked ?? 1) || level === this.selectedLevel) return;
    this.selectedLevel = level;
    this.send({ t: 'level', level });
    analytics.track('level_pick', { level, unlocked: this.profile?.campaign.unlocked ?? 1 });
    this.bump();
  }

  nextLevel() {
    this.selectedLevel = Math.min(this.profile?.campaign.unlocked ?? 1, (this.view?.level ?? this.selectedLevel) + 1);
    this.start('human');
  }

  restart() {
    this.endTracking('restart');
    this.send({ t: 'restart' });
  }

  leaveMatch() {
    this.endTracking('quit');
    this.send({ t: 'leave' });
  }

  surrender() {
    this.menuOpen = false;
    this.send({ t: 'surrender' });
    this.bump();
  }

  togglePause() {
    if (this.view) this.send({ t: 'pause', paused: !this.view.paused });
  }

  /** The menu pauses a match against the AI; an arena fight goes on behind it. */
  backToMenu() {
    if (!this.view?.started || this.menuOpen) return;
    this.pausedBeforeMenu = this.view.paused;
    this.menuOpen = true;
    if (this.mode !== 'arena') this.send({ t: 'pause', paused: true });
    this.bump();
  }

  closeMenu() {
    if (!this.menuOpen) return;
    this.menuOpen = false;
    if (this.mode !== 'arena') this.send({ t: 'pause', paused: this.pausedBeforeMenu });
    this.bump();
  }

  setTimeScale(scale: number) {
    this.send({ t: 'timeScale', scale });
  }

  // ───────────────────────────── Arena, coins, account ─────────────────────────────

  findOpponent() {
    sounds.playClick();
    analytics.track('arena_lobby', { action: 'queue' });
    this.send({ t: 'queue', instructions: this.arenaInstructions, field: this.arenaField || undefined });
  }

  createRoom() {
    sounds.playClick();
    analytics.track('arena_lobby', { action: 'room' });
    this.send({ t: 'room', instructions: this.arenaInstructions, field: this.arenaField || undefined });
  }

  joinRoom(code: string) {
    sounds.playClick();
    analytics.track('arena_lobby', { action: 'join' });
    this.send({ t: 'join', code, instructions: this.arenaInstructions });
  }

  setArenaField(field: number) {
    this.arenaField = field;
    storage.set(ARENA_FIELD_KEY, String(field));
    this.bump();
  }

  /** The first page of saved fights, or the next one. */
  loadJournals(older = false) {
    const { list } = this.journals;
    if (!older) this.journals = { ...this.journals, list: [], more: false };
    this.send({ t: 'journals', before: older ? list[list.length - 1]?.at : undefined });
  }

  openJournal(id: string) {
    this.send({ t: 'journal', id });
  }

  closeJournal() {
    this.journals = { ...this.journals, open: null };
    this.bump();
  }

  leaveLobby() {
    this.send({ t: 'leaveLobby' });
  }

  setNickname(nickname: string) {
    if (nickname.trim() !== this.profile?.nickname) this.send({ t: 'nickname', nickname });
  }

  /** Virtual coins for nothing but this click: the server adds them, no payment exists. */
  buyCoins(pack: CoinPackId) {
    if (this.purchase) return;
    sounds.playClick();
    this.purchase = { pack, purchaseId: randomId() };
    analytics.track('coins_added', { pack });
    this.send({ t: 'buy', ...this.purchase });
  }

  setSettings(settings: Partial<PlayerSettings>) {
    if (this.profile) this.profile = { ...this.profile, settings: { ...this.profile.settings, ...settings } };
    this.send({ t: 'settings', settings });
    this.bump();
  }

  get language(): Lang {
    return getLanguage();
  }

  setLanguage(lang: Lang) {
    if (lang === getLanguage()) return;
    applyLanguage(lang);
    storage.set(LANGUAGE_KEY, lang);
    this.send({ t: 'lang', lang });
    analytics.track('language_change', { lang, in_match: this.started });
    this.bump();
  }

  toggleMute() {
    this.muted = !this.muted;
    sounds.setMuted(this.muted);
    storage.set(MUTED_KEY, this.muted ? '1' : '0');
    this.bump();
  }

  setAllyInstructions(text: string) {
    this.allyInstructions = text.slice(0, COMMANDER_INSTRUCTIONS_MAX);
    storage.set(ALLY_INSTRUCTIONS_KEY, this.allyInstructions);
    this.bump();
  }

  setArenaInstructions(text: string) {
    this.arenaInstructions = text.slice(0, ARENA_PROMPT_MAX);
    storage.set(ARENA_INSTRUCTIONS_KEY, this.arenaInstructions);
    this.bump();
  }

  // ───────────────────────────── Orders ─────────────────────────────

  setActiveAgent(a: AgentId) {
    this.activeAgent = a;
    this.bump();
  }

  sendOrder(text: string, agent: AgentId = this.activeAgent, input: 'text' | 'voice' | 'quick' = 'text', seconds?: number) {
    const order = text.trim();
    if (!order) return;
    sounds.playClick();
    analytics.track('agent_order', { agent, input });
    this.send({ t: 'order', agent, text: order, input, seconds });
  }

  confirmProposal() {
    this.decideProposal('confirm');
  }

  cancelProposal() {
    this.decideProposal('cancel');
  }

  private decideProposal(decision: 'confirm' | 'cancel') {
    const p = this.view?.proposal;
    if (!p) return;
    sounds.playClick();
    this.send({ t: decision });
    analytics.track('proposal_decision', { decision, has_design: !!p.design, actions: Math.min(50, p.actions.length) });
    if (decision === 'confirm' && p.design) analytics.track('design_change', { chassis: p.design.design.chassisId });
  }

  startTrial() {
    sounds.playClick();
    this.send({ t: 'trial' });
    analytics.track('design_trial', {});
  }

  revertTactical() {
    sounds.playClick();
    this.send({ t: 'revert' });
    this.trackPlanChange('revert', {});
  }

  setPlan(patch: PlanPatch) {
    sounds.playClick();
    this.send({ t: 'plan', patch });
    // the control follows the finger; the server's plan replaces this a moment later
    if (this.view) {
      this.view = { ...this.view, tactics: { ...this.view.tactics, plan: { ...this.view.tactics.plan, ...patch } } };
      this.bump();
    }
    const field: PlanField | null = patch.stance
      ? 'stance'
      : patch.engagementRange
        ? 'range'
        : patch.targetPriority
          ? 'target'
          : patch.retreatHpThreshold !== undefined
            ? 'retreat'
            : patch.guardHarvesters !== undefined
              ? 'guard'
              : null;
    if (field) this.trackPlanChange(field, patch);
  }

  economyAction(action: EconomyAction) {
    sounds.playClick();
    this.send({ t: 'economy', action });
  }

  cancelPendingOrder(id: string) {
    sounds.playClick();
    this.send({ t: 'cancelOrder', id });
  }

  cancelSite(id: string) {
    sounds.playClick();
    this.send({ t: 'cancelSite', id });
  }

  toggleFactory(id: string) {
    sounds.playClick();
    this.send({ t: 'toggleFactory', id });
  }

  notify(text: string, tone: 'warn' | 'info') {
    this.notices = [{ id: this.nextId++, text, time: performance.now(), tone }, ...this.notices].slice(0, 4);
    this.bump();
  }

  // ───────────────────────────── Picture and sound ─────────────────────────────

  attachScene(container: HTMLElement, create: (container: HTMLElement) => SceneManager) {
    this.scene?.dispose();
    this.scene = create(container);
    this.placeCamera();
    this.lastFrame = performance.now();
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.loop);
  }

  detachScene() {
    cancelAnimationFrame(this.raf);
    this.scene?.dispose();
    this.scene = null;
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.soundBudget = Math.min(6, this.soundBudget + dt * 14);
    if (this.world && this.view) {
      const frame = this.world.frame(this.view, dt);
      this.scene?.render(frame, dt);
      for (const e of frame.effects) {
        if (e.type === 'explosion' || e.type === 'big_explosion') this.play(() => sounds.playExplosion());
        else if (e.type === 'melee') this.play(() => sounds.playLaser());
      }
    }
    this.uiTimer += dt;
    if (this.uiTimer >= 0.12) {
      this.uiTimer = 0;
      this.bump();
    }
  };

  private play(sound: () => void) {
    if (this.soundBudget < 1) return;
    this.soundBudget--;
    sound();
  }

  private hearShots(shots: { 0: string; 2: string }[]) {
    const flying = new Set<string>();
    for (const s of shots) {
      flying.add(s[0]);
      if (!this.heardShots.has(s[0])) this.play(() => (s[2] === 'explosive' || s[2] === 'turret' ? sounds.playCannon() : sounds.playLaser()));
    }
    this.heardShots = flying;
  }

  focusCamera(x: number, y: number) {
    this.scene?.focus(x, y);
  }

  focusHome() {
    if (this.view) this.focusCamera(this.view.home.x, this.view.home.y);
  }

  focusFront() {
    this.focusCamera(GAME_BALANCE.MAP_WIDTH / 2, GAME_BALANCE.MAP_HEIGHT / 2);
  }

  zoomCamera(factor: number) {
    this.scene?.zoomBy(factor);
  }

  viewportCorners() {
    return this.scene?.viewportCorners() ?? [];
  }

  // ───────────────────────────── Voice ─────────────────────────────

  toggleListening() {
    if (this.voice.listening) {
      voiceService.stopListening();
      this.voice.listening = false;
      analytics.track('voice_input', { result: 'stopped' });
      this.bump();
      return;
    }
    if (!voiceService.isSupported()) {
      this.notify(t('ctrl.noAsr'), 'warn');
      analytics.track('voice_input', { result: 'unsupported' });
      return;
    }
    if (this.view?.coins.status === 'exhausted') {
      this.notify(t('ctrl.noAsrCoins'), 'warn');
      analytics.track('voice_input', { result: 'no_coins' });
      return;
    }
    this.voice = { ...this.voice, listening: true, transcript: '', error: '' };
    voiceService.stopSpeaking();
    voiceService.startListening(
      r => {
        this.voice.transcript = r.text;
        if (r.isFinal) {
          this.voice.listening = false;
          voiceService.stopListening();
          analytics.track('voice_input', { result: 'final' });
          this.sendOrder(r.text, this.activeAgent, 'voice', r.seconds);
        }
        this.bump();
      },
      err => {
        this.voice.error = err === 'not-allowed' ? t('ctrl.micDenied') : t('ctrl.asrError', { err });
        this.voice.listening = false;
        analytics.track('voice_input', { result: err === 'not-allowed' ? 'denied' : 'error' });
        this.bump();
      },
      () => {
        this.voice.listening = false;
        this.bump();
      },
    );
    this.bump();
  }

  private speak(text: string) {
    this.voice.speaking = voiceService.speak(text, () => {
      this.voice.speaking = false;
      sounds.setSpeaking(false);
      this.bump();
    });
    sounds.setSpeaking(this.voice.speaking);
  }

  // ───────────────────────────── Analytics (anonymous: counts and enums only) ─────────────────────────────

  private beginTracking(view: MatchView) {
    this.tracked = analytics.active ? view.id : null;
    if (!this.tracked) return;
    this.builtSeen = new Set(view.buildings.filter(b => b.team === 'player' && b.built >= 1).map(b => b.id));
    analytics.track('match_start', { mode: view.mode, ...this.levelParams(view), lang: getLanguage() });
  }

  private levelParams(view: MatchView) {
    return { level: view.level ?? undefined, endless: (view.level ?? 0) >= ENDLESS_FROM };
  }

  /** Reports the end of the followed match once: its result, a restart, the menu or a closed tab. */
  private endTracking(outcome: OutcomeKind) {
    const view = this.view;
    if (!view || this.tracked !== view.id) return;
    this.tracked = null;
    const { built, lost, kills, harvestersLost } = view.totals;
    analytics.track('match_end', {
      mode: view.mode,
      ...this.levelParams(view),
      outcome,
      duration: durationBucket(this.gameTime),
      units_built: built,
      units_lost: lost,
      kills,
      harvesters_lost: harvestersLost,
    });
  }

  /** The player's buildings finished since the last look (in AI vs AI an AI builds). */
  private trackBuilt(view: MatchView) {
    if (this.tracked !== view.id || view.mode === 'spectator') return;
    for (const b of view.buildings) {
      if (b.team !== 'player' || b.built < 1 || b.type === 'command_center' || this.builtSeen.has(b.id)) continue;
      this.builtSeen.add(b.id);
      analytics.track('building_built', { building: b.type });
    }
  }

  /** A manual plan change; a dragged slider sends one event, not one per step. */
  private trackPlanChange(field: PlanField, patch: PlanPatch) {
    const now = performance.now();
    if (field === this.lastPlanTrack.field && now - this.lastPlanTrack.at < 2000) return;
    this.lastPlanTrack = { field, at: now };
    analytics.track('plan_change', { field, stance: patch.stance, range: patch.engagementRange, target: patch.targetPriority });
  }
}
