// Turning a vendor kit's failure into a ProviderError. Both kits share the same
// error shape (Stainless-generated), so each connection classifies the error
// with its own kit's classes and this file maps the result.
import { ProviderError, type ProviderErrorKind } from "../contract.ts";

/** What a connection learned about a failed request from its kit. */
export type KitFailure =
  | { readonly kind: "cancelled"; readonly cause: unknown }
  | { readonly kind: "connection"; readonly cause: unknown; readonly message: string }
  /** The kit could not make sense of what the service sent. */
  | { readonly kind: "invalid"; readonly cause: unknown; readonly message: string }
  | {
      readonly kind: "api";
      /** The HTTP status; absent for an error event inside a stream. */
      readonly status: number | undefined;
      /** The service's error type or code, such as `overloaded_error` or `rate_limit_exceeded`. */
      readonly code: string | undefined;
      readonly message: string;
      readonly cause: unknown;
    };

export function toProviderError(serviceName: string, failure: KitFailure): ProviderError {
  switch (failure.kind) {
    case "cancelled":
      return new ProviderError("cancelled", `The request to ${serviceName} was cancelled.`, {
        cause: failure.cause,
      });
    case "connection":
      return new ProviderError("connection", `Could not reach ${serviceName}: ${failure.message}`, {
        cause: failure.cause,
      });
    case "invalid":
      return new ProviderError("invalid_response", `${serviceName}: ${failure.message}`, {
        cause: failure.cause,
      });
    case "api": {
      const kind =
        failure.status === undefined ? kindForCode(failure.code) : kindForStatus(failure.status);
      return new ProviderError(kind, `${serviceName}: ${failure.message}`, {
        cause: failure.cause,
        ...(failure.status === undefined ? {} : { status: failure.status }),
      });
    }
  }
}

function kindForStatus(status: number): ProviderErrorKind {
  if (status === 401) return "auth";
  if (status === 402 || status === 403) return "permission";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limit";
  if (status === 503 || status === 529) return "overloaded";
  if (status === 408 || status >= 500) return "server";
  return "bad_request";
}

/**
 * Classifies an error reported inside a stream, where there is no HTTP status,
 * from the service's error type (Anthropic) or code (OpenAI).
 */
export function kindForCode(code: string | null | undefined): ProviderErrorKind {
  if (code === undefined || code === null) return "server";
  const planUsage = PLAN_USAGE_CODES[code];
  if (planUsage !== undefined) return planUsage;
  if (code.includes("rate_limit")) return "rate_limit";
  if (code === "overloaded_error") return "overloaded";
  if (code === "authentication_error" || code === "invalid_api_key") return "auth";
  if (code === "permission_error") return "permission";
  if (code === "not_found_error" || code === "model_not_found") return "not_found";
  if (
    code === "invalid_request_error" ||
    code === "request_too_large" ||
    code === "context_length_exceeded" ||
    code.startsWith("invalid_")
  ) {
    return "bad_request";
  }
  return "server";
}

/** The ChatGPT plan route's own error codes, from the Sign in with ChatGPT guide. */
const PLAN_USAGE_CODES: Readonly<Record<string, ProviderErrorKind>> = {
  subscription_sharing_user_not_eligible: "permission",
  subscription_sharing_usage_limit_exceeded: "rate_limit",
  subscription_sharing_usage_unavailable: "overloaded",
  subscription_sharing_unsupported_capability: "bad_request",
  subscription_sharing_route_not_supported: "permission",
  subscription_sharing_invalid_user: "auth",
  subscription_sharing_user_unavailable: "overloaded",
  chatpass_v2_scope_not_authorized: "permission",
  chatpass_v2_invalid_authorization_context: "permission",
};
