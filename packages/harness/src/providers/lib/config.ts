// What a connection is opened from: no keys, so it may be saved in the user's settings.
import type { ToolUseStrength } from "../contract.ts";
import type { CompatibleServiceId } from "./services.ts";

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
