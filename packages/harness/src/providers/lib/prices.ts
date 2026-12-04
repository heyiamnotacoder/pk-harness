// What each language model charges, and the cost of a turn's usage.
import type { Price, Usage } from "../contract.ts";

/**
 * Prices by service and language model. The language model `*` stands for any
 * language model of the service that has no entry of its own.
 */
export type PriceTable = Readonly<Record<string, Readonly<Record<string, Price>>>>;

const FREE: Price = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/**
 * Published standard prices, read 2026-12-04. Anthropic's cache writes are its
 * 5-minute writes (the Anthropic connection asks for ephemeral caching) and
 * OpenAI's its 30-minute writes. Long-context and tiered rates are not modelled:
 * a language model whose price depends on the prompt length (Claude Haiku 5.5)
 * is left out, so its cost shows as unknown rather than wrong. Users can add or
 * correct prices in their settings file.
 *
 * Sources: https://platform.claude.com/docs/en/about-claude/pricing and
 * https://developers.openai.com/api/docs/pricing
 */
export const BUILT_IN_PRICES: PriceTable = {
  anthropic: {
    "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
    "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
    "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  },
  openai: {
    "gpt-6.2-astra": { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 },
    "gpt-6.2-sol": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  },
  // Local language models cost nothing to call.
  ollama: { "*": FREE },
};

/** The price of a language model: the user's own first, then the built-in one, else `null`. */
export function languageModelPrice(
  service: string,
  languageModel: string,
  overrides: PriceTable = {},
): Price | null {
  for (const table of [overrides, BUILT_IN_PRICES]) {
    const prices = Object.hasOwn(table, service) ? table[service] : undefined;
    if (prices === undefined) continue;
    const price = Object.hasOwn(prices, languageModel) ? prices[languageModel] : prices["*"];
    if (price !== undefined) return price;
  }
  return null;
}

/** The cost of a usage in US dollars. */
export function costOf(usage: Usage, price: Price): number {
  return (
    (usage.inputTokens * price.input +
      usage.outputTokens * price.output +
      usage.cacheReadTokens * price.cacheRead +
      usage.cacheWriteTokens * price.cacheWrite) /
    1_000_000
  );
}
