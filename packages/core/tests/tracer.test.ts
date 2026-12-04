// The tracer bullet through the Tool runner with real R: a public CSV in
// NONMEM-style layout becomes a Project Dataset, then a committed NCA Run.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  ToolInputError,
  type Project,
  type ToolRunner,
} from "@pkh/core";

const git = async (cwd: string, ...args: string[]) =>
  (await promisify(execFile)("git", args, { cwd })).stdout.trim();

/**
 * Theophylline, oral single dose, 12 subjects (Boeckmann, Sheiner and Beal,
 * NONMEM Users Guide Part V, 1994), in NONMEM-style layout. Source and
 * derivation: benchmarks/datasets/README.md.
 */
const theophylline = fileURLToPath(
  new URL("../../../benchmarks/datasets/theophylline.csv", import.meta.url),
);
const theophyllineImport = {
  file: theophylline,
  origin: "public",
  units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
};

/**
 * Reference values. Cmax and Tmax are the largest observed concentration and
 * its time. AUClast is the linear trapezoidal sum over each subject's
 * observations from time 0 to the last measurable concentration, computed
 * independently of PKNCA from the published concentrations (the awk command in
 * benchmarks/datasets/README.md). Tolerance: 9 decimal places, floating-point
 * rounding only.
 */
const reference = [
  { id: 1, cmax: 10.5, tmax: 1.12, auclast: 148.92305 },
  { id: 2, cmax: 8.33, tmax: 1.92, auclast: 91.5268 },
  { id: 3, cmax: 8.2, tmax: 1.02, auclast: 99.2865 },
  { id: 4, cmax: 8.6, tmax: 1.07, auclast: 106.7963 },
  { id: 5, cmax: 11.4, tmax: 1, auclast: 121.2944 },
  { id: 6, cmax: 6.44, tmax: 1.15, auclast: 73.77555 },
  { id: 7, cmax: 7.09, tmax: 3.48, auclast: 90.7534 },
  { id: 8, cmax: 7.56, tmax: 2.02, auclast: 88.55995 },
  { id: 9, cmax: 9.03, tmax: 0.63, auclast: 86.32615 },
  { id: 10, cmax: 10.21, tmax: 3.55, auclast: 138.3681 },
  { id: 11, cmax: 8, tmax: 0.98, auclast: 80.0936 },
  { id: 12, cmax: 9.75, tmax: 3.52, auclast: 119.9775 },
];

describe.runIf(inject("rAvailable"))("from a public CSV to a committed NCA Run", () => {
  let project: Project;
  let runner: ToolRunner;

  beforeAll(async () => {
    project = await initProject(await mkdtemp(join(tmpdir(), "pkh-tracer-")));
    runner = createRunner();
  });
  afterAll(async () => {
    await runner.close();
  });

  test("import-dataset writes the Dataset and records the original's fingerprint, not the file", async () => {
    const run = await runner.run(project, "import-dataset", theophyllineImport);
    expect(run.status).toBe("succeeded");
    const fingerprint = `sha256:${createHash("sha256")
      .update(await readFile(theophylline))
      .digest("hex")}`;
    expect(run.output).toMatchObject({
      subjects: 12,
      doses: 12,
      observations: 132,
      origin: "public",
    });
    expect(run.datasetFingerprint).toBe(fingerprint);
    expect(run.versions.r).toBeNull();
    // The original's path may hold an Identifier: the Run records the fingerprint instead (D22).
    expect(JSON.stringify(run)).not.toContain(theophylline);
    expect(run.files).toEqual(["dataset/dataset.csv", "dataset/dataset.json"]);
    expect(JSON.parse(await project.readText("dataset/dataset.json"))).toMatchObject({
      sourceFingerprint: fingerprint,
    });
    // The original is never copied: no file in the Project has its bytes.
    const original = await readFile(theophylline, "utf8");
    for (const path of (await git(project.root, "ls-files")).split("\n")) {
      expect(await project.readText(path)).not.toBe(original);
    }
  });

  test("nca computes Cmax, Tmax and AUClast per subject in R, with units", async () => {
    const run = await runner.run(project, "nca", { aucMethod: "linear" });
    expect(run.status, run.error?.message).toBe("succeeded");
    const output = run.output as {
      units: Record<string, string>;
      subjects: { id: number; cmax: number; tmax: number; auclast: number }[];
    };
    expect(output.units).toMatchObject({ cmax: "mg/L", tmax: "h", auclast: "h*mg/L" });
    expect(output.subjects.map((s) => s.id)).toEqual(reference.map((s) => s.id));
    output.subjects.forEach((subject, index) => {
      const expected = reference[index];
      expect(subject.cmax).toBe(expected?.cmax);
      expect(subject.tmax).toBe(expected?.tmax);
      expect(subject.auclast).toBeCloseTo(expected?.auclast ?? Number.NaN, 9);
    });
    // The Run names the Project Dataset it read: its stored files, not the original.
    const stored = await Promise.all(
      ["dataset/dataset.csv", "dataset/dataset.json"].map((path) => project.readText(path)),
    );
    const datasetHash = createHash("sha256")
      .update(stored[0] ?? "")
      .update("\0")
      .update(stored[1] ?? "");
    expect(run.datasetFingerprint).toBe(`sha256:${datasetHash.digest("hex")}`);
    expect(run.versions.r?.packages).toHaveProperty("PKNCA");
    expect(run.versions.r?.packages).toHaveProperty("pkharness");
  });

  test("each Run is one readable commit holding its record", async () => {
    expect((await git(project.root, "log", "--format=%s")).split("\n")).toEqual([
      "Run 0002 nca: Single-dose NCA (extravascular, linear) for 12 subjects, 3 flagged",
      "Run 0001 import-dataset: Imported 12 subjects, 12 doses and 132 observations (public)",
      "Create pk-harness Project",
    ]);
    expect(await readdir(join(project.root, "runs"))).toEqual(["0001", "0002"]);
    expect(await git(project.root, "status", "--porcelain")).toBe("");
  });
});

describe("import-dataset refuses what it cannot handle yet", () => {
  test("patient-derived Datasets are refused before anything runs", async () => {
    const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-refuse-")));
    const runner = createRunner({ r: { command: "pkh-r-must-not-start" } });
    await expect(
      runner.run(project, "import-dataset", { ...theophyllineImport, origin: "patient-derived" }),
    ).rejects.toThrow(ToolInputError);
    await expect(
      runner.run(project, "import-dataset", { ...theophyllineImport, origin: "patient-derived" }),
    ).rejects.toThrow(/Patient-derived Datasets cannot be imported yet/);
    expect(await git(project.root, "log", "--format=%s")).toBe("Create pk-harness Project");
  });

  test("a column without a unit fails the Run and leaves no Dataset", async () => {
    const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-units-")));
    const runner = createRunner();
    const run = await runner.run(project, "import-dataset", {
      ...theophyllineImport,
      units: { TIME: "h", DV: "mg/L", AMT: "mg" },
    });
    expect(run.status).toBe("failed");
    expect(run.error?.message).toMatch(/Column WT needs a unit/);
    expect(await project.exists("dataset/dataset.csv")).toBe(false);
  });
});
