import { delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test } from "vitest";
import {
  createRSession,
  REngineError,
  RMethodError,
  RNotFoundError,
  RTimeoutError,
  type RSession,
  type RSessionOptions,
  pkhRLibrary,
  withPkhRLibrary,
} from "../index.ts";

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
    await expect(session.call("crash", {})).rejects.toThrow(
      /stopped unexpectedly.*Segmentation fault/s,
    );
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
