// A smoke test of the published package as a user gets it (V1-1, issue
// #111): build and pack it, check the tarball carries no pkharness sources
// (ADR-0006), install it with npm into a temporary prefix, then run the
// installed `pkh` with nothing from the repository: its version, `pkh doctor`
// reading the engine manifest and installing pkharness from the commit the
// package was built from (downloaded from GitHub, so that commit must be
// pushed), the library, and an NCA on a public Dataset. pkharness goes into
// a fresh pk-harness R library; R's other packages (PKNCA, jsonlite) are the
// machine's.
//
//   node --conditions=@pkh/source scripts/release/smoke.ts
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyFix, checkSetup, pkhVersion } from "@pkh/core";
import { REPOSITORY_ROOT, STAGE } from "./paths.ts";

const failures: string[] = [];
function expect(ok: boolean, what: string): void {
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${what}\n`);
  if (!ok) failures.push(what);
}

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
execFileSync(
  process.execPath,
  ["--conditions=@pkh/source", join(REPOSITORY_ROOT, "scripts", "release", "build.ts")],
  {
    stdio: "inherit",
  },
);

const scratch = await mkdtemp(join(tmpdir(), "pkh-release-"));
const [packed] = JSON.parse(
  execFileSync(npm, ["pack", "--json", "--pack-destination", scratch], {
    cwd: STAGE,
    encoding: "utf8",
  }),
) as { filename: string; files: { path: string }[] }[];
if (packed === undefined) throw new Error("npm pack reported no package.");
const files = packed.files.map((f) => f.path);
expect(
  !files.some((f) => f.startsWith("r/") || /\.R$/.test(f)),
  "the tarball holds no pkharness sources (ADR-0006)",
);
for (const wanted of [
  "dist/pkh.js",
  "engine/engine.json",
  "engine/renv.lock",
  "library/vancomycin/drug.json",
  "playbooks/nca.md",
  "README.md",
  "LICENSE",
]) {
  expect(files.includes(wanted), `the tarball holds ${wanted}`);
}

const prefix = join(scratch, "prefix");
execFileSync(
  npm,
  [
    "install",
    "--global",
    "--prefix",
    prefix,
    "--no-audit",
    "--no-fund",
    join(scratch, packed.filename),
  ],
  {
    stdio: "inherit",
  },
);
const pkhBin = process.platform === "win32" ? join(prefix, "pkh.cmd") : join(prefix, "bin", "pkh");
const installed =
  process.platform === "win32"
    ? join(prefix, "node_modules", "pk-harness")
    : join(prefix, "lib", "node_modules", "pk-harness");
// A pk-harness R library of its own, and no test library, so pkharness is
// missing until doctor's own fix installs it.
const env: NodeJS.ProcessEnv = {
  ...process.env,
  PKH_R_LIBRARY: join(scratch, "R"),
  NODE_OPTIONS: "",
};
delete env.R_LIBS;

function pkh(cwd: string, ...args: string[]) {
  const run = spawnSync(pkhBin, args, {
    cwd,
    env,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

const project = join(scratch, "project");
const version = pkh(scratch, "--version");
expect(
  version.code === 0 && version.stdout.trim() === pkhVersion,
  `pkh --version prints ${pkhVersion}`,
);

const before = pkh(scratch, "doctor");
expect(
  before.stdout.includes(installed) && /engine[/\\]renv\.lock/.test(before.stdout),
  "pkh doctor reads the pins from the installed package's engine/",
);
expect(
  /pkharness\s+missing/.test(before.stdout) && before.stdout.includes("codeload.github.com"),
  "pkh doctor offers to download pkharness from GitHub",
);

// Apply only that fix, as `pkh doctor --yes` would: the others (Model fitting
// pins) can take far longer and are not what this tests.
Object.assign(process.env, env);
delete process.env.R_LIBS;
const plan = await checkSetup({ engine: join(installed, "engine") });
const install = plan.fixes.find((fix) => fix.title.includes("pkharness"));
expect(
  install !== undefined && (await applyFix(install)),
  `pkh doctor installs pkharness from the build commit (${install?.title ?? "no fix offered"})`,
);
const doctor = pkh(scratch, "doctor");
expect(/pkharness\s+found/.test(doctor.stdout), "pkh doctor then finds pkharness");

expect(pkh(scratch, "init", project).code === 0, "pkh init");
const library = pkh(project, "library", "vancomycin");
expect(
  library.code === 0 && library.stdout.includes("buelga-2005"),
  "pkh library reads the installed library",
);

const theophylline = join(REPOSITORY_ROOT, "benchmarks", "datasets", "theophylline.csv");
const units = ["TIME=h", "DV=mg/L", "AMT=mg", "WT=kg"].flatMap((unit) => ["--unit", unit]);
const imported = pkh(project, "import", theophylline, "--origin", "public", ...units, "--yes");
expect(imported.code === 0 && imported.stdout.includes("Imported 12 subjects"), "pkh import");
const nca = pkh(project, "nca");
expect(
  nca.code === 0 && /Run \d{4} nca: Single-dose NCA/.test(nca.stdout),
  "pkh nca runs in R through the installed package",
);

if (failures.length > 0) {
  process.stderr.write(
    `\n${String(failures.length)} smoke check(s) failed.\n${[before, doctor, imported, nca].map((r) => r.stderr).join("\n")}\n`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write(`\nThe packed pk-harness ${pkhVersion} works when installed.\n`);
}
