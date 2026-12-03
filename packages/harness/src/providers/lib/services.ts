// The services each provider connection can reach, with their defaults.
import type { ProviderKind, ToolUseStrength } from "../contract.ts";

export interface Service {
  readonly id: string;
  readonly name: string;
  readonly provider: ProviderKind;
  /** Base URL of the service's API; the vendor kit's own default when absent. */
  readonly baseURL?: string;
  /** Environment variable holding the API key, checked before the credentials file. */
  readonly apiKeyEnv?: string;
  readonly requiresApiKey: boolean;
  readonly toolUse: ToolUseStrength;
  /** Language model used when the configuration names none. */
  readonly defaultLanguageModel?: string;
}

/** Language model ids current in December 2026: Claude Opus 5.5 and GPT-6.2 Astra. */
export const ANTHROPIC: Service = {
  id: "anthropic",
  name: "Anthropic",
  provider: "anthropic",
  apiKeyEnv: "ANTHROPIC_API_KEY",
  requiresApiKey: true,
  toolUse: "strong",
  defaultLanguageModel: "claude-opus-5-5",
};

export const OPENAI: Service = {
  id: "openai",
  name: "OpenAI",
  provider: "openai",
  apiKeyEnv: "OPENAI_API_KEY",
  requiresApiKey: true,
  toolUse: "strong",
  defaultLanguageModel: "gpt-6.2-astra",
};

/** OpenAI-compatible services (D29). Their language model must always be named. */
export const COMPATIBLE_SERVICES = {
  ollama: {
    id: "ollama",
    name: "Ollama",
    provider: "openai-compatible",
    baseURL: "http://localhost:11434/v1",
    requiresApiKey: false,
    // Local models are weak at tool use (D13).
    toolUse: "weak",
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    provider: "openai-compatible",
    baseURL: "https://openrouter.ai/api/v1",
    apiKeyEnv: "OPENROUTER_API_KEY",
    requiresApiKey: true,
    toolUse: "strong",
  },
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    provider: "openai-compatible",
    baseURL: "https://api.deepseek.com",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    requiresApiKey: true,
    toolUse: "strong",
  },
  groq: {
    id: "groq",
    name: "Groq",
    provider: "openai-compatible",
    baseURL: "https://api.groq.com/openai/v1",
    apiKeyEnv: "GROQ_API_KEY",
    requiresApiKey: true,
    toolUse: "strong",
  },
  gemini: {
    id: "gemini",
    name: "Gemini (OpenAI-compatible endpoint)",
    provider: "openai-compatible",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    apiKeyEnv: "GEMINI_API_KEY",
    requiresApiKey: true,
    toolUse: "strong",
  },
  custom: {
    id: "custom",
    name: "Custom OpenAI-compatible service",
    provider: "openai-compatible",
    requiresApiKey: false,
    toolUse: "strong",
  },
} as const satisfies Record<string, Service>;

export type CompatibleServiceId = keyof typeof COMPATIBLE_SERVICES;
