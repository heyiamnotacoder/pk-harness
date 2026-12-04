// Smoke tests: the real `pkh` program, wired to @pkh/core. Keep these few;
// behaviour is tested through core's Tool runner.
import { execFile } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pkhVersion } from "@pkh/core";
import { describe, expect, inject, test } from "vitest";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const theophylline = fileURLToPath(
  new URL("../../../benchmarks/datasets/theophylline.csv", import.meta.url),
);

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

function pkh(cwd: string, ...args: string[]): Promise<Result> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ["--conditions=@pkh/source", main, ...args],
      { cwd },
      (error, stdout, stderr) => {
        resolve({ code: typeof error?.code === "number" ? error.code : 0, stdout, stderr });
      },
    );
  });
}

test("pkh --version prints the core version", async () => {
  const { stdout } = await pkh(tmpdir(), "--version");
  expect(stdout.trim()).toBe(pkhVersion);
});

test("a Tool run outside a Project fails with a clear message", async () => {
  const result = await pkh(await mkdtemp(join(tmpdir(), "pkh-cli-outside-")), "nca");
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(/is not inside a pk-harness Project. Run `pkh init`/);
});

test("pkh doctor reports the setup and changes nothing without confirmation", async () => {
  const { code, stdout } = await pkh(tmpdir(), "doctor");
  const rAvailable = inject("rAvailable");

  expect(stdout).toMatch(/^pk-harness setup on (macOS|Windows|Linux)\n/);
  expect(stdout).toMatch(rAvailable ? /\nR\s+found\s/ : /\nR\s+missing\s/);
  if (rAvailable) {
    expect(stdout).toMatch(/\nPKNCA\s+(found|wrong version)\s/);
    expect(stdout).toMatch(/\nnlmixr2\s+(found|missing)\s+.*needed from milestone 3/);
  }
  if (code === 0) expect(stdout).toMatch(/Everything pk-harness needs is installed/);
  else expect(stdout).toMatch(/Nothing was changed|Some of what pk-harness needs is missing/);
}, 60_000);

describe.runIf(inject("rAvailable"))("init, import and nca", () => {
  test("go from a public CSV to NCA results", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pkh-cli-"));
    expect(await pkh(dir, "init")).toMatchObject({ code: 0 });

    const units = ["TIME=h", "DV=mg/L", "AMT=mg", "WT=kg"].flatMap((unit) => ["--unit", unit]);
    const imported = await pkh(dir, "import", theophylline, "--origin", "public", ...units);
    expect(imported.stderr).toBe("");
    expect(imported.stdout).toMatch(/^Run 0001 import-dataset: Imported 12 subjects/);

    const nca = await pkh(dir, "nca");
    expect(nca.stderr).toBe("");
    expect(nca.stdout).toMatch(/^Run 0002 nca: Cmax, Tmax and AUClast for 12 subjects/);
    expect(nca.stdout).toMatch(/ID\s+Cmax \(mg\/L\)\s+Tmax \(h\)\s+AUClast \(h\*mg\/L\)/);
    expect(nca.stdout).toMatch(/\n1\s+10\.5\s+1\.12\s+148\.92\n/);
  });
});
