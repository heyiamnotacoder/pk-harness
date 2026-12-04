// Sign in with ChatGPT for an open-source app, written from OpenAI's guide
// (developers.openai.com/siwc, "Registration and sign-in", checked December
// 2026): a loopback OAuth flow with PKCE that registers pk-harness as the
// user's own client on first sign-in and reuses that client afterwards.
//
// Two choices the guide leaves open: only one ChatGPT account is kept (a new
// registration replaces it), and no `id_token_hint` is sent, so no token ever
// appears in the URL the terminal prints; `login_hint` preselects the account.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { ProviderError } from "../../contract.ts";
import type { ChatGPTRegistration, CredentialStore } from "../../credentials.ts";
import type { Transport } from "../transport.ts";
import { CHATGPT_SERVICE, asChatGPT, storedTokens, withoutTokens } from "./access-token.ts";
import {
  AUTHORIZE_ENDPOINT,
  GrantRefused,
  ISSUER,
  PLAN_USAGE_SCOPE,
  RESOURCE,
  SCOPES,
  authServer,
  type AuthServer,
  type TokenResponse,
} from "./auth-server.ts";
import { validateIdToken } from "./id-token.ts";
import { listenForCallback, PREFERRED_PORT } from "./loopback.ts";

/** How pk-harness names itself to the user in ChatGPT's consent screen and settings. */
const AGENT_NAME = "pk-harness";
/** The OAuth client for a first sign-in; OpenAI issues the real one during it. */
const NEW_REGISTRATION = "dynamic_agent_client";
const DEFAULT_TIMEOUT_MS = 10 * 60_000;

export interface SignInOptions {
  /** Opens the sign-in page in the user's browser. Called once the callback is listening. */
  readonly openBrowser: (url: string) => void | Promise<void>;
  /** Where the sign-in is saved; the user's credentials file by default. */
  readonly credentials: CredentialStore;
  readonly transport?: Transport;
  /** Registers anew, for another ChatGPT account or workspace, instead of reusing the saved client. */
  readonly newAccount?: boolean;
  readonly signal?: AbortSignal;
  /** How long to wait for the browser; ten minutes by default. */
  readonly timeoutMs?: number;
  /** The loopback port to try first (1455 by default; 0 picks any free port). */
  readonly port?: number;
}

/** The ChatGPT account pk-harness is now signed in to. */
export interface ChatGPTAccount {
  readonly subject: string;
  readonly email: string | undefined;
}

export async function signInWithChatGPT(options: SignInOptions): Promise<ChatGPTAccount> {
  const store = options.credentials;
  const server = authServer(options.transport ?? {});

  // The host id is chosen and saved before the first sign-in, and kept for good.
  const saved = asChatGPT(
    await store.update(CHATGPT_SERVICE, (current) =>
      Promise.resolve(
        asChatGPT(current) ?? { type: "chatgpt", hostId: `urn:uuid:${randomUUID()}` },
      ),
    ),
  );
  if (saved === undefined) throw new Error("unreachable: the host id was just saved");
  const registration = options.newAccount === true ? undefined : saved.registration;

  const loopback = await listenForCallback(options.port ?? PREFERRED_PORT);
  try {
    const attempt = {
      state: random(32),
      nonce: random(32),
      verifier: random(48),
      redirectUri: loopback.redirectUri,
    };
    await options.openBrowser(authorizationUrl(attempt, saved.hostId, registration).toString());
    const callback = await waitFor(
      loopback.callback,
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      options.signal,
    );

    if (callback.get("state") !== attempt.state) {
      throw failed("the browser's answer did not match this sign-in");
    }
    const error = callback.get("error");
    if (error === "access_denied") {
      throw new ProviderError("permission", "You declined the sign-in in the browser.");
    }
    if (error !== null) throw failed(`OpenAI answered "${error}"`);
    const code = callback.get("code");
    if (code === null) throw failed("OpenAI sent no authorization code");
    const clientId = issuedClient(callback.get("client_id"), registration);

    const tokens = await exchange(server, {
      clientId,
      code,
      codeVerifier: attempt.verifier,
      redirectUri: attempt.redirectUri,
    });
    const account = await verifiedAccount(server, tokens, clientId, attempt.nonce);
    if (registration !== undefined && account.subject !== registration.subject) {
      throw failed(
        "you signed in to a different ChatGPT account; use `pkh login chatgpt --new-account` to switch",
      );
    }

    const confirmed: ChatGPTRegistration = {
      clientId,
      subject: account.subject,
      ...(account.email === undefined ? {} : { email: account.email }),
    };
    if (!tokens.scopes.includes(PLAN_USAGE_SCOPE)) {
      await store.write(CHATGPT_SERVICE, {
        type: "chatgpt",
        hostId: saved.hostId,
        registration: { ...confirmed, planUsageDeclined: true },
      });
      throw new ProviderError(
        "permission",
        "You signed in but did not allow pk-harness to use your ChatGPT plan. Run " +
          "`pkh login chatgpt` again and allow it, or save an OpenAI API key with `pkh login openai`.",
      );
    }
    await store.write(CHATGPT_SERVICE, {
      type: "chatgpt",
      hostId: saved.hostId,
      registration: confirmed,
      tokens: storedTokens(tokens),
    });
    return account;
  } finally {
    await loopback.close();
  }
}

export interface SignOutResult {
  /** Whether there were tokens to forget. */
  readonly removed: boolean;
  /** Whether OpenAI confirmed the session was revoked. */
  readonly revoked: boolean;
}

const REVOKE_ATTEMPTS = 3;

/**
 * Revokes the renewable session, then forgets the tokens. The registration and
 * host id stay, so the next sign-in reuses them. The tokens are forgotten even
 * when OpenAI cannot confirm the revocation; the user can then disconnect
 * pk-harness in ChatGPT's settings.
 */
export async function signOutOfChatGPT(
  store: CredentialStore,
  transport: Transport = {},
): Promise<SignOutResult> {
  const server = authServer(transport);
  let result: SignOutResult = { removed: false, revoked: false };
  await store.update(CHATGPT_SERVICE, async (current) => {
    const credential = asChatGPT(current);
    if (credential?.tokens === undefined) return current;
    const revoked =
      credential.registration !== undefined &&
      (await revoke(server, credential.registration.clientId, credential.tokens.refreshToken));
    result = { removed: true, revoked };
    return withoutTokens(credential);
  });
  return result;
}

async function revoke(
  server: AuthServer,
  clientId: string,
  refreshToken: string,
): Promise<boolean> {
  for (let attempt = 1; attempt <= REVOKE_ATTEMPTS; attempt += 1) {
    try {
      const { revocationEndpoint } = await server.discover();
      if (await server.revoke(revocationEndpoint, { clientId, refreshToken })) return true;
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
    }
    if (attempt < REVOKE_ATTEMPTS) await sleep(250 * 2 ** attempt);
  }
  return false;
}

function authorizationUrl(
  attempt: { state: string; nonce: string; verifier: string; redirectUri: string },
  hostId: string,
  registration: ChatGPTRegistration | undefined,
): URL {
  const url = new URL(AUTHORIZE_ENDPOINT);
  const params: Record<string, string> = {
    client_id: registration?.clientId ?? NEW_REGISTRATION,
    ...(registration === undefined ? { agent_name_hint: AGENT_NAME } : {}),
    ext_agent_host_id: hostId,
    ...(registration?.email === undefined ? {} : { login_hint: registration.email }),
    // After a declined permission, the consent screen must show again.
    ...(registration?.planUsageDeclined === true ? { prompt: "consent" } : {}),
    response_type: "code",
    redirect_uri: attempt.redirectUri,
    scope: SCOPES.join(" "),
    resource: RESOURCE,
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(attempt.verifier).digest("base64url"),
  };
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return url;
}

/** The client id this sign-in is for, checked against what the callback reported. */
function issuedClient(
  reported: string | null,
  registration: ChatGPTRegistration | undefined,
): string {
  if (registration !== undefined) {
    if (reported !== null && reported !== registration.clientId) {
      throw failed("OpenAI answered for another client than pk-harness's saved one");
    }
    return registration.clientId;
  }
  if (reported === null || reported === NEW_REGISTRATION) {
    throw failed("OpenAI did not finish registering pk-harness");
  }
  return reported;
}

async function exchange(
  server: AuthServer,
  grant: Parameters<AuthServer["exchangeCode"]>[0],
): Promise<TokenResponse> {
  try {
    return await server.exchangeCode(grant);
  } catch (error) {
    if (error instanceof GrantRefused) throw failed(`OpenAI refused the code (${error.message})`);
    throw error;
  }
}

async function verifiedAccount(
  server: AuthServer,
  tokens: TokenResponse,
  clientId: string,
  nonce: string,
): Promise<ChatGPTAccount> {
  if (tokens.idToken === undefined) throw failed("OpenAI sent no ID token");
  const discovery = await server.discover();
  if (discovery.issuer !== ISSUER)
    throw failed("OpenAI's sign-in configuration names another issuer");
  const keys = await server.jwks(discovery.jwksUri);
  try {
    return validateIdToken(tokens.idToken, { issuer: ISSUER, clientId, nonce, keys });
  } catch (error) {
    throw failed(error instanceof Error ? error.message : String(error));
  }
}

async function waitFor<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const stop = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(
        timeout.aborted
          ? failed("the browser did not come back in time")
          : new ProviderError("cancelled", "Sign-in was cancelled."),
      );
    };
    if (stop.aborted) {
      onAbort();
      return;
    }
    stop.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        stop.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        stop.removeEventListener("abort", onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

function failed(reason: string): ProviderError {
  return new ProviderError("auth", `Sign-in with ChatGPT failed: ${reason}.`);
}

function random(bytes: number): string {
  return randomBytes(bytes).toString("base64url");
}
