// Where API keys and ChatGPT sign-ins live: in the user's own configuration
// directory, never in a Project, so they are never committed with a Project's
// history.
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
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
  /** The account's subject, from its validated ID token. */
  readonly subject: string;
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
  const configDir =
    platform === "win32"
      ? (env["APPDATA"] ?? join(home, "AppData", "Roaming"))
      : (env["XDG_CONFIG_HOME"] ?? join(home, ".config"));
  return join(configDir, "pk-harness", "credentials.json");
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
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      if (isMissingFile(error)) return { version: 1, credentials: {} };
      throw error;
    }
    const parsed: unknown = JSON.parse(text);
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
    const temporary = `${file}.${String(process.pid)}.tmp`;
    await writeFile(temporary, `${JSON.stringify(contents, null, 2)}\n`, { mode: 0o600 });
    await chmod(temporary, 0o600);
    await rename(temporary, file);
  }

  function find(contents: CredentialsFile, service: string): Credential | undefined {
    return Object.hasOwn(contents.credentials, service) ? contents.credentials[service] : undefined;
  }

  async function update(
    service: string,
    change: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined> {
    // `mode` applies only to what is created here, so tighten existing ones too.
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await chmod(dirname(file), 0o700);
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

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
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
    typeof value["subject"] === "string" &&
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
