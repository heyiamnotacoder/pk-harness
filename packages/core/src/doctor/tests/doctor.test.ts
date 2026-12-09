import { copyFile, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, inject, test } from "vitest";
import {
  applyFix,
  checkSetup,
  engineManifest,
  type FixStep,
  type Machine,
  type MachineState,
  type OperatingSystem,
  type SetupReport,
} from "../index.ts";

/**
 * A pkharness source folder pinning jsonlite 2.0.0, PKNCA 0.12.1 and its
 * dependency dplyr 1.1.4, and for Model fitting nlmixr2est 7.2.1, rxode2
 * 5.1.8 and their own dependency lotri 1.0.5.
 */
const engine = fileURLToPath(new URL("fixtures/r/", import.meta.url));

const complete: Record<string, string | undefined> = {
  jsonlite: "2.0.0",
  PKNCA: "0.12.1",
  dplyr: "1.1.4",
  renv: "1.3.1",
  pkharness: "0.1.0",
  nlmixr2est: "7.2.1",
  rxode2: "5.1.8",
  lotri: "1.0.5",
};

interface FakeOptions {
  readonly os?: OperatingSystem;
  readonly rigInstalled?: boolean;
  readonly r?: MachineState["r"];
  readonly packages?: Record<string, string | undefined>;
  readonly compiler?: boolean;
}

/** A machine in a prepared state that records every fix it is asked to run. */
function fakeMachine(options: FakeOptions = {}): Machine & { ran: FixStep[] } {
  const ran: FixStep[] = [];
  return {
    ran,
    inspect: (packages) =>
      Promise.resolve({
        os: options.os ?? "linux",
        rigInstalled: options.rigInstalled ?? false,
        r: options.r ?? {
          kind: "present",
          version: "4.5.1",
          library: "/home/me/.local/share/pk-harness/R/4.5",
          packages: Object.fromEntries(
            packages.map((name) => [name, { ...complete, ...options.packages }[name]]),
          ),
          compiler:
            options.compiler === false
              ? { works: false, detail: "make: gcc: No such file or directory" }
              : { works: true, detail: "gcc; g++" },
        },
      }),
    run: (step) => {
      ran.push(step);
      return Promise.resolve(true);
    },
  };
}

const check = (report: SetupReport, name: string) => report.checks.find((c) => c.name === name);
const allSteps = (report: SetupReport) => report.advice.flatMap((a) => a.steps).join("\n");

test("a complete setup is ready, and checking it twice changes nothing", async () => {
  const machine = fakeMachine();
  const first = await checkSetup({ machine, engine });
  const second = await checkSetup({ machine, engine });

  expect(first).toEqual(second);
  expect(first.ready).toBe(true);
  expect(first.fixes).toEqual([]);
  expect(first.advice).toEqual([]);
  expect(machine.ran).toEqual([]);
  expect(first.lockfile).toBe(join(engine, "renv.lock"));
  expect(first.checks.filter((c) => c.required)).toEqual([
    { name: "R", status: "found", found: "4.5.1", expected: ">= 4.1.0", required: true },
    { name: "C/C++ compiler", status: "found", found: "gcc; g++", required: true },
    { name: "jsonlite", status: "found", found: "2.0.0", expected: "2.0.0", required: true },
    { name: "PKNCA", status: "found", found: "0.12.1", expected: "0.12.1", required: true },
    { name: "Dependencies", status: "found", found: "1 pinned package", required: true },
    { name: "pkharness", status: "found", found: "0.1.0", expected: "0.1.0", required: true },
  ]);
  const fitting = { required: false, neededFor: "Model fitting" };
  expect(first.checks.filter((c) => !c.required)).toEqual([
    { name: "nlmixr2est", status: "found", found: "7.2.1", expected: "7.2.1", ...fitting },
    { name: "rxode2", status: "found", found: "5.1.8", expected: "5.1.8", ...fitting },
    { name: "Fitting dependencies", status: "found", found: "1 pinned package", ...fitting },
  ]);
});

test("Model fitting's packages are optional, and installed on their own when asked", async () => {
  const machine = fakeMachine({
    packages: { nlmixr2est: undefined, rxode2: "5.0.0", lotri: undefined },
  });
  const report = await checkSetup({ machine, engine });

  expect(report.ready).toBe(true);
  expect(check(report, "nlmixr2est")).toMatchObject({ status: "missing", required: false });
  expect(check(report, "rxode2")).toMatchObject({ status: "wrong-version", found: "5.0.0" });
  expect(check(report, "Fitting dependencies")).toMatchObject({
    status: "missing",
    found: "1 of 1 differ from the lockfile",
  });
  expect(report.advice.map((a) => a.problem).join("\n")).toMatch(
    /Model fitting needs nlmixr2est and rxode2/,
  );
  expect(report.fixes).toEqual([
    expect.objectContaining({
      title: expect.stringMatching(/for Model fitting/) as string,
      step: expect.objectContaining({
        args: [report.lockfile, "nlmixr2est", "rxode2", "lotri"],
      }) as FixStep,
    }),
  ]);
});

test("missing and wrong-version packages are reported, and the pinned versions are installed only when asked", async () => {
  const machine = fakeMachine({
    packages: { PKNCA: undefined, jsonlite: "1.8.8", dplyr: "1.1.3" },
  });
  const report = await checkSetup({ machine, engine });

  expect(report.ready).toBe(false);
  expect(check(report, "PKNCA")).toMatchObject({ status: "missing", expected: "0.12.1" });
  expect(check(report, "jsonlite")).toMatchObject({
    status: "wrong-version",
    found: "1.8.8",
    expected: "2.0.0",
  });
  expect(check(report, "Dependencies")).toMatchObject({
    status: "wrong-version",
    found: "1 of 1 differ from the lockfile",
  });
  expect(report.advice.map((a) => a.problem).join("\n")).toMatch(/PKNCA is not installed/);
  expect(report.advice[0]?.problem).toMatch(/dplyr 1\.1\.3 \(pinned 1\.1\.4\)/);
  expect(allSteps(report)).toMatch(
    /pk-harness's own R library, .*, so the packages your other R work uses are not changed/,
  );
  expect(report.fixes).toHaveLength(1);
  const [install] = report.fixes;
  expect(install?.display).toContain(report.lockfile);
  // Only what NCA needs: Model fitting's packages are installed on their own.
  expect(install?.step).toMatchObject({
    kind: "r-script",
    args: [report.lockfile, "jsonlite", "PKNCA", "dplyr"],
  });
  expect(machine.ran).toEqual([]);

  if (install === undefined) throw new Error("expected a fix");
  expect(await applyFix(install, { machine, engine })).toBe(true);
  expect(machine.ran).toEqual([install.step]);
});

test("a missing pkharness R package is installed from its source folder", async () => {
  const report = await checkSetup({
    machine: fakeMachine({ packages: { pkharness: "0.0.9" } }),
    engine,
  });

  expect(check(report, "pkharness")).toMatchObject({ status: "wrong-version", expected: "0.1.0" });
  expect(report.fixes.map((f) => f.step)).toEqual([
    { kind: "r-script", script: expect.any(String) as string, args: [engine] },
  ]);
});

test("from the published package, reads engine/ and installs pkharness from the commit it was built from", async () => {
  // The manifest the release build writes from the sources, beside their lockfile (V1-1).
  const published = await mkdtemp(join(tmpdir(), "pkh-engine-"));
  const manifest = await engineManifest(engine, {
    repository: "owner/pk-harness",
    commit: "0123456789abcdef0123456789abcdef01234567",
  });
  await writeFile(join(published, "engine.json"), JSON.stringify(manifest));
  await copyFile(join(engine, "renv.lock"), join(published, "renv.lock"));

  const fromSources = await checkSetup({ machine: fakeMachine(), engine });
  const fromManifest = await checkSetup({ machine: fakeMachine(), engine: published });
  expect(fromManifest.checks).toEqual(fromSources.checks);

  const report = await checkSetup({
    machine: fakeMachine({ packages: { pkharness: undefined } }),
    engine: published,
  });
  expect(allSteps(report)).toMatch(
    /download pkharness 0\.1\.0 from github\.com\/owner\/pk-harness .*or download https:\/\/codeload\.github\.com\/owner\/pk-harness\/tar\.gz\/0123456789abcdef/,
  );
  expect(report.fixes.map((f) => f.step)).toEqual([
    {
      kind: "r-script",
      script: expect.stringContaining("untar") as string,
      args: [
        "https://codeload.github.com/owner/pk-harness/tar.gz/0123456789abcdef0123456789abcdef01234567",
      ],
    },
  ]);
});

describe("without R", () => {
  test.each<[OperatingSystem, RegExp]>([
    ["macos", /curl -LsSf https:\/\/r-lib\.github\.io\/rig\/install\.sh \| sh/],
    ["windows", /winget install posit\.rig/],
    ["linux", /curl -LsSf https:\/\/r-lib\.github\.io\/rig\/install\.sh \| sh/],
  ])(
    "on %s, explains how to install rig and R, and offers nothing it cannot do",
    async (os, rigStep) => {
      const report = await checkSetup({
        machine: fakeMachine({ os, r: { kind: "absent" } }),
        engine,
      });

      expect(report.ready).toBe(false);
      expect(report.checks).toEqual([
        { name: "R", status: "missing", expected: ">= 4.1.0", required: true },
      ]);
      expect(allSteps(report)).toMatch(rigStep);
      expect(allSteps(report)).toMatch(/rig add release/);
      expect(report.fixes).toEqual([]);
    },
  );

  test("offers rig add release when rig is installed", async () => {
    const report = await checkSetup({
      machine: fakeMachine({ rigInstalled: true, r: { kind: "absent" } }),
      engine,
    });
    expect(report.fixes.map((f) => f.step)).toEqual([
      { kind: "command", program: "rig", args: ["add", "release"] },
    ]);
  });

  test("an R that cannot run is reported with what it said", async () => {
    const report = await checkSetup({
      machine: fakeMachine({ r: { kind: "broken", message: "libR.so: cannot open" } }),
      engine,
    });
    expect(check(report, "R")).toMatchObject({ status: "missing" });
    expect(report.advice[0]?.problem).toMatch(/libR\.so: cannot open/);
  });
});

test("an R older than the minimum is the wrong version, and is fixed before anything else", async () => {
  const report = await checkSetup({
    machine: fakeMachine({
      rigInstalled: true,
      r: {
        kind: "present",
        version: "4.0.5",
        library: "",
        packages: {},
        compiler: { works: true, detail: "" },
      },
    }),
    engine,
  });

  expect(report.ready).toBe(false);
  expect(report.checks).toEqual([
    { name: "R", status: "wrong-version", found: "4.0.5", expected: ">= 4.1.0", required: true },
  ]);
  expect(report.fixes.map((f) => f.display)).toEqual(["rig add release", "rig default release"]);
});

describe("a compiler that does not work", () => {
  test.each<[OperatingSystem, boolean, RegExp, FixStep[]]>([
    [
      "macos",
      false,
      /xcode-select --install/,
      [{ kind: "command", program: "xcode-select", args: ["--install"] }],
    ],
    [
      "windows",
      true,
      /rig rtools add/,
      [{ kind: "command", program: "rig", args: ["rtools", "add"] }],
    ],
    ["windows", false, /Rtools/, []],
    ["linux", false, /sudo apt-get install build-essential/, []],
  ])("on %s (rig: %s) gets the right steps and fixes", async (os, rigInstalled, step, fixes) => {
    const report = await checkSetup({
      machine: fakeMachine({ os, rigInstalled, compiler: false }),
      engine,
    });

    expect(check(report, "C/C++ compiler")).toMatchObject({ status: "missing" });
    expect(report.advice[0]?.problem).toMatch(/gcc: No such file/);
    expect(allSteps(report)).toMatch(step);
    expect(report.fixes.map((f) => f.step)).toEqual(fixes);
  });
});

test("packages wait for a working compiler, since pinned versions may be built from source", async () => {
  const report = await checkSetup({
    machine: fakeMachine({ compiler: false, packages: { PKNCA: undefined } }),
    engine,
  });
  expect(check(report, "PKNCA")).toMatchObject({ status: "missing" });
  expect(report.advice.map((a) => a.problem).join("\n")).toMatch(/PKNCA is not installed/);
  expect(report.fixes).toEqual([]);
});

test("the repository's lockfile pins every package pkharness imports", async () => {
  const report = await checkSetup({ machine: fakeMachine({ packages: {} }) });
  expect(report.checks.map((c) => c.name)).toEqual(expect.arrayContaining(["jsonlite", "PKNCA"]));
});

describe.runIf(inject("rAvailable"))("with the real R", () => {
  test("finds R, a working compiler, PKNCA and pkharness", async () => {
    const report = await checkSetup();

    expect(check(report, "R")).toMatchObject({ status: "found" });
    expect(check(report, "C/C++ compiler")).toMatchObject({ status: "found" });
    expect(check(report, "PKNCA")?.status).not.toBe("missing");
    expect(check(report, "jsonlite")?.status).not.toBe("missing");
    expect(check(report, "pkharness")).toMatchObject({ status: "found" });
  }, 60_000);
});
