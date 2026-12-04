// Files in the user's pk-harness configuration directory, outside every Project.
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/**
 * `$XDG_CONFIG_HOME/pk-harness` (`~/.config/...` when unset) on macOS and
 * Linux, `%APPDATA%\pk-harness` on Windows.
 */
export function configDirectory(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
  home: string = homedir(),
): string {
  const base =
    platform === "win32"
      ? (env["APPDATA"] ?? join(home, "AppData", "Roaming"))
      : (env["XDG_CONFIG_HOME"] ?? join(home, ".config"));
  return join(base, "pk-harness");
}

/** A JSON file's parsed contents, or `undefined` when the file does not exist. */
export async function readJsonFile(file: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
  return JSON.parse(text) as unknown;
}

/**
 * Replace a JSON file atomically, readable and writable only by its owner
 * (mode 0600 in a 0700 directory).
 */
export async function writePrivateJsonFile(file: string, contents: unknown): Promise<void> {
  await makePrivateDirectory(dirname(file));
  const temporary = `${file}.${String(process.pid)}.tmp`;
  await writeFile(temporary, `${JSON.stringify(contents, null, 2)}\n`, { mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, file);
}

/** Creates a folder only its owner can read, or tightens an existing one. */
export async function makePrivateDirectory(directory: string): Promise<void> {
  // `mode` applies only to what is created here, so tighten existing ones too.
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
}
