import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { recordVictory } from '../../shared/campaign';
import { COINS } from '../../shared/config/coins';
import { Journal, JournalSummary, PlayerProfile, PlayerSettings } from '../../shared/protocol';
import { AIService, Wallet } from '../ai/AIBilling';

export const DEFAULT_SETTINGS: PlayerSettings = {
  autonomousTactics: true,
  autoSpeakResponse: true,
  matchCoinLimit: COINS.DEFAULT_MATCH_LIMIT,
};

export interface Account {
  id: string;
  nickname: string;
  unlocked: number;
  best: Record<number, number>;
  wins: number;
  losses: number;
  settings: PlayerSettings;
}

interface AccountRow {
  id: string;
  nickname: string;
  unlocked: number;
  best: string;
  wins: number;
  losses: number;
  settings: string;
}

interface JournalRow {
  battle: string;
  at: number;
  opponent: string;
  won: number;
  reason: JournalSummary['reason'];
  duration: number;
  field: number | null;
}

const summary = (r: JournalRow): JournalSummary => ({ id: r.battle, at: r.at, opponent: r.opponent, won: !!r.won, reason: r.reason, duration: r.duration, field: r.field });

/** Fights in one answer to the client. */
export const JOURNAL_PAGE = 30;
const DAY_MS = 86_400_000;
/** Coins are kept as whole thousandths: sums of fractional prices stay exact. */
const milli = (coins: number) => Math.round(coins * 1000);
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Accounts, coins and results in SQLite (part of Node, no service to run). An account is anonymous:
 * a random token the browser keeps; the database holds only its hash.
 */
export class Store {
  private db: DatabaseSync;

  constructor(
    file = ':memory:',
    private now: () => number = Date.now,
  ) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    // not a static import: bundlers that do not know this module drop its node: prefix
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        nickname TEXT NOT NULL,
        coins INTEGER NOT NULL CHECK (coins >= 0),
        unlocked INTEGER NOT NULL DEFAULT 1,
        best TEXT NOT NULL DEFAULT '{}',
        wins INTEGER NOT NULL DEFAULT 0,
        losses INTEGER NOT NULL DEFAULT 0,
        settings TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ledger (
        account TEXT NOT NULL REFERENCES accounts(id),
        ref TEXT NOT NULL,
        kind TEXT NOT NULL,
        delta INTEGER NOT NULL,
        at INTEGER NOT NULL,
        PRIMARY KEY (account, ref)
      );
      CREATE TABLE IF NOT EXISTS journals (
        account TEXT NOT NULL REFERENCES accounts(id),
        battle TEXT NOT NULL,
        at INTEGER NOT NULL,
        opponent TEXT NOT NULL,
        won INTEGER NOT NULL,
        reason TEXT NOT NULL,
        duration INTEGER NOT NULL,
        prompt TEXT NOT NULL,
        totals TEXT NOT NULL,
        entries TEXT NOT NULL,
        field INTEGER,
        PRIMARY KEY (account, battle)
      );
      CREATE INDEX IF NOT EXISTS journals_by_time ON journals (account, at);
    `);
    // databases from before the arena had a choice of fields: every fight there was on a random map
    const columns = this.db.prepare('PRAGMA table_info(journals)').all() as { name: string }[];
    if (!columns.some(c => c.name === 'field')) this.db.exec('ALTER TABLE journals ADD COLUMN field INTEGER');
  }

  alive(): boolean {
    try {
      this.db.prepare('SELECT 1').get();
      return true;
    } catch {
      return false;
    }
  }

  close() {
    this.db.close();
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  // ───────────────────────────── Accounts ─────────────────────────────

  createAccount(campaign?: { unlocked: number; best: Record<number, number> }): { account: Account; token: string } {
    const token = randomBytes(24).toString('base64url');
    const id = randomUUID();
    const nickname = `Pilot-${1000 + (randomBytes(2).readUInt16BE() % 9000)}`;
    this.db
      .prepare('INSERT INTO accounts (id, token_hash, nickname, coins, unlocked, best, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, hash(token), nickname, milli(COINS.INITIAL_BALANCE), campaign?.unlocked ?? 1, JSON.stringify(campaign?.best ?? {}), this.now());
    return { account: this.account(id)!, token };
  }

  findByToken(token: string): Account | null {
    const row = this.db.prepare('SELECT id FROM accounts WHERE token_hash = ?').get(hash(token)) as { id: string } | undefined;
    return row ? this.account(row.id) : null;
  }

  account(id: string): Account | null {
    const row = this.db.prepare('SELECT id, nickname, unlocked, best, wins, losses, settings FROM accounts WHERE id = ?').get(id) as unknown as AccountRow | undefined;
    if (!row) return null;
    return { ...row, best: JSON.parse(row.best), settings: { ...DEFAULT_SETTINGS, ...JSON.parse(row.settings) } };
  }

  setNickname(id: string, nickname: string) {
    this.db.prepare('UPDATE accounts SET nickname = ? WHERE id = ?').run(nickname, id);
  }

  setSettings(id: string, settings: PlayerSettings) {
    this.db.prepare('UPDATE accounts SET settings = ? WHERE id = ?').run(JSON.stringify(settings), id);
  }

  recordVictory(id: string, level: number, seconds: number) {
    const a = this.account(id);
    if (!a) return;
    const p = recordVictory({ unlocked: a.unlocked, best: a.best }, level, seconds);
    this.db.prepare('UPDATE accounts SET unlocked = ?, best = ? WHERE id = ?').run(p.unlocked, JSON.stringify(p.best), id);
  }

  recordArena(winner: string, loser: string) {
    this.transaction(() => {
      this.db.prepare('UPDATE accounts SET wins = wins + 1 WHERE id = ?').run(winner);
      this.db.prepare('UPDATE accounts SET losses = losses + 1 WHERE id = ?').run(loser);
    });
  }

  // ───────────────────────────── Battle journals ─────────────────────────────

  /** Every arena fight is kept, once for each side: a player reads only their own. */
  saveJournal(account: string, j: Omit<Journal, 'at'>) {
    this.db
      .prepare('INSERT OR REPLACE INTO journals (account, battle, at, opponent, won, reason, duration, prompt, totals, entries, field) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(account, j.id, this.now(), j.opponent, j.won ? 1 : 0, j.reason, j.duration, j.prompt, JSON.stringify(j.totals), JSON.stringify(j.entries), j.field);
  }

  /** A page of the account's fights, newest first. */
  journals(account: string, before = Number.MAX_SAFE_INTEGER): { list: JournalSummary[]; more: boolean } {
    const rows = this.db
      .prepare('SELECT battle, at, opponent, won, reason, duration, field FROM journals WHERE account = ? AND at < ? ORDER BY at DESC LIMIT ?')
      .all(account, before, JOURNAL_PAGE + 1) as unknown as JournalRow[];
    return { list: rows.slice(0, JOURNAL_PAGE).map(summary), more: rows.length > JOURNAL_PAGE };
  }

  journal(account: string, battle: string): Journal | null {
    const row = this.db.prepare('SELECT * FROM journals WHERE account = ? AND battle = ?').get(account, battle) as unknown as
      | (JournalRow & { prompt: string; totals: string; entries: string })
      | undefined;
    return row ? { ...summary(row), prompt: row.prompt, totals: JSON.parse(row.totals), entries: JSON.parse(row.entries) } : null;
  }

  // ───────────────────────────── Coins ─────────────────────────────

  balance(id: string): number {
    const row = this.db.prepare('SELECT coins FROM accounts WHERE id = ?').get(id) as { coins: number } | undefined;
    return (row?.coins ?? 0) / 1000;
  }

  /** Coins this account may still add today (UTC). */
  purchaseLeft(id: string): number {
    const today = Math.floor(this.now() / DAY_MS) * DAY_MS;
    const row = this.db.prepare("SELECT COALESCE(SUM(delta), 0) AS bought FROM ledger WHERE account = ? AND kind = 'buy' AND at >= ?").get(id, today) as { bought: number };
    return Math.max(0, COINS.DAILY_PURCHASE_CAP - row.bought / 1000);
  }

  /**
   * A virtual purchase: coins are added, nothing is paid. The same purchase id counts once, so a
   * client that lost the answer may repeat it.
   */
  buy(id: string, purchaseId: string, coins: number): 'ok' | 'repeated' | 'cap' {
    return this.transaction(() => {
      const ref = `buy:${purchaseId}`;
      if (this.db.prepare('SELECT 1 FROM ledger WHERE account = ? AND ref = ?').get(id, ref)) return 'repeated';
      if (this.purchaseLeft(id) < coins) return 'cap';
      this.db.prepare('INSERT INTO ledger (account, ref, kind, delta, at) VALUES (?, ?, ?, ?, ?)').run(id, ref, 'buy', milli(coins), this.now());
      this.db.prepare('UPDATE accounts SET coins = coins + ? WHERE id = ?').run(milli(coins), id);
      return 'ok';
    });
  }

  /** Takes the price, or what is left of the balance when an answer cost more than expected. */
  spend(id: string, ref: string, kind: AIService, coins: number) {
    this.transaction(() => {
      if (this.db.prepare('SELECT 1 FROM ledger WHERE account = ? AND ref = ?').get(id, ref)) return;
      const taken = Math.min(milli(this.balance(id)), milli(coins));
      if (taken <= 0) return;
      this.db.prepare('INSERT INTO ledger (account, ref, kind, delta, at) VALUES (?, ?, ?, ?, ?)').run(id, ref, kind, -taken, this.now());
      this.db.prepare('UPDATE accounts SET coins = coins - ? WHERE id = ?').run(taken, id);
    });
  }

  wallet(id: string): Wallet {
    return {
      balance: () => this.balance(id),
      spend: (coins, service, ref) => this.spend(id, ref, service, coins),
    };
  }

  profile(id: string): PlayerProfile {
    const a = this.account(id)!;
    return {
      nickname: a.nickname,
      coins: this.balance(id),
      purchaseLeft: this.purchaseLeft(id),
      campaign: { unlocked: a.unlocked, best: a.best },
      arena: { wins: a.wins, losses: a.losses },
      settings: a.settings,
    };
  }
}
