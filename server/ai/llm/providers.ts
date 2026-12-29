export type LLMProviderId =
  | 'openrouter'
  | 'dashscope'
  | 'groq'
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'custom'
  | 'offline';

export type LLMProtocol = 'openai' | 'anthropic' | 'none';

export interface LLMProviderPreset {
  id: LLMProviderId;
  /** for the server log only: players never see which model answers them */
  label: string;
  protocol: LLMProtocol;
  baseUrl: string;
  defaultModel: string;
  needsKey: boolean;
  /** Whether the provider accepts `response_format: {type: "json_object"}` */
  jsonMode: boolean;
}

/**
 * Cloud LLM presets. The brief (§10) points at fast, inexpensive models such as the
 * Qwen family, so the default is a Qwen3 MoE instruct model served via OpenRouter.
 * The server operator picks one in the environment (server/config/env.ts).
 */
export const LLM_PROVIDERS: Record<LLMProviderId, LLMProviderPreset> = {
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter · Qwen',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'qwen/qwen3-30b-a3b-instruct-2507',
    needsKey: true,
    jsonMode: true,
  },
  dashscope: {
    id: 'dashscope',
    label: 'Alibaba Qwen (DashScope)',
    protocol: 'openai',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-flash',
    needsKey: true,
    jsonMode: true,
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    protocol: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'qwen/qwen3-32b',
    needsKey: true,
    jsonMode: true,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1-mini',
    needsKey: true,
    jsonMode: true,
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    protocol: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash-lite',
    needsKey: true,
    jsonMode: true,
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-haiku-5-5',
    needsKey: true,
    jsonMode: false,
  },
  custom: {
    id: 'custom',
    label: 'Local / OpenAI-compatible',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:8000/v1',
    defaultModel: 'Qwen3.6-35B-A3B-UD-MLX-4bit',
    needsKey: false,
    jsonMode: true,
  },
  offline: {
    id: 'offline',
    label: 'No LLM',
    protocol: 'none',
    baseUrl: '',
    defaultModel: '',
    needsKey: false,
    jsonMode: false,
  },
};
