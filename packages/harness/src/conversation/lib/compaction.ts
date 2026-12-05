// When to compact the conversation (D31).
import type { TurnRequest, Usage } from "../../providers/index.ts";

/** Compact once a request reaches this share of the context window, leaving room for the answer. */
export const COMPACT_AT = 0.8;

/** How many tokens the conversation held at the last request: its input and the answer it produced. */
export function contextTokens(usage: Usage): number {
  return usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens + usage.outputTokens;
}

/** A rough count, about four characters a token, for services that report no usage. */
export function estimateTokens(request: TurnRequest): number {
  const characters =
    request.system.length +
    JSON.stringify(request.messages).length +
    JSON.stringify(request.tools).length;
  return Math.ceil(characters / 4);
}

/** Whether a conversation of `tokens` is near a context window of `window`. */
export function nearContextWindow(tokens: number, window: number): boolean {
  return tokens >= COMPACT_AT * window;
}
