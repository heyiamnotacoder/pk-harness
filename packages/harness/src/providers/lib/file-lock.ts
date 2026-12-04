// A lock file shared by every pk-harness process on the machine: whoever
// creates it holds the lock, and writes a token of its own into it so that it
// only ever removes its own lock. A holder that died leaves its lock behind,
// so a lock older than STALE_AFTER_MS is taken over. Work done under the lock
// must therefore finish well within that time (a token refresh times out after
// 30 seconds).
import { randomUUID } from "node:crypto";
import { open, readFile, rm, stat } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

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
  const owner = randomUUID();
  await acquire(path, owner);
  try {
    return await work();
  } finally {
    if ((await holderOf(path)) === owner) await rm(path, { force: true });
  }
}

async function acquire(path: string, owner: string): Promise<void> {
  const deadline = Date.now() + GIVE_UP_AFTER_MS;
  for (;;) {
    try {
      const handle = await open(path, "wx", 0o600);
      try {
        await handle.writeFile(owner);
      } finally {
        await handle.close();
      }
      return;
    } catch (error) {
      if (!isAlreadyThere(error)) throw error;
    }
    await removeIfStale(path);
    if (Date.now() > deadline) {
      throw new Error(`Gave up waiting for ${path}; delete it if no pk-harness is running.`);
    }
    await sleep(POLL_MS);
  }
}

/**
 * Removes a dead holder's lock. The holder is read before and after checking
 * the age, so a lock another waiter has just replaced is left alone.
 */
async function removeIfStale(path: string): Promise<void> {
  const holder = await holderOf(path);
  let age: number;
  try {
    age = Date.now() - (await stat(path)).mtimeMs;
  } catch {
    return; // Released meanwhile.
  }
  if (age > STALE_AFTER_MS && holder !== undefined && (await holderOf(path)) === holder) {
    await rm(path, { force: true });
  }
}

async function holderOf(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

function isAlreadyThere(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EEXIST";
}
