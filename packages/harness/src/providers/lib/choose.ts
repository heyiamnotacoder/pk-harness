// Which connection to open: what the user asks for now, filled in from their
// last choice (saved in their settings), so `pkh` alone reopens the last one.
import { ProviderError } from "../contract.ts";
import type { ConnectionConfig } from "./config.ts";
import { ANTHROPIC, COMPATIBLE_SERVICES, OPENAI, type CompatibleServiceId } from "./services.ts";

/** What the user asked for now; each part left out comes from their last choice. */
export interface ConnectionChoice {
  /** `anthropic`, `openai`, or an OpenAI-compatible service such as `ollama` (see `PROVIDER_NAMES`). */
  readonly provider?: string;
  readonly languageModel?: string;
  /** For OpenAI-compatible services only. */
  readonly baseURL?: string;
}

/** The names a user can give as the provider. */
export const PROVIDER_NAMES: readonly string[] = [
  ANTHROPIC.id,
  OPENAI.id,
  ...Object.keys(COMPATIBLE_SERVICES),
];

/**
 * The connection to open. Naming another provider than last time starts
 * afresh from its defaults; naming none, or the same one, keeps the rest of the
 * last choice. Fails with a `ProviderError` of kind `config` when the choice
 * cannot work.
 */
export function chooseConnection(
  choice: ConnectionChoice,
  last: ConnectionConfig | undefined,
): ConnectionConfig {
  const name = choice.provider ?? (last === undefined ? ANTHROPIC.id : providerName(last));
  const kept = last !== undefined && providerName(last) === name ? last : undefined;
  const languageModel = choice.languageModel ?? kept?.languageModel;

  if (name === "anthropic" || name === "openai") {
    if (choice.baseURL !== undefined) {
      throw new ProviderError("config", "A base URL is only for OpenAI-compatible services.");
    }
    return { provider: name, ...(languageModel === undefined ? {} : { languageModel }) };
  }
  if (!isCompatibleService(name)) {
    throw new ProviderError(
      "config",
      `Unknown provider "${name}". Use one of: ${PROVIDER_NAMES.join(", ")}.`,
    );
  }
  if (languageModel === undefined) {
    throw new ProviderError(
      "config",
      `Name a language model to use with ${COMPATIBLE_SERVICES[name].name}.`,
    );
  }
  const keptCompatible = kept?.provider === "openai-compatible" ? kept : undefined;
  const baseURL = choice.baseURL ?? keptCompatible?.baseURL;
  const toolUse = keptCompatible?.toolUse;
  return {
    provider: "openai-compatible",
    service: name,
    languageModel,
    ...(baseURL === undefined ? {} : { baseURL }),
    ...(toolUse === undefined ? {} : { toolUse }),
  };
}

function providerName(config: ConnectionConfig): string {
  return config.provider === "openai-compatible" ? config.service : config.provider;
}

function isCompatibleService(name: string): name is CompatibleServiceId {
  return Object.hasOwn(COMPATIBLE_SERVICES, name);
}
