import type {
  ConnectionInfo,
  CredentialKind,
  ProviderConnection,
  ToolUseStrength,
} from "../contract.ts";
import { ProviderError } from "../contract.ts";
import { fileCredentialStore, type CredentialStore } from "../credentials.ts";
import { anthropicConnection } from "./anthropic.ts";
import { asChatGPT, CHATGPT_SERVICE, chatGPTAccessTokens } from "./chatgpt/access-token.ts";
import { authServer } from "./chatgpt/auth-server.ts";
import { defaultPlanLanguageModel } from "./chatgpt/catalog.ts";
import { openAIChatConnection } from "./openai-chat.ts";
import { openAIResponsesConnection, type ResponsesAuth } from "./openai-responses.ts";
import {
  ANTHROPIC,
  COMPATIBLE_SERVICES,
  OPENAI,
  type CompatibleServiceId,
  type Service,
} from "./services.ts";
import type { Settings } from "../settings.ts";
import { languageModelPrice, type PriceTable } from "./prices.ts";
import type { Transport } from "./transport.ts";

/**
 * Which provider and language model to connect to. API keys are deliberately
 * not part of it: configuration may live in a Project, keys never do.
 */
export type ConnectionConfig =
  | { readonly provider: "anthropic"; readonly languageModel?: string }
  | { readonly provider: "openai"; readonly languageModel?: string }
  | {
      readonly provider: "openai-compatible";
      readonly service: CompatibleServiceId;
      readonly languageModel: string;
      /** Overrides the service's base URL; required for `custom`. */
      readonly baseURL?: string;
      /** Overrides the service's tool-use strength, for example for a strong language model behind `custom`. */
      readonly toolUse?: ToolUseStrength;
    };

export interface ConnectOptions {
  /** Where saved API keys and the ChatGPT sign-in are read; the user's credentials file by default. */
  readonly credentials?: CredentialStore;
  /** Environment variables, checked for API keys before the credentials file. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly transport?: Transport;
  /** The user's settings, for their price overrides; none by default. */
  readonly settings?: Settings;
}

/**
 * Opens a connection to one language model. OpenAI is reached with an API key
 * when there is one (environment first, then saved), and otherwise through the
 * user's ChatGPT plan if they signed in with ChatGPT; with no language model
 * named, the plan's own first listed one is used. Fails with a `ProviderError`
 * of kind `auth` when no credential is found, and `config` when the
 * configuration or the credentials file is unusable.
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
      const apiKey = await requireApiKey(ANTHROPIC, keys);
      const info = connectionInfo(ANTHROPIC, config.languageModel, "api_key", prices);
      return anthropicConnection(info, apiKey, transport);
    }
    case "openai": {
      const auth = await openAIAuth(keys, transport);
      const languageModel =
        config.languageModel ??
        (auth.kind === "chatgpt"
          ? await defaultPlanLanguageModel(auth.tokens, transport)
          : undefined);
      const info = connectionInfo(OPENAI, languageModel, auth.kind, prices);
      return openAIResponsesConnection(info, auth, transport);
    }
    case "openai-compatible": {
      const service: Service = COMPATIBLE_SERVICES[config.service];
      const baseURL = config.baseURL ?? service.baseURL;
      if (baseURL === undefined) {
        throw new ProviderError("config", `${service.name} needs a base URL in its configuration.`);
      }
      const apiKey = await findApiKey(service, keys);
      if (apiKey === undefined && service.requiresApiKey) throw noCredential(service);
      const info = connectionInfo(
        service,
        config.languageModel,
        apiKey === undefined ? "none" : "api_key",
        prices,
      );
      return openAIChatConnection(
        { ...info, toolUse: config.toolUse ?? service.toolUse },
        // The kit insists on a key; services that need none (Ollama) ignore it.
        { apiKey: apiKey ?? "unused", baseURL, serviceName: service.name },
        transport,
      );
    }
  }
}

function connectionInfo(
  service: Service,
  languageModel: string | undefined,
  credential: CredentialKind,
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
    credential,
    // Requests paid for by the user's ChatGPT plan cost them no money.
    price: credential === "chatgpt" ? null : languageModelPrice(service.id, resolved, prices),
  };
}

interface KeySources {
  readonly credentials: CredentialStore;
  readonly env: Readonly<Record<string, string | undefined>>;
}

async function requireApiKey(service: Service, sources: KeySources): Promise<string> {
  const apiKey = await findApiKey(service, sources);
  if (apiKey === undefined) throw noCredential(service);
  return apiKey;
}

/** The service's API key from the environment, else the saved one. */
async function findApiKey(service: Service, sources: KeySources): Promise<string | undefined> {
  const fromEnv = service.apiKeyEnv === undefined ? undefined : sources.env[service.apiKeyEnv];
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  const stored = await readSaved(sources.credentials, service.id);
  return stored?.type === "api_key" ? stored.apiKey : undefined;
}

/** An OpenAI API key if there is one, otherwise the ChatGPT sign-in. */
async function openAIAuth(sources: KeySources, transport: Transport): Promise<ResponsesAuth> {
  const apiKey = await findApiKey(OPENAI, sources);
  if (apiKey !== undefined) return { kind: "api_key", apiKey };
  const chatgpt = asChatGPT(await readSaved(sources.credentials, CHATGPT_SERVICE));
  if (chatgpt?.tokens === undefined) throw noCredential(OPENAI);
  return {
    kind: "chatgpt",
    tokens: chatGPTAccessTokens(sources.credentials, authServer(transport)),
  };
}

async function readSaved(store: CredentialStore, service: string) {
  try {
    return await store.read(service);
  } catch (error) {
    throw new ProviderError(
      "config",
      `Could not read saved credentials: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

function noCredential(service: Service): ProviderError {
  const options = [
    ...(service.apiKeyEnv === undefined ? [] : [`set ${service.apiKeyEnv}`]),
    `save an API key with \`pkh login ${service.id}\``,
    ...(service.id === OPENAI.id ? ["sign in with `pkh login chatgpt`"] : []),
  ];
  const listed =
    options.length === 1
      ? options.join("")
      : `${options.slice(0, -1).join(", ")} or ${options.at(-1) ?? ""}`;
  return new ProviderError("auth", `No API key for ${service.name}: ${listed}.`);
}
