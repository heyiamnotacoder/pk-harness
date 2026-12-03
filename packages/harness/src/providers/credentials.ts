// Where API keys live: in the user's own configuration directory, never in a
// Project, so they are never committed with a Project's history.
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface ApiKeyCredential {
  readonly type: "api_key";
  readonly apiKey: string;
}

/** A stored credential. Sign in with ChatGPT (M2-2) adds its token kind here. */
export type Credential = ApiKeyCredential;

/** Saved credentials, keyed by service (`anthropic`, `openai`, `openrouter`, ...). */
export interface CredentialStore {
  read(service: string): Promise<Credential | undefined>;
  write(service: string, credential: Credential): Promise<void>;
  remove(service: string): Promise<void>;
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
 * (mode 0600 in a 0700 directory). Writes replace the file atomically.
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
    // `mode` applies only to what is created here, so tighten existing ones too.
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await chmod(dirname(file), 0o700);
    const temporary = `${file}.${String(process.pid)}.tmp`;
    await writeFile(temporary, `${JSON.stringify(contents, null, 2)}\n`, { mode: 0o600 });
    await chmod(temporary, 0o600);
    await rename(temporary, file);
  }

  return {
    async read(service) {
      const { credentials } = await load();
      return Object.hasOwn(credentials, service) ? credentials[service] : undefined;
    },
    async write(service, credential) {
      const { credentials } = await load();
      await save({ version: 1, credentials: { ...credentials, [service]: credential } });
    },
    async remove(service) {
      const { credentials } = await load();
      if (!Object.hasOwn(credentials, service)) return;
      const remaining = Object.fromEntries(
        Object.entries(credentials).filter(([name]) => name !== service),
      );
      if (Object.keys(remaining).length === 0) {
        await rm(file, { force: true });
      } else {
        await save({ version: 1, credentials: remaining });
      }
    },
  };
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function isCredentialsFile(value: unknown): value is CredentialsFile {
  if (typeof value !== "object" || value === null) return false;
  const { version, credentials } = value as Record<string, unknown>;
  if (version !== 1 || typeof credentials !== "object" || credentials === null) return false;
  return Object.values(credentials).every(
    (credential: unknown) =>
      typeof credential === "object" &&
      credential !== null &&
      (credential as Record<string, unknown>)["type"] === "api_key" &&
      typeof (credential as Record<string, unknown>)["apiKey"] === "string",
  );
}
