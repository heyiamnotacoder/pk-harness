// What the two connections over the `openai` kit share: the client, error
// classification, and the parts of a conversation both APIs encode alike.
import OpenAI, { APIConnectionError, APIError, APIUserAbortError, OpenAIError } from "openai";
import type { ToolResult, Usage } from "../contract.ts";
import type { KitFailure } from "./errors.ts";
import { kitOptions, type Transport } from "./transport.ts";

export function openAIClient(apiKey: string, baseURL: string | undefined, transport: Transport) {
  return new OpenAI({
    apiKey,
    ...(baseURL === undefined ? {} : { baseURL }),
    ...kitOptions(transport),
  });
}

/** Classifies a failure from the `openai` kit; anything else is rethrown. */
export function classifyOpenAIError(error: unknown): KitFailure {
  if (error instanceof APIUserAbortError) return { kind: "cancelled", cause: error };
  if (error instanceof APIConnectionError) {
    return { kind: "connection", cause: error, message: error.message };
  }
  if (isAPIError(error)) {
    const code = typeof error.code === "string" ? error.code : undefined;
    return { kind: "api", status: error.status, code, message: error.message, cause: error };
  }
  if (error instanceof OpenAIError) {
    return { kind: "invalid", message: error.message, cause: error };
  }
  throw error;
}

/** `instanceof` alone types the error's status as `any`. */
function isAPIError(error: unknown): error is APIError {
  return error instanceof APIError;
}

/** Neither OpenAI API marks a failed tool result, so the text says so. */
export function toolResultText(result: ToolResult): string {
  return result.isError ? `Error: ${result.content}` : result.content;
}

/** OpenAI counts cached tokens inside the input; `Usage` keeps them apart. */
export function usageNetOfCache(counts: {
  readonly input: number;
  readonly cached: number;
  readonly output: number;
  readonly cacheWrite: number;
}): Usage {
  return {
    inputTokens: counts.input - counts.cached,
    outputTokens: counts.output,
    cacheReadTokens: counts.cached,
    cacheWriteTokens: counts.cacheWrite,
  };
}
