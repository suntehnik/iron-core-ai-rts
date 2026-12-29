import { readFileSync } from 'node:fs';
import { LLMConnection, cloudReady } from '../ai/llm/LLMClient';
import { LLM_PROVIDERS, LLMProviderId } from '../ai/llm/providers';

export interface ServerConfig {
  port: number;
  host: string;
  /** folder with the built client, served on the same port */
  staticDir: string;
  /** SQLite file with accounts and coins; ':memory:' keeps nothing */
  database: string;
  llm: LLMConnection;
  /** model requests in flight for the whole server */
  llmConcurrency: number;
  maxMatches: number;
  /** extra page origins allowed to connect (native apps, a client hosted elsewhere) */
  allowedOrigins: string[];
  /** how many proxies of yours stand in front: which entry of X-Forwarded-For, from the end, is the client; 0 — none */
  trustProxy: number;
}

const ROUTING: NonNullable<LLMConnection['routing']>[] = ['throughput', 'latency', 'price'];

const OFFLINE: LLMConnection = { provider: 'offline', apiKey: '', model: '', baseUrl: '' };

/** The provider follows from the host of the base URL; anything unknown is a plain OpenAI-compatible server. */
function providerOf(baseUrl: string): LLMProviderId {
  const host = (url: string) => {
    try {
      return new URL(url).host;
    } catch {
      return '';
    }
  };
  const wanted = host(baseUrl);
  const found = Object.values(LLM_PROVIDERS).find(p => p.id !== 'custom' && p.baseUrl && host(p.baseUrl) === wanted);
  return found?.id ?? 'custom';
}

/**
 * The model behind the agents, set by the server operator only:
 * LLM_BASE_URL + LLM_MODEL (+ LLM_API_KEY), or LLM_PROVIDER with its default address and model.
 * LLM_PROXY_TARGET is the old name of LLM_BASE_URL.
 */
export function llmFromEnv(env: Record<string, string | undefined>): LLMConnection {
  const url = (env.LLM_BASE_URL || env.LLM_PROXY_TARGET || '').trim();
  const named = (env.LLM_PROVIDER || '').trim() as LLMProviderId | '';
  if (named && !(named in LLM_PROVIDERS)) throw new Error(`LLM_PROVIDER: unknown provider, use one of ${Object.keys(LLM_PROVIDERS).join(', ')}`);
  if (!url && !named) return OFFLINE;
  const routing = (env.LLM_ROUTING || '').trim() as NonNullable<LLMConnection['routing']> | '';
  if (routing && !ROUTING.includes(routing)) throw new Error(`LLM_ROUTING: use one of ${ROUTING.join(', ')}`);
  const provider = named || providerOf(url);
  const preset = LLM_PROVIDERS[provider];
  if (preset.protocol === 'none') return OFFLINE;
  return {
    provider,
    baseUrl: url || preset.baseUrl,
    model: (env.LLM_MODEL || preset.defaultModel).trim(),
    // the file is how Docker and Kubernetes hand over secrets
    apiKey: (env.LLM_API_KEY || (env.LLM_API_KEY_FILE ? readFileSync(env.LLM_API_KEY_FILE, 'utf8') : '')).trim(),
    ...(routing && { routing }),
  };
}

const int = (v: string | undefined, fallback: number, min: number, max: number) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
};

export function configFromEnv(env: Record<string, string | undefined>): ServerConfig {
  return {
    port: int(env.PORT, 8787, 0, 65535),
    host: env.HOST || '0.0.0.0',
    staticDir: env.STATIC_DIR || 'dist',
    database: env.DATABASE || 'data/ironcore.db',
    llm: llmFromEnv(env),
    // a local model answers one request at a time; more in flight only queue up inside it
    llmConcurrency: int(env.LLM_CONCURRENCY, 8, 1, 256),
    maxMatches: int(env.MAX_MATCHES, 100, 1, 10000),
    allowedOrigins: (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
    trustProxy: int(env.TRUST_PROXY, 0, 0, 10),
  };
}

/** One line for the server log; never the key. */
export function describeLLM(c: LLMConnection): string {
  if (c.provider === 'offline') return 'agents: built-in rules (set LLM_BASE_URL and LLM_MODEL to use a model)';
  return cloudReady(c) ? `agents: ${c.model} (${c.provider})` : `agents: ${c.provider} is missing a key or a model, built-in rules answer instead`;
}
