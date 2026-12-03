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
      readonly status: number | undefined;
      readonly message: string;
      readonly cause: unknown;
    };

export function toProviderError(service: string, failure: KitFailure): ProviderError {
  switch (failure.kind) {
    case "cancelled":
      return new ProviderError("cancelled", `The request to ${service} was cancelled.`, {
        cause: failure.cause,
      });
    case "connection":
      return new ProviderError("connection", `Could not reach ${service}: ${failure.message}`, {
        cause: failure.cause,
      });
    case "invalid":
      return new ProviderError("invalid_response", `${service}: ${failure.message}`, {
        cause: failure.cause,
      });
    case "api": {
      const kind = kindForStatus(failure.status);
      return new ProviderError(kind, `${service}: ${failure.message}`, {
        cause: failure.cause,
        ...(failure.status === undefined ? {} : { status: failure.status }),
      });
    }
  }
}

function kindForStatus(status: number | undefined): ProviderErrorKind {
  if (status === undefined) return "server"; // an error event inside a stream
  if (status === 401) return "auth";
  if (status === 402 || status === 403) return "permission";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limit";
  if (status === 503 || status === 529) return "overloaded";
  if (status === 408 || status >= 500) return "server";
  return "bad_request";
}
