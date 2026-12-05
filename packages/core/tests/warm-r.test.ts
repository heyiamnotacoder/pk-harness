// Warm R (D25, M2-9) with real R: the engine loads its packages before it
// says it is ready, and a warm runner's Tools run on that engine. Starting in
// the background and restarting after a crash, a hang or a cancellation are
// tested on a fake engine in rbridge's own tests, and creating the session
// with the runner in the runner's tests.
import { execFile } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, inject, test } from "vitest";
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

describe.runIf(inject("rAvailable"))("warm R", () => {
  test("a warm engine loads PKNCA before it says it is ready; a one-shot engine waits", async () => {
    const input = "input = textConnection(character())";
    expect(await pkncaLoadedBy(`pkharness::serve(${input}, warm = TRUE)`)).toBe("TRUE");
    expect(await pkncaLoadedBy(`pkharness::serve(${input})`)).toBe("FALSE");
  });

  test("a warm runner runs Tools on its warm engine", async () => {
    const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-warm-")));
    const runner = createRunner({ r: { warm: true } });
    try {
      const imported = await runner.run(project, "import-dataset", {
        file: theophylline,
        origin: "public",
        units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
      });
      expect(imported.status).toBe("succeeded");
      const nca = await runner.run(project, "nca", {});
      expect(nca.status).toBe("succeeded");
      expect(nca.versions.r?.packages).toHaveProperty("PKNCA");
    } finally {
      await runner.close();
    }
  });
});
