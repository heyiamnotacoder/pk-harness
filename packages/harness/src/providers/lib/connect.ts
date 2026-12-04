import type { ConnectionInfo, ProviderConnection } from "../contract.ts";
import { ProviderError } from "../contract.ts";
import { fileCredentialStore, type CredentialStore } from "../credentials.ts";
import { anthropicConnection } from "./anthropic.ts";
import type { ConnectionConfig } from "./config.ts";
import { openAIChatConnection } from "./openai-chat.ts";
import { openAIResponsesConnection } from "./openai-responses.ts";
import { ANTHROPIC, COMPATIBLE_SERVICES, OPENAI, type Service } from "./services.ts";
import type { Settings } from "../settings.ts";
import { languageModelPrice, type PriceTable } from "./prices.ts";
import type { Transport } from "./transport.ts";

export interface ConnectOptions {
  /** Where saved API keys are read; the user's credentials file by default. */
  readonly credentials?: CredentialStore;
  /** Environment variables, checked for API keys before the credentials file. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly transport?: Transport;
  /** The user's settings, for their price overrides; none by default. */
  readonly settings?: Settings;
}

/**
 * Opens a connection to one language model. Fails with a `ProviderError` of
 * kind `auth` when no API key is found, and `config` when the configuration
 * or the credentials file is unusable.
 */
export async function connect(
  config: ConnectionConfig,
  options: ConnectOptions = {},
): Promise<ProviderConnection> {
  const transport = options.transport ?? {};
  const prices = options.settings?.prices ?? {};
  const keys: KeySources = {
    credentials: options.credentials ?? fileCredentialStore(),
    env: options.env ?? process.env,
  };

  switch (config.provider) {
    case "anthropic": {
      const info = connectionInfo(ANTHROPIC, config.languageModel, prices);
      return anthropicConnection(info, await requireApiKey(ANTHROPIC, keys), transport);
    }
    case "openai": {
      const info = connectionInfo(OPENAI, config.languageModel, prices);
      return openAIResponsesConnection(info, await requireApiKey(OPENAI, keys), transport);
    }
    case "openai-compatible": {
      const service: Service = COMPATIBLE_SERVICES[config.service];
      const baseURL = config.baseURL ?? service.baseURL;
      if (baseURL === undefined) {
        throw new ProviderError("config", `${service.name} needs a base URL in its configuration.`);
      }
      const info = connectionInfo(service, config.languageModel, prices);
      return openAIChatConnection(
        { ...info, toolUse: config.toolUse ?? service.toolUse },
        { apiKey: await requireApiKey(service, keys), baseURL, serviceName: service.name },
        transport,
      );
    }
  }
}

function connectionInfo(
  service: Service,
  languageModel: string | undefined,
  prices: PriceTable,
): ConnectionInfo {
  const resolved = languageModel ?? service.defaultLanguageModel;
  if (resolved === undefined) {
    throw new ProviderError("config", `Name a language model to use with ${service.name}.`);
  }
  return {
    provider: service.provider,
    service: service.id,
    languageModel: resolved,
    toolUse: service.toolUse,
    price: languageModelPrice(service.id, resolved, prices),
  };
}

interface KeySources {
  readonly credentials: CredentialStore;
  readonly env: Readonly<Record<string, string | undefined>>;
}

async function requireApiKey(service: Service, sources: KeySources): Promise<string> {
  const fromEnv = service.apiKeyEnv === undefined ? undefined : sources.env[service.apiKeyEnv];
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;

  let stored: string | undefined;
  try {
    stored = (await sources.credentials.read(service.id))?.apiKey;
  } catch (error) {
    throw new ProviderError(
      "config",
      `Could not read saved API keys: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (stored !== undefined) return stored;

  // The kit insists on a key; services that need none (Ollama) ignore it.
  if (!service.requiresApiKey) return "unused";
  const where =
    service.apiKeyEnv === undefined
      ? `save an API key for "${service.id}"`
      : `set ${service.apiKeyEnv} or save an API key for "${service.id}"`;
  throw new ProviderError("auth", `No API key for ${service.name}: ${where}.`);
}
