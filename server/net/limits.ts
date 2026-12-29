/** Token bucket: `burst` at once, `perSec` in the long run. */
export class RateLimit {
  private tokens: number;
  private last: number;

  constructor(
    private burst: number,
    private perSec: number,
    private now: () => number = Date.now,
  ) {
    this.tokens = burst;
    this.last = now();
  }

  take(): boolean {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.last) / 1000) * this.perSec);
    this.last = t;
    if (this.tokens < 1) return false;
    this.tokens--;
    return true;
  }

  /** nothing was taken for so long that the bucket is full again */
  idle(): boolean {
    return this.tokens + ((this.now() - this.last) / 1000) * this.perSec >= this.burst;
  }
}
