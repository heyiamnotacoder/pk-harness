// Where API keys and ChatGPT sign-ins live: in the user's own configuration
// directory, never in a Project, so they are never committed with a Project's
// history.
import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  configDirectory,
  makePrivateDirectory,
  readJsonFile,
  writePrivateJsonFile,
} from "./lib/config-files.ts";
import { withFileLock } from "./lib/file-lock.ts";

export interface ApiKeyCredential {
  readonly type: "api_key";
  readonly apiKey: string;
}

/**
 * Sign in with ChatGPT, saved under the service `chatgpt`. The host id names
 * this installation to OpenAI and outlives sign-outs; the registration is the
 * OAuth client OpenAI issued for the user's account and workspace, reused on
 * later sign-ins; the tokens exist only while signed in.
 */
export interface ChatGPTCredential {
  readonly type: "chatgpt";
  /** This installation's `ext_agent_host_id`, a `urn:uuid:` URI. */
  readonly hostId: string;
  readonly registration?: ChatGPTRegistration;
  readonly tokens?: ChatGPTTokens;
}

export interface ChatGPTRegistration {
  /** The client id OpenAI issued at registration (`oaiapp_...`). */
  readonly clientId: string;
  /** The account's subject, from its validated ID token; absent until a sign-in has completed. */
  readonly subject?: string;
  readonly email?: string;
  /** The user signed in but did not allow use of their ChatGPT plan, so the next sign-in asks again. */
  readonly planUsageDeclined?: boolean;
}

export interface ChatGPTTokens {
  readonly accessToken: string;
  /** Rotates: each refresh replaces it. */
  readonly refreshToken: string;
  readonly scopes: readonly string[];
  /** When the access token expires, as an ISO 8601 timestamp. */
  readonly expiresAt: string;
}

/** A stored credential. */
export type Credential = ApiKeyCredential | ChatGPTCredential;

/** Saved credentials, keyed by service (`anthropic`, `openai`, `openrouter`, `chatgpt`, ...). */
export interface CredentialStore {
  read(service: string): Promise<Credential | undefined>;
  write(service: string, credential: Credential): Promise<void>;
  remove(service: string): Promise<void>;
  /**
   * Reads a credential, lets `change` decide its replacement (`undefined`
   * removes it), and saves that, with no other change to the same store in
   * between, even from another process. Returns what was saved.
   */
  update(
    service: string,
    change: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined>;
}

interface CredentialsFile {
  readonly version: 1;
  readonly credentials: Readonly<Record<string, Credential>>;
}

/**
 * The default credentials file: `$XDG_CONFIG_HOME/pk-harness/credentials.json`
 * (`~/.config/...` when unset) on macOS and Linux, `%APPDATA%\pk-harness\...`
 * on Windows.
 */
export function defaultCredentialsFile(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  return join(configDirectory(env, platform, home), "credentials.json");
}

/**
 * A credential store in one JSON file, readable and writable only by its owner
 * (mode 0600 in a 0700 directory). Writes replace the file atomically, and
 * every change holds a lock file next to it, so processes sharing the file
 * never lose each other's changes (a rotating ChatGPT refresh token depends on
 * it).
 */
export function fileCredentialStore(file: string = defaultCredentialsFile()): CredentialStore {
  async function load(): Promise<CredentialsFile> {
    const parsed = await readJsonFile(file);
    if (parsed === undefined) return { version: 1, credentials: {} };
    if (!isCredentialsFile(parsed)) {
      throw new Error(`${file} is not a pk-harness credentials file.`);
    }
    return parsed;
  }

  async function save(contents: CredentialsFile): Promise<void> {
    if (Object.keys(contents.credentials).length === 0) {
      await rm(file, { force: true });
      return;
    }
    await writePrivateJsonFile(file, contents);
  }

  function find(contents: CredentialsFile, service: string): Credential | undefined {
    return Object.hasOwn(contents.credentials, service) ? contents.credentials[service] : undefined;
  }

  async function update(
    service: string,
    change: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined> {
    // The lock file lives next to the credentials, in a folder only the user can read.
    await makePrivateDirectory(dirname(file));
    return withFileLock(`${file}.lock`, async () => {
      const contents = await load();
      const current = find(contents, service);
      const next = await change(current);
      if (next === current) return next;
      const others = Object.entries(contents.credentials).filter(([name]) => name !== service);
      await save({
        version: 1,
        credentials: Object.fromEntries(next === undefined ? others : [...others, [service, next]]),
      });
      return next;
    });
  }

  return {
    async read(service) {
      return find(await load(), service);
    },
    async write(service, credential) {
      await update(service, () => Promise.resolve(credential));
    },
    async remove(service) {
      await update(service, () => Promise.resolve(undefined));
    },
    update,
  };
}

function isCredentialsFile(value: unknown): value is CredentialsFile {
  if (!isRecord(value)) return false;
  const { version, credentials } = value;
  return version === 1 && isRecord(credentials) && Object.values(credentials).every(isCredential);
}

function isCredential(value: unknown): value is Credential {
  if (!isRecord(value)) return false;
  switch (value["type"]) {
    case "api_key":
      return typeof value["apiKey"] === "string";
    case "chatgpt":
      return (
        typeof value["hostId"] === "string" &&
        (value["registration"] === undefined || isRegistration(value["registration"])) &&
        (value["tokens"] === undefined || isTokens(value["tokens"]))
      );
    default:
      return false;
  }
}

function isRegistration(value: unknown): value is ChatGPTRegistration {
  return (
    isRecord(value) &&
    typeof value["clientId"] === "string" &&
    (value["subject"] === undefined || typeof value["subject"] === "string") &&
    (value["email"] === undefined || typeof value["email"] === "string") &&
    (value["planUsageDeclined"] === undefined || typeof value["planUsageDeclined"] === "boolean")
  );
}

function isTokens(value: unknown): value is ChatGPTTokens {
  return (
    isRecord(value) &&
    typeof value["accessToken"] === "string" &&
    typeof value["refreshToken"] === "string" &&
    typeof value["expiresAt"] === "string" &&
    Array.isArray(value["scopes"]) &&
    value["scopes"].every((scope) => typeof scope === "string")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
