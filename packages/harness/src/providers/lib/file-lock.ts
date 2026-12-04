// A lock file shared by every pk-harness process on the machine: whoever
// creates it holds the lock. A holder that died leaves it behind, so a lock
// older than STALE_AFTER_MS is taken over.
import { open, rm, stat } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

/** Longer than anything done under the lock may take (a token refresh times out sooner). */
const STALE_AFTER_MS = 60_000;
const GIVE_UP_AFTER_MS = 90_000;
const POLL_MS = 25;

/** Holders inside this process, so they queue rather than poll. */
const local = new Map<string, Promise<unknown>>();

/** Runs `work` while holding the lock at `path`. */
export async function withFileLock<T>(path: string, work: () => Promise<T>): Promise<T> {
  const before = local.get(path) ?? Promise.resolve();
  const turn = before.then(
    () => holdingLock(path, work),
    () => holdingLock(path, work),
  );
  local.set(path, turn);
  try {
    return await turn;
  } finally {
    if (local.get(path) === turn) local.delete(path);
  }
}

async function holdingLock<T>(path: string, work: () => Promise<T>): Promise<T> {
  await acquire(path);
  try {
    return await work();
  } finally {
    await rm(path, { force: true });
  }
}

async function acquire(path: string): Promise<void> {
  const deadline = Date.now() + GIVE_UP_AFTER_MS;
  for (;;) {
    try {
      const handle = await open(path, "wx", 0o600);
      await handle.writeFile(String(process.pid));
      await handle.close();
      return;
    } catch (error) {
      if (!isAlreadyThere(error)) throw error;
    }
    const age = await ageOf(path);
    if (age !== undefined && age > STALE_AFTER_MS) {
      await rm(path, { force: true });
      continue;
    }
    if (Date.now() > deadline) {
      throw new Error(`Gave up waiting for ${path}; delete it if no pk-harness is running.`);
    }
    await sleep(POLL_MS);
  }
}

async function ageOf(path: string): Promise<number | undefined> {
  try {
    return Date.now() - (await stat(path)).mtimeMs;
  } catch {
    return undefined; // Released between our attempt and now.
  }
}

function isAlreadyThere(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EEXIST";
}
