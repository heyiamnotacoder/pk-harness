// How much each language model can read in one request: what compaction (D31) measures against.
import { lookUp, type LanguageModelTable } from "./language-model-table.ts";

/** Context windows in input tokens, by service and language model (`*` for any). */
export type ContextWindowTable = LanguageModelTable<number>;

/**
 * Published context windows, read 2026-12-05: the most input tokens one
 * request may hold. Local language models are left out, since their window is
 * whatever the server was started with; users add theirs in the settings file.
 *
 * Sources: https://platform.claude.com/docs/en/about-claude/models (1M for the
 * Claude 5 family) and https://developers.openai.com/api/docs/models/gpt-6.2-astra
 * (1,050,000 in all, of which at most 922,000 input; the same for GPT-6.2 Sol).
 */
export const BUILT_IN_CONTEXT_WINDOWS: ContextWindowTable = {
  anthropic: {
    "claude-fable-5-2": 1_000_000,
    "claude-opus-5-5": 1_000_000,
    "claude-sonnet-5-5": 1_000_000,
    "claude-haiku-5-5": 1_000_000,
  },
  openai: {
    "gpt-6.2-astra": 922_000,
    "gpt-6.2-sol": 922_000,
  },
};

/** The context window of a language model: the user's own first, then the built-in one, else `null`. */
export function languageModelContextWindow(
  service: string,
  languageModel: string,
  overrides: ContextWindowTable = {},
): number | null {
  return lookUp([overrides, BUILT_IN_CONTEXT_WINDOWS], service, languageModel);
}
