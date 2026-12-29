/**
 * The coin shop. Coins are a virtual in-game currency and the purchase is virtual too: no real money,
 * no card, no payment provider. The server owns the balance; the client only names the pack it wants.
 */
export interface CoinPack {
  id: CoinPackId;
  coins: number;
}

export type CoinPackId = 'small' | 'medium' | 'large';

export const COIN_PACKS: CoinPack[] = [
  { id: 'small', coins: 50 },
  { id: 'medium', coins: 150 },
  { id: 'large', coins: 500 },
];

export const COINS = {
  /** balance of a new account */
  INITIAL_BALANCE: 150,
  /** a player may add this much a day */
  DAILY_PURCHASE_CAP: 1000,
  DEFAULT_MATCH_LIMIT: 40,
  MAX_MATCH_LIMIT: 200,
  /** the same for both arena players: a commander runs the whole side, so it takes more than an adviser */
  ARENA_MATCH_LIMIT: 100,
};
