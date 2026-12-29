import { LLMError } from './LLMClient';

/**
 * How many model requests the whole server keeps in flight: matches share one model, and a local one
 * answers a request at a time. A request that waited longer than its own timeout is dropped, not sent:
 * its answer would be stale.
 */
export class RequestGate {
  private active = 0;
  private queue: (() => void)[] = [];

  constructor(public limit: number) {}

  async run<T>(task: () => Promise<T>, maxWaitMs: number): Promise<T> {
    if (this.active >= this.limit) await this.wait(maxWaitMs);
    else this.active++;
    try {
      return await task();
    } finally {
      const next = this.queue.shift();
      // the slot passes straight to the next request
      if (next) next();
      else this.active--;
    }
  }

  private wait(maxWaitMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const go = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.queue = this.queue.filter(x => x !== go);
        reject(new LLMError('timeout', `No free slot within ${maxWaitMs} ms`));
      }, maxWaitMs);
      this.queue.push(go);
    });
  }
}

export const llmGate = new RequestGate(8);
