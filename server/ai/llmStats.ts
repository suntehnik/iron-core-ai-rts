import { LLMError } from './llm/LLMClient';

/**
 * Per-match counters of the agents' LLM calls. The director records every call here; the match logs
 * them on the server when it ends. Kinds and counts only, never texts.
 */
export type LLMFailure = 'not_configured' | 'no_coins' | 'network' | 'timeout' | 'parse' | 'auth' | 'rate_limit' | 'server' | 'http';

export class LLMMatchStats {
  calls = 0;
  totalLatencyMs = 0;
  errors: Record<LLMFailure, number> = emptyErrors();

  ok(latencyMs: number) {
    this.calls++;
    this.totalLatencyMs += Math.max(0, latencyMs);
  }

  fail(kind: LLMFailure) {
    this.errors[kind]++;
  }

  get failures(): number {
    return Object.values(this.errors).reduce((n, x) => n + x, 0);
  }

  /** Share of the agent decisions the local fallback made instead of the model, 0..100. */
  get fallbackPct(): number {
    const attempts = this.calls + this.failures;
    return attempts ? Math.round((100 * this.failures) / attempts) : 0;
  }

  reset() {
    this.calls = 0;
    this.totalLatencyMs = 0;
    this.errors = emptyErrors();
  }
}

function emptyErrors(): Record<LLMFailure, number> {
  return { not_configured: 0, no_coins: 0, network: 0, timeout: 0, parse: 0, auth: 0, rate_limit: 0, server: 0, http: 0 };
}

/** The kind of an LLM failure from the error, by its kind and HTTP status (the message is never used). */
export function classifyLLMError(e: unknown): LLMFailure {
  if (!(e instanceof LLMError)) return 'network';
  switch (e.kind) {
    case 'not_configured':
    case 'timeout':
    case 'parse':
      return e.kind;
    case 'http':
      if (e.status === 401 || e.status === 403) return 'auth';
      if (e.status === 429) return 'rate_limit';
      return e.status && e.status >= 500 ? 'server' : 'http';
    default:
      return 'network'; // 'network' and 'aborted'
  }
}
