// How users give pk-harness access to a provider without editing the
// credentials file: saving an API key for a service, Sign in with ChatGPT, and
// signing out of either.
import { ProviderError } from "./contract.ts";
import { fileCredentialStore, type CredentialStore } from "./credentials.ts";
import { CHATGPT_SERVICE } from "./lib/chatgpt/access-token.ts";
import {
  signInWithChatGPT as signIn,
  signOutOfChatGPT,
  type ChatGPTAccount,
  type SignInOptions,
  type SignOutResult,
} from "./lib/chatgpt/sign-in.ts";
import { ANTHROPIC, COMPATIBLE_SERVICES, OPENAI } from "./lib/services.ts";
import type { Transport } from "./lib/transport.ts";

export type { ChatGPTAccount, SignOutResult };

/** A service the user can sign in to: with an API key, or with ChatGPT. */
export interface LoginService {
  readonly id: string;
  readonly name: string;
  readonly method: "api_key" | "chatgpt";
}

/** Every service `pkh login` accepts, ChatGPT first. */
export function loginServices(): readonly LoginService[] {
  return [
    { id: CHATGPT_SERVICE, name: "ChatGPT (your ChatGPT plan, for OpenAI)", method: "chatgpt" },
    ...[ANTHROPIC, OPENAI, ...Object.values(COMPATIBLE_SERVICES)].map((service): LoginService => ({
      id: service.id,
      name: service.name,
      method: "api_key",
    })),
  ];
}

export interface StoreOptions {
  /** The user's credentials file by default. */
  readonly credentials?: CredentialStore;
  readonly transport?: Transport;
}

/** Saves an API key for one of `loginServices()`. */
export async function saveApiKey(
  service: string,
  apiKey: string,
  options: StoreOptions = {},
): Promise<void> {
  const found = loginServices().find((candidate) => candidate.id === service);
  if (found?.method !== "api_key") {
    throw new ProviderError(
      "config",
      found === undefined
        ? `There is no service called "${service}".`
        : `${found.name} is signed in to, not given an API key.`,
    );
  }
  const key = apiKey.trim();
  if (key === "" || /\s/.test(key)) {
    throw new ProviderError("config", "That is not an API key: it is empty or contains spaces.");
  }
  await (options.credentials ?? fileCredentialStore()).write(service, {
    type: "api_key",
    apiKey: key,
  });
}

/**
 * Signs in with ChatGPT in the user's browser and saves the sign-in, so that
 * `connect` reaches OpenAI through the user's ChatGPT plan when no OpenAI API
 * key is set.
 */
export function signInWithChatGPT(
  options: Omit<SignInOptions, "credentials"> & { readonly credentials?: CredentialStore },
): Promise<ChatGPTAccount> {
  return signIn({ ...options, credentials: options.credentials ?? fileCredentialStore() });
}

/**
 * Forgets a service's saved credential. For ChatGPT this first revokes the
 * session at OpenAI; `revoked` says whether OpenAI confirmed it.
 */
export async function signOut(service: string, options: StoreOptions = {}): Promise<SignOutResult> {
  const store = options.credentials ?? fileCredentialStore();
  if (service === CHATGPT_SERVICE) return signOutOfChatGPT(store, options.transport);
  const saved = await store.read(service);
  if (saved === undefined) return { removed: false, revoked: false };
  await store.remove(service);
  return { removed: true, revoked: false };
}
