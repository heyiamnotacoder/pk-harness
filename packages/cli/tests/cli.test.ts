// Smoke tests: the real `pkh` program, wired to @pkh/core. Keep these few;
// behaviour is tested through core's Tool runner.
import { execFile } from "node:child_process";
import { access, mkdtemp } from "node:fs/promises";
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
  return pkhWith({}, cwd, ...args);
}

function pkhWith(env: NodeJS.ProcessEnv, cwd: string, ...args: string[]): Promise<Result> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ["--conditions=@pkh/source", main, ...args],
      { cwd, env: { ...process.env, ...env } },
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

test("pkh nca rejects malformed or repeated --lambda-z before running anything", async () => {
  const dir = tmpdir();
  const empty = await pkh(dir, "nca", "--lambda-z", "1=8,,24");
  expect(empty).toMatchObject({ code: 1 });
  expect(empty.stderr).toMatch(/--lambda-z takes a subject ID and times after its dose/);
  const twice = await pkh(dir, "nca", "--lambda-z", "1=8,12,24", "--lambda-z", "1=12,16,24");
  expect(twice.stderr).toMatch(/given twice for subject 1/);
});

test("pkh doctor reports the setup and changes nothing without confirmation", async () => {
  const library = join(await mkdtemp(join(tmpdir(), "pkh-cli-doctor-")), "R");
  const { code, stdout } = await pkhWith({ PKH_R_LIBRARY: library }, tmpdir(), "doctor");

  expect(stdout).toMatch(/^pk-harness setup on (macOS|Windows|Linux)\n/);
  if (inject("rAvailable")) {
    expect(stdout).toMatch(/\nR\s+found\s/);
    expect(stdout).toMatch(/\nPKNCA\s+(found|wrong version)\s/);
    expect(stdout).toMatch(/\nnlmixr2\s+(found|missing)\s+.*needed from milestone 3/);
  } else {
    expect(stdout).toMatch(/\nR\s+missing\s/);
  }
  expect(stdout).toMatch(
    code === 0
      ? /Everything pk-harness needs is installed/
      : /Some of what pk-harness needs is missing/,
  );
  if (stdout.includes("pkh doctor can do this for you")) {
    expect(stdout).toMatch(/Nothing was changed\. Run `pkh doctor --yes`/);
  }
  // Nothing was installed: pk-harness's own R library was not even created.
  await expect(access(library)).rejects.toThrow();
}, 60_000);

describe.runIf(inject("rAvailable"))("init, import and nca", () => {
  test("go from a public CSV to NCA results", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pkh-cli-"));
    expect(await pkh(dir, "init")).toMatchObject({ code: 0 });

    const units = ["TIME=h", "DV=mg/L", "AMT=mg", "WT=kg"].flatMap((unit) => ["--unit", unit]);
    const imported = await pkh(dir, "import", theophylline, "--origin", "public", ...units);
    expect(imported.stderr).toBe("");
    expect(imported.stdout).toMatch(/^Run 0001 import-dataset: Imported 12 subjects/);

    const nca = await pkh(dir, "nca", "--auc-method", "linear", "--lambda-z", "1=9.05,12.12,24.37");
    expect(nca.stderr).toBe("");
    expect(nca.stdout).toMatch(
      /^Run 0002 nca: Single-dose NCA \(extravascular, linear\) for 12 subjects/,
    );
    expect(nca.stdout).toMatch(
      /ID\s+Cmax \(mg\/L\)\s+Tmax \(h\)\s+AUClast \(h\*mg\/L\).*CL\/F \(L\/h\)/,
    );
    expect(nca.stdout).toMatch(/\n1\s+10\.5\s+1\.12\s+148\.92\s/);
    expect(nca.stdout).toMatch(/\n1\s+3 \(user\)\s+9\.05–24\.37/);
    expect(nca.stdout).toMatch(/\nCL\/F \(L\/h\)\s+12\s/);
  });
});
