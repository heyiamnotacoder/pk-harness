// Smoke tests: the real `pkh` program, wired to @pkh/core. Keep these few;
// behaviour is tested through core's Tool runner.
import { execFile } from "node:child_process";
import { access, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openProject, pkhVersion } from "@pkh/core";
import { fileCredentialStore } from "@pkh/harness";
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

function pkhWith(
  env: NodeJS.ProcessEnv,
  cwd: string,
  ...args: string[]
): Promise<Result> & { stdin: (text: string) => void } {
  let child: ReturnType<typeof execFile> | undefined;
  const result = new Promise<Result>((resolve) => {
    child = execFile(
      process.execPath,
      ["--conditions=@pkh/source", main, ...args],
      { cwd, env: { ...process.env, ...env } },
      (error, stdout, stderr) => {
        resolve({ code: typeof error?.code === "number" ? error.code : 0, stdout, stderr });
      },
    );
  });
  return Object.assign(result, { stdin: (text: string) => child?.stdin?.end(text) });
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

test("pkh login saves an API key outside any Project, and pkh logout forgets it", async () => {
  const config = await mkdtemp(join(tmpdir(), "pkh-cli-login-"));
  const env = { XDG_CONFIG_HOME: config, APPDATA: config };
  const file = join(config, "pk-harness", "credentials.json");

  const login = pkhWith(env, tmpdir(), "login", "groq");
  login.stdin("gsk-test-key\n");
  expect(await login).toMatchObject({
    code: 0,
    stdout: expect.stringMatching(/Saved the API key for Groq/) as string,
  });
  expect(await fileCredentialStore(file).read("groq")).toEqual({
    type: "api_key",
    apiKey: "gsk-test-key",
  });

  const logout = pkhWith(env, tmpdir(), "logout", "groq");
  logout.stdin("");
  expect(await logout).toMatchObject({ code: 0, stdout: "Removed the saved API key for Groq.\n" });
  await expect(access(file)).rejects.toThrow();

  const unknown = pkhWith(env, tmpdir(), "login", "skynet");
  unknown.stdin("");
  expect(await unknown).toMatchObject({
    code: 1,
    stderr: expect.stringMatching(/Unknown service "skynet"/) as string,
  });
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
    expect(stdout).toMatch(/\nnlmixr2est\s+(found|missing|wrong version)\s+.*for Model fitting/);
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
    const imported = await pkh(
      dir,
      "import",
      theophylline,
      "--origin",
      "public",
      ...units,
      "--yes",
    );
    expect(imported.stderr).toBe("");
    expect(imported.stdout).toMatch(/\nRun 0001 import-dataset: Imported 12 subjects/);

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

    const steady = await pkh(dir, "nca", "--tau", "24");
    expect(steady.stderr).toBe("");
    expect(steady.stdout).toMatch(
      /^Run 0003 nca: Steady-state NCA \(tau 24 h, extravascular, linear-up-log-down\)/,
    );
    expect(steady.stdout).toMatch(/AUCτ \(h\*mg\/L\).*Accumulation index\s+CLss\/F \(L\/h\)/);

    const runs = await pkh(dir, "runs");
    expect(runs.stdout).toMatch(
      /^Run\s+Tool\s+Status\s+Finished\s+Summary\n0001\s+import-dataset\s+succeeded\s/,
    );
    expect(runs.stdout).toMatch(/\n0003\s+nca\s+succeeded\s+\S+\s+Steady-state NCA/);

    const shown = await pkh(dir, "show", "2");
    expect(shown.stdout).toMatch(/^Run 0002 nca \S+, succeeded: Single-dose NCA/);
    expect(shown.stdout).toMatch(/\nStandalone R script: runs\/0002\/reproduce\.R /);
    expect(shown.stdout).toMatch(/"aucMethod": "linear"/);
    expect(shown.stdout).toMatch(/\n1\s+10\.5\s+1\.12\s+148\.92\s/);

    expect(await pkh(dir, "rerun", "2")).toMatchObject({
      code: 0,
      stdout: "Run 0002 nca reproduced exactly: the same status, output and files.\n",
    });
    const refused = await pkh(dir, "rerun", "1");
    expect(refused).toMatchObject({ code: 1 });
    expect(refused.stderr).toMatch(/^import-dataset Runs cannot be rerun/);
  });

  test("NCA on BLQ records takes a named rule and shows it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pkh-cli-blq-"));
    expect(await pkh(dir, "init")).toMatchObject({ code: 0 });
    const file = join(dir, "..", `${dir.split("/").pop() ?? ""}-blq.csv`);
    await writeFile(
      file,
      "ID,TIME,DV,AMT\n1,0,.,100\n1,1,4,0\n1,2,8,0\n1,4,4,0\n1,6,2,0\n1,8,1,0\n1,12,<0.5,0\n",
    );
    const units = ["TIME=h", "DV=mg/L", "AMT=mg"].flatMap((unit) => ["--unit", unit]);
    expect(
      await pkh(dir, "import", file, "--origin", "simulated", ...units, "--yes"),
    ).toMatchObject({ code: 0 });

    const refused = await pkh(dir, "nca");
    expect(refused.stderr).toMatch(/Choose how NCA handles them with blqRule/);
    const nca = await pkh(dir, "nca", "--blq-rule", "all-zero");
    expect(nca.stderr).toBe("");
    expect(nca.stdout).toMatch(
      /^Run 0003 nca: Single-dose NCA \(extravascular, linear-up-log-down, BLQ all-zero\)/,
    );
    expect(nca.stdout).toMatch(/BLQ rule: all-zero \(every BLQ as 0\)\./);
  });
});

test("pkh fit refuses a missing or unreadable Specification before running anything", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pkh-cli-fit-"));
  const none = await pkh(dir, "fit");
  expect(none).toMatchObject({ code: 1 });
  expect(none.stderr).toMatch(/^pkh fit takes the Model Specification's JSON file/);
  const file = join(dir, "spec.json");
  await writeFile(file, "{ not json");
  const broken = await pkh(dir, "fit", "spec.json", "--time-limit", "soon");
  expect(broken.stderr).toMatch(/^--time-limit takes a number of minutes; got "soon"\./);
  expect((await pkh(dir, "fit", "spec.json")).stderr).toMatch(/^spec\.json is not valid JSON/);
});

describe.runIf(inject("fitAvailable"))("pkh fit", () => {
  test("creates the same Run as the fit-model Tool through the runner", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pkh-cli-fit-"));
    expect(await pkh(dir, "init")).toMatchObject({ code: 0 });
    const units = ["TIME=h", "DV=mg/L", "AMT=mg", "WT=kg"].flatMap((unit) => ["--unit", unit]);
    const imported = await pkh(
      dir,
      "import",
      theophylline,
      "--origin",
      "public",
      "--route",
      "extravascular",
      ...units,
      "--yes",
    );
    expect(imported.stderr).toBe("");
    await writeFile(
      join(dir, "spec.json"),
      JSON.stringify({
        format: 1,
        structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
        parameters: { CL: { variability: {} }, VC: { variability: {} }, KA: {} },
        residualError: { type: "combined" },
      }),
    );
    const fit = await pkh(dir, "fit", "spec.json", "--estimation", "focei", "--time-limit", "10");
    expect(fit.stderr).toBe("");
    expect(fit.stdout).toMatch(/^Run 0002 fit-model: FOCEi fit of a one-compartment Model/);
    expect(fit.stdout).toMatch(/\nCL\s+\d[\d.]*\s+L\/h\s/);
    expect(fit.stdout).toMatch(/\nFiles: runs\/0002\/model\.R, /);
    expect(await pkh(dir, "rerun", "2")).toMatchObject({
      code: 0,
      stdout: "Run 0002 fit-model reproduced exactly: the same status, output and files.\n",
    });

    // pkh covariates runs covariate-search with the Tool's input and prints each step.
    const search = await pkh(
      dir,
      "covariates",
      "0002",
      "--effect",
      "CL~WT:power",
      "--time-limit",
      "10",
    );
    expect(search.stderr).toBe("");
    expect(search.stdout).toMatch(/^Run 0003 covariate-search: Covariate search from 0002: /);
    expect(search.stdout).toMatch(/\nForward step 1 from 0002:\n/);
    expect(search.stdout).toMatch(/\nCL~WT\s+0003\/f1-cl-wt\s/);
    expect(search.stdout).toMatch(/\nSelected: 0003\/f1-cl-wt|\nSelected: 0002,/);
    const recorded = await (await openProject(dir)).readRun("0003");
    expect(recorded.input).toEqual({
      basedOn: "0002",
      effects: [{ parameter: "CL", column: "WT", form: "power" }],
      forward: 0.05,
      backward: 0.01,
      timeLimitMinutes: 10,
    });
  }, 180_000);
});

test("pkh covariates refuses effects it cannot read before running anything", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pkh-cli-covariates-"));
  expect((await pkh(dir, "covariates", "0002")).stderr).toMatch(
    /^pkh covariates takes the base Model and the effects to test/,
  );
  expect((await pkh(dir, "covariates", "0002", "--effect", "CL-WT")).stderr).toMatch(
    /^--effect takes PARAMETER~COLUMN:FORM\[@REFERENCE\], such as --effect CL~WT:power/,
  );
  expect(
    (await pkh(dir, "covariates", "0002", "--effect", "CL~SEX:categorical@zero")).stderr,
  ).toMatch(/^--effect takes a reference value or median after @; got "zero"/);
});

test("pkh import previews de-identification and writes nothing until every decision is made and confirmed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pkh-cli-deid-"));
  expect(await pkh(dir, "init")).toMatchObject({ code: 0 });
  const file = join(dir, "..", `${dir.split("/").pop() ?? ""}-export.csv`);
  await writeFile(
    file,
    "MRN,Name,Time,Conc,Dose,Phone\nH0012345,Ravi Kumar,2024-03-14 08:00,,100,+91 98765 43210\nH0012345,Ravi Kumar,2024-03-14 10:00,4.2,0,+91 98765 43210\n",
  );
  const args = [
    "import",
    file,
    "--origin",
    "patient-derived",
    "--map",
    "ID=MRN",
    "--map",
    "TIME=Time",
  ];
  const units = ["TIME=h", "DV=mg/L", "AMT=mg"].flatMap((unit) => ["--unit", unit]);
  const maps = ["--map", "DV=Conc", "--map", "AMT=Dose"];

  const undecided = await pkh(dir, ...args, ...maps, ...units, "--yes");
  expect(undecided.code).toBe(1);
  expect(undecided.stdout).toMatch(/Name\s+dropped\s+holds names/);
  expect(undecided.stdout).toMatch(
    /Phone\s+its name suggests an Identifier, and it holds phone numbers/,
  );
  expect(undecided.stderr).toMatch(
    /Nothing was written. Decide on each suspected Identifier with --drop COLUMN or --keep COLUMN/,
  );

  const unconfirmed = await pkh(dir, ...args, ...maps, ...units, "--drop", "Phone");
  expect(unconfirmed.code).toBe(1);
  expect(unconfirmed.stdout).toMatch(/Phone\s+dropped\s+your decision/);
  expect(unconfirmed.stderr).toMatch(/Nothing was written. Re-run with --yes/);
  expect(await readdir(dir)).not.toContain("dataset");

  const confirmed = await pkh(dir, ...args, ...maps, ...units, "--drop", "Phone", "--yes");
  expect(confirmed.stderr).toBe("");
  expect(confirmed.stdout).toMatch(
    /\nRun 0001 import-dataset: Imported 1 subjects, 1 doses and 1 observations \(patient-derived\)/,
  );
  expect(confirmed.stdout).not.toMatch(/Ravi|H00|98765|2024/);
});
