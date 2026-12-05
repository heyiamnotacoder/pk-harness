// Warm R (D25, M2-9) with real R: the engine loads its packages before it
// says it is ready, and a warm runner's Tools run on the R it started in the
// background. Restarts after a crash, a hang or a cancellation are tested on
// a fake engine in rbridge's own tests.
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, inject, test, vi } from "vitest";
import { createRunner, initProject } from "@pkh/core";

const theophylline = fileURLToPath(
  new URL("../../../benchmarks/datasets/theophylline.csv", import.meta.url),
);

/** Whether PKNCA is loaded once `serve` has answered "ready" and stopped, with no request. */
async function pkncaLoadedBy(serve: string): Promise<string> {
  const { stdout } = await promisify(execFile)("Rscript", [
    "--no-echo",
    "-e",
    `${serve}; cat(isNamespaceLoaded("PKNCA"))`,
  ]);
  return stdout.trim().split("\n").at(-1) ?? "";
}

/** rbridge's stand-in for the R engine, which needs no R. */
const fakeEngine = fileURLToPath(new URL("../src/rbridge/tests/fake-engine.ts", import.meta.url));

/** Whether a process is running. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("a warm runner starts R when it is created, before any Tool runs, and stops it when closed", async () => {
  const starts = join(await mkdtemp(join(tmpdir(), "pkh-warm-")), "starts");
  const runner = createRunner({
    r: {
      warm: true,
      command: process.execPath,
      args: [fakeEngine],
      env: { ...process.env, FAKE_ENGINE_STARTS: starts },
    },
  });
  try {
    await vi.waitFor(() => {
      expect(existsSync(starts)).toBe(true);
    });
  } finally {
    await runner.close();
  }
  const pid = Number(readFileSync(starts, "utf8").trim());
  await vi.waitFor(() => {
    expect(running(pid)).toBe(false);
  });
});

describe.runIf(inject("rAvailable"))("warm R", () => {
  test("a warm engine loads PKNCA before it says it is ready; a one-shot engine waits", async () => {
    const input = "input = textConnection(character())";
    expect(await pkncaLoadedBy(`pkharness::serve(${input}, warm = TRUE)`)).toBe("TRUE");
    expect(await pkncaLoadedBy(`pkharness::serve(${input})`)).toBe("FALSE");
  });

  test("a warm runner runs Tools on the R it starts in the background", async () => {
    const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-warm-")));
    const runner = createRunner({ r: { warm: true } });
    try {
      const imported = await runner.run(project, "import-dataset", {
        file: theophylline,
        origin: "public",
        units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
      });
      expect(imported.status).toBe("succeeded");
      const first = await runner.run(project, "nca", {});
      const second = await runner.run(project, "nca", {});
      expect([first.status, second.status]).toEqual(["succeeded", "succeeded"]);
      expect(second.output).toEqual(first.output);
      expect(first.versions.r?.packages).toHaveProperty("PKNCA");
    } finally {
      await runner.close();
    }
  });
});
