// The access token of a ChatGPT sign-in, refreshed before it expires and when
// OpenAI rejects it. Refresh tokens rotate, so every refresh happens inside the
// credential store's update, which serialises it across processes; whoever
// comes second finds the fresh token already saved and uses it.
import { ProviderError } from "../../contract.ts";
import type {
  ChatGPTCredential,
  ChatGPTTokens,
  Credential,
  CredentialStore,
} from "../../credentials.ts";
import { GrantRefused, type AuthServer, type TokenResponse } from "./auth-server.ts";

export const CHATGPT_SERVICE = "chatgpt";

/** Refresh this long before the access token expires. */
const REFRESH_MARGIN_MS = 5 * 60_000;

export interface AccessTokens {
  /** A usable access token, refreshed first if it is about to expire. */
  current(): Promise<string>;
  /** A token newer than `rejected`, which OpenAI just refused. */
  renew(rejected: string): Promise<string>;
  /** Forgets the tokens, since even a renewed `rejected` was refused, unless they changed meanwhile. */
  discard(rejected: string): Promise<void>;
}

export function chatGPTAccessTokens(store: CredentialStore, server: AuthServer): AccessTokens {
  async function obtain(needsRefresh: (tokens: ChatGPTTokens) => boolean): Promise<string> {
    let refused: GrantRefused | undefined;
    const saved = await store.update(CHATGPT_SERVICE, async (current) => {
      const credential = asChatGPT(current);
      const { tokens, registration } = credential ?? {};
      if (credential === undefined || tokens === undefined || registration === undefined) {
        throw signInAgain("You are not signed in to ChatGPT");
      }
      if (!needsRefresh(tokens)) return credential;
      try {
        const fresh = await server.refresh({
          clientId: registration.clientId,
          refreshToken: tokens.refreshToken,
        });
        return { ...credential, tokens: storedTokens(fresh, tokens) };
      } catch (error) {
        if (!(error instanceof GrantRefused)) throw error;
        if (!error.unusable) {
          throw new ProviderError(
            "config",
            `OpenAI no longer accepts pk-harness's ChatGPT registration (${error.message}). ` +
              "Run `pkh login chatgpt --new-account`.",
            { cause: error },
          );
        }
        // The sign-in is over: forget its tokens, keep the registration for the next one.
        refused = error;
        return withoutTokens(credential);
      }
    });
    if (refused !== undefined) {
      throw signInAgain("Your ChatGPT sign-in has expired or was revoked", refused);
    }
    const tokens = asChatGPT(saved)?.tokens;
    if (tokens === undefined) throw signInAgain("You are not signed in to ChatGPT");
    return tokens.accessToken;
  }

  return {
    current: () => obtain(expiresSoon),
    renew: (rejected) => obtain((tokens) => tokens.accessToken === rejected || expiresSoon(tokens)),
    async discard(rejected) {
      await store.update(CHATGPT_SERVICE, (current) => {
        const credential = asChatGPT(current);
        return Promise.resolve(
          credential?.tokens?.accessToken === rejected ? withoutTokens(credential) : credential,
        );
      });
    },
  };
}

/**
 * Sends a request with the current access token and, if OpenAI rejects it,
 * once more with a renewed one.
 */
export async function withAccessToken<T>(
  tokens: AccessTokens,
  send: (accessToken: string) => Promise<T>,
): Promise<T> {
  const token = await tokens.current();
  try {
    return await send(token);
  } catch (error) {
    if (!(error instanceof ProviderError && error.kind === "auth")) throw error;
  }
  const renewed = await tokens.renew(token);
  try {
    return await send(renewed);
  } catch (error) {
    if (!(error instanceof ProviderError && error.kind === "auth")) throw error;
    // Refused even when fresh: the user disconnected pk-harness, or the grant is gone.
    await tokens.discard(renewed);
    throw signInAgain(`ChatGPT did not accept pk-harness's sign-in (${error.message})`, error);
  }
}

/** The ChatGPT credential in `credential`, which must be one if present. */
export function asChatGPT(credential: Credential | undefined): ChatGPTCredential | undefined {
  if (credential === undefined || credential.type === "chatgpt") return credential;
  throw new ProviderError(
    "config",
    `The saved "${CHATGPT_SERVICE}" credential is not a ChatGPT sign-in.`,
  );
}

/**
 * The tokens to save from a token response. A refresh that leaves out the
 * refresh token or the scopes keeps the previous ones.
 */
export function storedTokens(response: TokenResponse, previous?: ChatGPTTokens): ChatGPTTokens {
  const refreshToken = response.refreshToken ?? previous?.refreshToken;
  if (refreshToken === undefined) {
    throw new ProviderError(
      "invalid_response",
      "OpenAI's sign-in service sent no refresh token; pk-harness asks for one with offline_access.",
    );
  }
  return {
    accessToken: response.accessToken,
    refreshToken,
    scopes: response.scopes ?? previous?.scopes ?? [],
    expiresAt: response.expiresAt,
  };
}

export function withoutTokens(credential: ChatGPTCredential): ChatGPTCredential {
  return {
    type: "chatgpt",
    hostId: credential.hostId,
    ...(credential.registration === undefined ? {} : { registration: credential.registration }),
  };
}

function expiresSoon(tokens: ChatGPTTokens): boolean {
  return Date.parse(tokens.expiresAt) - Date.now() < REFRESH_MARGIN_MS;
}

function signInAgain(reason: string, cause?: unknown): ProviderError {
  return new ProviderError("auth", `${reason}. Sign in again with \`pkh login chatgpt\`.`, {
    cause,
  });
}
