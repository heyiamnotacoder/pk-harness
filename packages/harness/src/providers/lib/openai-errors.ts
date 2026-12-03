import { APIConnectionError, APIError, APIUserAbortError, OpenAIError } from "openai";
import type { KitFailure } from "./errors.ts";

/** Classifies a failure from the `openai` kit; anything else is rethrown. */
export function classifyOpenAIError(error: unknown): KitFailure {
  if (error instanceof APIUserAbortError) return { kind: "cancelled", cause: error };
  if (error instanceof APIConnectionError) {
    return { kind: "connection", cause: error, message: error.message };
  }
  if (isAPIError(error)) {
    return { kind: "api", status: error.status, message: error.message, cause: error };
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
