// OpenAI's sign-in service as the Sign in with ChatGPT guide for open-source
// apps describes it (developers.openai.com/siwc, "ChatGPT plan usage",
// checked December 2026): the fixed authorize and token endpoints, and the
// discovery document for the JWKS and the revocation endpoint.
import type { JsonWebKey } from "node:crypto";
import { ProviderError } from "../../contract.ts";
import type { Transport } from "../transport.ts";

export const ISSUER = "https://auth.openai.com";
export const AUTHORIZE_ENDPOINT = `${ISSUER}/api/accounts/authorize`;
const TOKEN_ENDPOINT = `${ISSUER}/api/accounts/oauth/token`;
const DISCOVERY = `${ISSUER}/.well-known/openid-configuration`;

/** The API that ChatGPT plan usage is granted for. */
export const RESOURCE = "https://api.openai.com/v1";
/** The scope without which a sign-in cannot pay for inference. */
export const PLAN_USAGE_SCOPE = "chatgpt.tokens.use.direct";
export const SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "resource.invoke",
  PLAN_USAGE_SCOPE,
] as const;

const TIMEOUT_MS = 30_000;

export interface TokenResponse {
  readonly accessToken: string;
  /** Always sent on the code exchange; a refresh that leaves it out keeps the old one. */
  readonly refreshToken: string | undefined;
  /** Present on the authorization-code exchange; a refresh may leave it out. */
  readonly idToken: string | undefined;
  /** The granted scopes, or `undefined` when a refresh did not restate them. */
  readonly scopes: readonly string[] | undefined;
  /** When the access token expires, as an ISO 8601 timestamp. */
  readonly expiresAt: string;
}

/** What a revocation request came to: done, refused, or worth trying again later. */
export type Revocation = "revoked" | "refused" | "unavailable";

/**
 * The sign-in service refused a grant. `unusable` means the refresh token can
 * no longer be used and the user must sign in again.
 */
export class GrantRefused extends Error {
  override readonly name = "GrantRefused";
  readonly code: string;
  readonly unusable: boolean;

  constructor(code: string, description: string | undefined) {
    super(description === undefined ? code : `${code}: ${description}`);
    this.code = code;
    this.unusable = UNUSABLE_REFRESH.has(code);
  }
}

// The refresh errors the guide says to answer by signing in again.
const UNUSABLE_REFRESH: ReadonlySet<string> = new Set([
  "invalid_grant",
  "invalid_refresh_token",
  "token_expired",
  "refresh_token_expired",
  "refresh_token_invalidated",
  "refresh_token_reused",
]);

export interface Discovery {
  readonly issuer: string;
  readonly jwksUri: string;
  readonly revocationEndpoint: string;
}

/** A client for OpenAI's sign-in service over the given transport. */
export function authServer(transport: Transport) {
  const fetch = transport.fetch ?? globalThis.fetch;

  async function request(url: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      throw new ProviderError(
        "connection",
        `Could not reach OpenAI's sign-in service: ${message(error)}`,
        {
          cause: error,
        },
      );
    }
  }

  async function postForm(url: string, form: Record<string, string>): Promise<Response> {
    return request(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(form).toString(),
    });
  }

  async function tokenGrant(form: Record<string, string>): Promise<TokenResponse> {
    const response = await postForm(TOKEN_ENDPOINT, form);
    const body = await jsonBody(response);
    if (!response.ok) {
      const code = typeof body["error"] === "string" ? body["error"] : undefined;
      if (code !== undefined && response.status < 500) {
        const description = body["error_description"];
        throw new GrantRefused(code, typeof description === "string" ? description : undefined);
      }
      throw new ProviderError(
        response.status >= 500 ? "server" : "invalid_response",
        `OpenAI's sign-in service answered ${String(response.status)}.`,
        { status: response.status },
      );
    }
    return tokenResponse(body);
  }

  return {
    async discover(): Promise<Discovery> {
      const response = await request(DISCOVERY);
      const body = await jsonBody(response);
      const { issuer, jwks_uri: jwksUri, revocation_endpoint: revocationEndpoint } = body;
      if (
        !response.ok ||
        typeof issuer !== "string" ||
        typeof jwksUri !== "string" ||
        typeof revocationEndpoint !== "string"
      ) {
        throw new ProviderError(
          "invalid_response",
          "OpenAI's sign-in configuration could not be read.",
        );
      }
      return { issuer, jwksUri, revocationEndpoint };
    },

    async jwks(uri: string): Promise<readonly JsonWebKey[]> {
      const response = await request(uri);
      const { keys } = await jsonBody(response);
      if (!response.ok || !Array.isArray(keys)) {
        throw new ProviderError("invalid_response", "OpenAI's signing keys could not be read.");
      }
      return keys as JsonWebKey[];
    },

    exchangeCode(grant: {
      clientId: string;
      code: string;
      codeVerifier: string;
      redirectUri: string;
    }): Promise<TokenResponse> {
      return tokenGrant({
        grant_type: "authorization_code",
        client_id: grant.clientId,
        code: grant.code,
        code_verifier: grant.codeVerifier,
        redirect_uri: grant.redirectUri,
        resource: RESOURCE,
      });
    },

    /** Leaves out `scope`, which keeps the grant as it was. */
    refresh(grant: { clientId: string; refreshToken: string }): Promise<TokenResponse> {
      return tokenGrant({
        grant_type: "refresh_token",
        client_id: grant.clientId,
        refresh_token: grant.refreshToken,
        resource: RESOURCE,
      });
    },

    /**
     * Ends the renewable session: an empty 200 confirms it. Network failures
     * and 5xx answers are `unavailable`, which the guide says to retry.
     */
    async revoke(
      endpoint: string,
      grant: { clientId: string; refreshToken: string },
    ): Promise<Revocation> {
      let response: Response;
      try {
        response = await postForm(endpoint, {
          token: grant.refreshToken,
          token_type_hint: "refresh_token",
          client_id: grant.clientId,
        });
      } catch (error) {
        if (error instanceof ProviderError) return "unavailable";
        throw error;
      }
      await response.body?.cancel();
      if (response.ok) return "revoked";
      return response.status >= 500 ? "unavailable" : "refused";
    },
  };
}

export type AuthServer = ReturnType<typeof authServer>;

function tokenResponse(body: Record<string, unknown>): TokenResponse {
  const {
    access_token: accessToken,
    refresh_token: refreshToken,
    id_token: idToken,
    expires_in: expiresIn,
    scope,
  } = body;
  if (
    typeof accessToken !== "string" ||
    typeof expiresIn !== "number" ||
    !optionalString(refreshToken) ||
    !optionalString(scope) ||
    !optionalString(idToken)
  ) {
    throw new ProviderError(
      "invalid_response",
      "OpenAI's sign-in service sent an incomplete token response.",
    );
  }
  return {
    accessToken,
    refreshToken,
    idToken,
    scopes: scope?.split(" ").filter((name) => name !== ""),
    expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
  };
}

function optionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

async function jsonBody(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
