// When to compact the conversation (D31).
import type { Message, TurnRequest, Usage } from "../../providers/index.ts";

/** Compact once a request reaches this share of the context window, leaving room for the answer. */
export const COMPACT_AT = 0.8;

/** How many tokens the conversation held at the last request: its input and the answer it produced. */
export function contextTokens(usage: Usage): number {
  return usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens + usage.outputTokens;
}

/** About what a language model counts for one plot image (Anthropic: width × height / 750). */
const TOKENS_PER_IMAGE = 1500;

/**
 * A rough count, about four characters a token, for services that report no
 * usage; an image counts as `TOKENS_PER_IMAGE`, not as its base64 text.
 */
export function estimateTokens(request: TurnRequest): number {
  let images = 0;
  const messages = request.messages.map((message): Message => {
    if (message.role !== "tool_results") return message;
    return {
      ...message,
      results: message.results.map(({ images: shown, ...result }) => {
        images += shown?.length ?? 0;
        return result;
      }),
    };
  });
  const characters =
    request.system.length + JSON.stringify(messages).length + JSON.stringify(request.tools).length;
  return Math.ceil(characters / 4) + images * TOKENS_PER_IMAGE;
}

/** Whether a conversation of `tokens` is near a context window of `window`. */
export function nearContextWindow(tokens: number, window: number): boolean {
  return tokens >= COMPACT_AT * window;
}
