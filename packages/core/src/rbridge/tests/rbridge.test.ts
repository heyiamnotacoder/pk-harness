import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createRSession,
  REngineError,
  RMethodError,
  RNotFoundError,
  RTimeoutError,
  type RSession,
  type RSessionOptions,
  pkhModelCache,
  pkhRLibrary,
  withPkhRLibrary,
} from "../index.ts";

/** True while the process runs: it exists and, where ps can tell, is not a zombie waiting to be reaped. */
function running(pid: number): boolean {
  try {
    if (process.platform === "win32") return process.kill(pid, 0);
    const state = execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" });
    return !state.trim().startsWith("Z");
  } catch {
    return false; // No such process: ps exits non-zero, kill throws.
  }
}

const fakeEngine = fileURLToPath(new URL("fake-engine.ts", import.meta.url));
const sessions: RSession[] = [];

function fake(options: Partial<RSessionOptions> = {}): RSession {
  const session = createRSession({ command: process.execPath, args: [fakeEngine], ...options });
  sessions.push(session);
  return session;
}

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.close()));
});

describe("an R session", () => {
  test("reports the engine's versions and answers calls in JSON", async () => {
    const session = fake();
    expect(await session.versions()).toEqual({
      version: "4.9.9",
      packages: { pkharness: "0.0.1" },
    });
    expect(await session.call("echo", { x: [1, 2.5, null] })).toEqual({ x: [1, 2.5, null] });
  });

  test("ignores stray output on stdout", async () => {
    expect(await fake().call("noisy", {})).toBe("ok");
  });

  test("turns an engine error into RMethodError and keeps the process", async () => {
    const session = fake();
    const pid = await session.call("pid", {});
    await expect(session.call("fail", {})).rejects.toThrow(RMethodError);
    await expect(session.call("fail", {})).rejects.toThrow(/PKNCA said no/);
    expect(await session.call("pid", {})).toBe(pid);
  });

  test("times out a call that hangs, then restarts the process for the next call", async () => {
    const session = fake({ callTimeoutMs: 300 });
    const pid = await session.call("pid", {});
    await expect(session.call("hang", {})).rejects.toThrow(RTimeoutError);
    const restarted = await session.call("pid", {});
    expect(restarted).not.toBe(pid);
  });

  test("reports a crash with R's last words, then restarts", async () => {
    const session = fake();
    const crashed = session.call("crash", {});
    await expect(crashed).rejects.toThrow(/stopped unexpectedly.*Segmentation fault/s);
    // Only a warm session starts a new R at once.
    await expect(crashed).rejects.not.toThrow(/new R/);
    expect(await session.call("echo", 1)).toBe(1);
  });

  test("cancels a call through an AbortSignal", async () => {
    const session = fake();
    const controller = new AbortController();
    const pending = session.call("hang", {}, { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toThrow(/cancelled/);
    expect(await session.call("echo", 2)).toBe(2);
  });

  test.skipIf(process.platform === "win32")(
    "stops the processes R started when a call is cancelled",
    async () => {
      const workers = join(await mkdtemp(join(tmpdir(), "pkh-workers-")), "pids");
      const session = fake({ env: { ...process.env, FAKE_ENGINE_WORKERS: workers } });
      const controller = new AbortController();
      const pending = session.call("worker", {}, { signal: controller.signal });
      await vi.waitFor(() => {
        expect(existsSync(workers)).toBe(true);
      });
      const pid = Number(readFileSync(workers, "utf8").trim());
      expect(running(pid)).toBe(true);
      controller.abort();
      await expect(pending).rejects.toThrow(/cancelled/);
      await vi.waitFor(() => {
        expect(running(pid)).toBe(false);
      });
    },
  );

  test("explains when the engine cannot start", async () => {
    const session = fake({ env: { ...process.env, FAKE_ENGINE_START: "fail" } });
    await expect(session.call("echo", 1)).rejects.toThrow(REngineError);
    await expect(session.call("echo", 1)).rejects.toThrow(
      /no package called 'pkharness'.*pkh doctor/s,
    );
  });

  test("explains when R is not installed", async () => {
    const session = fake({ command: "pkh-no-such-rscript" });
    await expect(session.call("echo", 1)).rejects.toThrow(RNotFoundError);
    await expect(session.call("echo", 1)).rejects.toThrow(/R was not found.*pkh doctor/s);
  });
});

describe("a warm R session", () => {
  /** A warm session on the fake engine, and the process ids of the engines it started. */
  async function warm(options: Partial<RSessionOptions> = {}, env: NodeJS.ProcessEnv = {}) {
    const starts = join(await mkdtemp(join(tmpdir(), "pkh-warm-")), "starts");
    const session = fake({
      warm: true,
      env: { ...process.env, ...env, FAKE_ENGINE_STARTS: starts },
      ...options,
    });
    const started = () =>
      existsSync(starts) ? readFileSync(starts, "utf8").trim().split("\n").map(Number) : [];
    return { session, started };
  }

  test("starts R in the background, before the first call, and keeps using it", async () => {
    const { session, started } = await warm();
    await vi.waitFor(() => {
      expect(started()).toHaveLength(1);
    });
    expect(await session.call("pid", {})).toBe(started()[0]);
    expect(await session.call("pid", {})).toBe(started()[0]);
    expect(started()).toHaveLength(1);
  });

  test.each([
    ["crashes", "crash", {}],
    ["hangs", "hang", { callTimeoutMs: 300 }],
  ])(
    "when R %s, fails the call saying so, and starts the next R at once",
    async (_, method, options) => {
      const { session, started } = await warm(options);
      const first = await session.call("pid", {});
      await expect(session.call(method, {})).rejects.toThrow(
        /a new R is starting for the next call/,
      );
      await vi.waitFor(() => {
        expect(started()).toHaveLength(2);
      });
      const next = await session.call("pid", {});
      expect(next).not.toBe(first);
      expect(next).toBe(started()[1]);
    },
  );

  test("starts no new R once closed", async () => {
    const { session, started } = await warm({ callTimeoutMs: 300 });
    await session.call("pid", {});
    const hung = session.call("hang", {});
    const closed = session.close();
    await expect(hung).rejects.toThrow(RTimeoutError);
    await expect(hung).rejects.not.toThrow(/new R/);
    await closed;
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(started()).toHaveLength(1);
  });

  test("stops an R that is still starting when closed, rather than waiting for it", async () => {
    const { session, started } = await warm({}, { FAKE_ENGINE_START: "slow" });
    await vi.waitFor(() => {
      expect(started()).toHaveLength(1);
    });
    const before = Date.now();
    await session.close();
    expect(Date.now() - before).toBeLessThan(2000);
    await vi.waitFor(() => {
      expect(running(started()[0] ?? 0)).toBe(false);
    });
  });

  test("does not start again by itself when R cannot start", async () => {
    const { session, started } = await warm({}, { FAKE_ENGINE_START: "fail" });
    await expect(session.call("echo", 1)).rejects.toThrow(REngineError);
    await new Promise((resolve) => setTimeout(resolve, 300));
    // The background start, then the call's own attempt; nothing after.
    expect(started()).toHaveLength(2);
  });
});

describe("pk-harness's R library", () => {
  test("comes first among R's user libraries, once, per R version", () => {
    const env = withPkhRLibrary({ PKH_R_LIBRARY: "/pkh/R", R_LIBS_USER: "/mine" });
    expect(env).toMatchObject({
      PKH_R_LIBRARY: "/pkh/R",
      R_LIBS_USER: ["/pkh/R/%v", "/mine"].join(delimiter),
    });
    expect(withPkhRLibrary(env).R_LIBS_USER).toBe(env.R_LIBS_USER);
  });

  test.runIf(process.platform === "linux")("defaults to the XDG data folder on Linux", () => {
    expect(pkhRLibrary({ XDG_DATA_HOME: "/data" })).toBe("/data/pk-harness/R");
  });
});

describe("the compiled-Model cache", () => {
  test("is named to R, unless the environment already names one", () => {
    expect(withPkhRLibrary({ PKH_MODEL_CACHE: "/mine" }).PKH_MODEL_CACHE).toBe("/mine");
    expect(withPkhRLibrary({}).PKH_MODEL_CACHE).toBe(pkhModelCache({}));
  });

  test.runIf(process.platform === "linux")("defaults to the XDG cache folder on Linux", () => {
    expect(pkhModelCache({ XDG_CACHE_HOME: "/cache" })).toBe("/cache/pk-harness/models");
  });
});
