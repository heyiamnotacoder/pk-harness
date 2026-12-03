import type { ProviderConnection, ToolUseStrength } from "../contract.ts";
import { ProviderError } from "../contract.ts";
import { fileCredentialStore, type CredentialStore } from "../credentials.ts";
import { anthropicConnection } from "./anthropic.ts";
import { openAIChatConnection } from "./openai-chat.ts";
import { openAIResponsesConnection } from "./openai-responses.ts";
import {
  ANTHROPIC,
  COMPATIBLE_SERVICES,
  OPENAI,
  type CompatibleServiceId,
  type Service,
} from "./services.ts";
import type { Transport } from "./transport.ts";

/**
 * Which provider and model to connect to. API keys are deliberately not part
 * of it: configuration may live in a Project, keys never do.
 */
export type ConnectionConfig =
  | { readonly provider: "anthropic"; readonly model?: string }
  | { readonly provider: "openai"; readonly model?: string }
  | {
      readonly provider: "openai-compatible";
      readonly service: CompatibleServiceId;
      readonly model: string;
      /** Overrides the service's base URL; required for `custom`. */
      readonly baseURL?: string;
      /** Overrides the service's tool-use strength, for example for a strong model behind `custom`. */
      readonly toolUse?: ToolUseStrength;
    };

export interface ConnectOptions {
  /** Where saved API keys are read; the user's credentials file by default. */
  readonly credentials?: CredentialStore;
  /** Environment variables, checked for API keys before the credentials file. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly transport?: Transport;
}

/** Opens a connection to one model. Fails with a `ProviderError` of kind `auth` when no API key is found. */
export async function connect(
  config: ConnectionConfig,
  options: ConnectOptions = {},
): Promise<ProviderConnection> {
  const transport = options.transport ?? {};
  const keys = { credentials: options.credentials, env: options.env ?? process.env };

  switch (config.provider) {
    case "anthropic": {
      const apiKey = await requireApiKey(ANTHROPIC, keys);
      return anthropicConnection(info(ANTHROPIC, config.model), apiKey, transport);
    }
    case "openai": {
      const apiKey = await requireApiKey(OPENAI, keys);
      return openAIResponsesConnection(info(OPENAI, config.model), apiKey, transport);
    }
    case "openai-compatible": {
      const service: Service = COMPATIBLE_SERVICES[config.service];
      const baseURL = config.baseURL ?? service.baseURL;
      if (baseURL === undefined) {
        throw new ProviderError(
          "bad_request",
          `${service.name} needs a base URL in its configuration.`,
        );
      }
      const apiKey = await requireApiKey(service, keys);
      return openAIChatConnection(
        { ...info(service, config.model), toolUse: config.toolUse ?? service.toolUse },
        { apiKey, baseURL, serviceName: service.name },
        transport,
      );
    }
  }
}

function info(service: Service, model: string | undefined) {
  const resolved = model ?? service.defaultModel;
  if (resolved === undefined) {
    throw new ProviderError("bad_request", `Name a model to use with ${service.name}.`);
  }
  return {
    provider: service.provider,
    service: service.id,
    model: resolved,
    toolUse: service.toolUse,
  };
}

interface KeySources {
  readonly credentials: CredentialStore | undefined;
  readonly env: Readonly<Record<string, string | undefined>>;
}

async function findApiKey(service: Service, sources: KeySources): Promise<string | undefined> {
  const fromEnv = service.apiKeyEnv === undefined ? undefined : sources.env[service.apiKeyEnv];
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  const stored = await (sources.credentials ?? fileCredentialStore()).read(service.id);
  return stored?.apiKey;
}

async function requireApiKey(service: Service, sources: KeySources): Promise<string> {
  const apiKey = await findApiKey(service, sources);
  if (apiKey !== undefined) return apiKey;
  // The kit insists on a key; services that need none (Ollama) ignore it.
  if (!service.requiresApiKey) return "unused";
  const where =
    service.apiKeyEnv === undefined
      ? `save an API key for "${service.id}"`
      : `set ${service.apiKeyEnv} or save an API key for "${service.id}"`;
  throw new ProviderError("auth", `No API key for ${service.name}: ${where}.`);
}
