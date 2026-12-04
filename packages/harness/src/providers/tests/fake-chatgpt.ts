// A stand-in for OpenAI's Sign in with ChatGPT endpoints, answering in the
// shapes the guide documents (developers.openai.com/siwc, "ChatGPT plan usage",
// December 2026): discovery, JWKS, the token endpoint (authorization code and
// refresh grants), revocation, and the account's language-model catalog. It
// also plays the user's browser: given the authorization URL it records it and
// follows the redirect to pk-harness's loopback callback.
//
// The ID token is signed at test time with a key this file generates, since
// its nonce must match the one pk-harness chose; everything else is fixed.
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import type { ChatGPTCredential, CredentialStore } from "../credentials.ts";

export const ISSUER = "https://auth.openai.com";
const DISCOVERY = `${ISSUER}/.well-known/openid-configuration`;
const JWKS_URI = `${ISSUER}/.well-known/jwks.json`;
const TOKEN = `${ISSUER}/api/accounts/oauth/token`;
const REVOKE = `${ISSUER}/api/accounts/oauth/revoke`;
const MODELS = "https://api.openai.com/v1/models";

export const ACCOUNT = { subject: "user-7Hq2mXc9", email: "ada@example.com" } as const;
export const ISSUED_CLIENT_ID = "oaiapp_4fKq8ZxR2mWd";
export const ALL_SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "resource.invoke",
  "chatgpt.tokens.use.direct",
];

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "pkh-test-key";

export interface RecordedCall {
  readonly method: string;
  readonly url: string;
  readonly form: Record<string, string>;
  readonly authorization: string | null;
}

/** What the browser does once the user is at OpenAI's sign-in page. */
export interface BrowserBehaviour {
  /** The user declines (`error=access_denied`). */
  readonly deny?: boolean;
  /** The callback carries a state other than the one sent. */
  readonly wrongState?: boolean;
  /** The client id the callback reports; the issued one on a new registration by default. */
  readonly callbackClientId?: string;
}

export interface FakeChatGPTOptions {
  /** Scopes the token endpoint grants; all requested ones by default. */
  readonly grantedScopes?: readonly string[];
  /** Changes the ID token's claims before signing, to test validation. */
  readonly idTokenClaims?: (claims: Record<string, unknown>) => Record<string, unknown>;
  /** Signs the ID token with a key OpenAI does not publish. */
  readonly forgeIdToken?: boolean;
  /** How the refresh grant answers. */
  readonly refresh?: "ok" | "invalid_grant" | "unreachable";
  /** How revocation answers. */
  readonly revoke?: "ok" | "server_error";
  /** Refuses every access token, as after the user disconnected pk-harness in ChatGPT. */
  readonly disconnected?: boolean;
  /** Answers Responses requests carrying a valid access token. */
  readonly responses?: (request: Request) => Promise<Response>;
}

interface PendingCode {
  readonly clientId: string;
  readonly nonce: string;
  readonly redirectUri: string;
  readonly challenge: string;
  readonly resource: string;
}

export function fakeChatGPT(options: FakeChatGPTOptions = {}) {
  const calls: RecordedCall[] = [];
  const authorizations: URL[] = [];
  const codes = new Map<string, PendingCode>();
  const validAccess = new Set<string>();
  const validRefresh = new Set<string>();
  let serial = 0;

  function issueTokens(clientId: string, nonce: string | undefined): Record<string, unknown> {
    serial += 1;
    const access = `access-${String(serial)}`;
    const refresh = `refresh-${String(serial)}`;
    validAccess.add(access);
    validRefresh.add(refresh);
    const now = Math.floor(Date.now() / 1000);
    return {
      access_token: access,
      refresh_token: refresh,
      id_token: idToken({
        iss: ISSUER,
        aud: clientId,
        sub: ACCOUNT.subject,
        email: ACCOUNT.email,
        iat: now,
        exp: now + 3600,
        ...(nonce === undefined ? {} : { nonce }),
      }),
      token_type: "Bearer",
      expires_in: 3600,
      scope: (options.grantedScopes ?? ALL_SCOPES).join(" "),
      earliest_refresh_at: now + 60,
    };
  }

  function idToken(claims: Record<string, unknown>): string {
    const header = base64url(JSON.stringify({ alg: "RS256", kid: KID, typ: "JWT" }));
    const payload = base64url(JSON.stringify(options.idTokenClaims?.(claims) ?? claims));
    const key = options.forgeIdToken
      ? generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey
      : privateKey;
    const signature = sign("sha256", Buffer.from(`${header}.${payload}`), key);
    return `${header}.${payload}.${signature.toString("base64url")}`;
  }

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = request.method === "GET" ? "" : await request.clone().text();
    const form = Object.fromEntries(new URLSearchParams(text));
    calls.push({
      method: request.method,
      url: `${url.origin}${url.pathname}`,
      form,
      authorization: request.headers.get("authorization"),
    });
    const endpoint = `${url.origin}${url.pathname}`;

    if (endpoint === DISCOVERY) {
      return json(200, {
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/api/accounts/authorize`,
        token_endpoint: TOKEN,
        revocation_endpoint: REVOKE,
        jwks_uri: JWKS_URI,
      });
    }
    if (endpoint === JWKS_URI) {
      return json(200, {
        keys: [{ ...publicKey.export({ format: "jwk" }), kid: KID, use: "sig", alg: "RS256" }],
      });
    }
    if (endpoint === TOKEN && form["grant_type"] === "authorization_code") {
      const pending = codes.get(form["code"] ?? "");
      codes.delete(form["code"] ?? "");
      const verifier = form["code_verifier"] ?? "";
      if (
        pending === undefined ||
        pending.clientId !== form["client_id"] ||
        pending.redirectUri !== form["redirect_uri"] ||
        pending.resource !== form["resource"] ||
        createHash("sha256").update(verifier).digest("base64url") !== pending.challenge
      ) {
        return json(400, {
          error: "invalid_grant",
          error_description: "Invalid authorization code.",
        });
      }
      return json(200, issueTokens(pending.clientId, pending.nonce));
    }
    if (endpoint === TOKEN && form["grant_type"] === "refresh_token") {
      if (options.refresh === "unreachable") throw new TypeError("fetch failed");
      const token = form["refresh_token"] ?? "";
      if (options.refresh === "invalid_grant" || !validRefresh.has(token)) {
        return json(400, {
          error: "invalid_grant",
          error_description: "Refresh token is invalid.",
        });
      }
      // Refresh tokens rotate: the old one stops working.
      validRefresh.delete(token);
      return json(200, issueTokens(form["client_id"] ?? "", undefined));
    }
    if (endpoint === REVOKE) {
      if (options.revoke === "server_error") return json(503, { error: "temporarily_unavailable" });
      validRefresh.delete(form["token"] ?? "");
      return new Response(null, { status: 200 });
    }
    if (endpoint === MODELS || endpoint.startsWith("https://api.openai.com/v1/")) {
      const bearer = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
      if (options.disconnected === true || !validAccess.has(bearer)) {
        return json(401, {
          error: {
            message: "The access token is expired.",
            type: "invalid_request_error",
            param: null,
            code: "subscription_sharing_invalid_user",
          },
        });
      }
      if (endpoint === MODELS) {
        return json(200, {
          models: [
            { slug: "gpt-6.2-sol", display_name: "GPT-6.2 Sol", visibility: "list" },
            { slug: "gpt-6.2-sol-internal", display_name: "Internal", visibility: "hide" },
            { slug: "gpt-6.1-sol", display_name: "GPT-6.1 Sol", visibility: "list" },
          ],
        });
      }
      if (options.responses === undefined) throw new Error(`No handler for ${endpoint}`);
      return options.responses(request);
    }
    throw new Error(`The fake ChatGPT server has no ${request.method} ${endpoint}`);
  };

  /** Plays the browser: records the authorization URL and returns to the loopback callback. */
  async function browser(authorizeUrl: string, behaviour: BrowserBehaviour = {}): Promise<void> {
    const url = new URL(authorizeUrl);
    authorizations.push(url);
    const param = (name: string) => url.searchParams.get(name) ?? "";
    const callback = new URL(param("redirect_uri"));
    const state = behaviour.wrongState ? "not-the-state" : param("state");
    callback.searchParams.set("state", state);
    if (behaviour.deny) {
      callback.searchParams.set("error", "access_denied");
    } else {
      const newRegistration = param("client_id") === "dynamic_agent_client";
      const clientId = newRegistration ? ISSUED_CLIENT_ID : param("client_id");
      const code = `code-${String(codes.size + authorizations.length)}`;
      codes.set(code, {
        clientId,
        nonce: param("nonce"),
        redirectUri: param("redirect_uri"),
        challenge: param("code_challenge"),
        resource: param("resource"),
      });
      callback.searchParams.set("code", code);
      callback.searchParams.set("scope", (options.grantedScopes ?? ALL_SCOPES).join(" "));
      const reported = behaviour.callbackClientId ?? (newRegistration ? clientId : undefined);
      if (reported !== undefined) callback.searchParams.set("client_id", reported);
    }
    // The loopback server is real, so this uses the real network stack.
    const response = await globalThis.fetch(callback);
    await response.text();
  }

  return {
    transport: { fetch, maxRetries: 0 },
    browser,
    /** Every request pk-harness sent, in order. */
    calls,
    /** The authorization URLs the browser was sent to. */
    authorizations,
    /** Requests to one endpoint, by path suffix such as `/oauth/token`. */
    callsTo: (suffix: string) => calls.filter((call) => call.url.endsWith(suffix)),
    /** Makes every issued access token stale, as an hour passing would. */
    expireAccessTokens: () => {
      validAccess.clear();
    },
  };
}

export type FakeChatGPT = ReturnType<typeof fakeChatGPT>;

function base64url(text: string): string {
  return Buffer.from(text).toString("base64url");
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** The saved ChatGPT sign-in, if any. */
export async function savedChatGPT(store: CredentialStore): Promise<ChatGPTCredential | undefined> {
  const credential = await store.read("chatgpt");
  if (credential !== undefined && credential.type !== "chatgpt") throw new Error("not ChatGPT");
  return credential;
}
