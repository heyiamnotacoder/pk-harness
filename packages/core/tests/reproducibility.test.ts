// Run history and reproducibility (issue #10), with real R: a Run's standalone
// R script reproduces its numbers without pk-harness, a rerun matches its Run
// exactly, and a failed Run changes nothing else in the Project.
import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  type NcaOutput,
  type Project,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";
import { writeDataset } from "./nca-fixtures.ts";

const run = promisify(execFile);
const theophylline = fileURLToPath(
  new URL("../../../benchmarks/datasets/theophylline.csv", import.meta.url),
);

describe.runIf(inject("rAvailable"))("reproducing Runs", () => {
  let runner: ToolRunner;
  let project: Project;
  let nca: RunRecord;
  let steadyState: RunRecord;

  beforeAll(async () => {
    runner = createRunner();
    project = await initProject(await mkdtemp(join(tmpdir(), "pkh-reproduce-")));
    const imported = await runner.run(project, "import-dataset", {
      file: theophylline,
      origin: "public",
      units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
    });
    expect(imported.status, imported.error?.message).toBe("succeeded");
    nca = await runner.run(project, "nca", { lambdaZPoints: [{ id: 2, times: [9, 12, 24.3] }] });
    expect(nca.status, nca.error?.message).toBe("succeeded");
    steadyState = await runner.run(project, "nca", { tau: 24, aucMethod: "linear" });
    expect(steadyState.status, steadyState.error?.message).toBe("succeeded");
  });
  afterAll(async () => {
    await runner.close();
  });

  test.each([
    ["single-dose", () => nca],
    ["steady-state", () => steadyState],
  ])(
    "a %s Run's standalone R script alone reproduces its numbers, without pkharness",
    async (_regimen, runOf) => {
      const ran = runOf();
      expect(ran.script).toBe(`runs/${ran.id}/reproduce.R`);
      const script = await project.readText(ran.script ?? "");
      expect(script).not.toMatch(/pkharness::|library\(pkharness\)/);

      // Away from the Project, and without the library the tests install pkharness into.
      const elsewhere = await mkdtemp(join(tmpdir(), "pkh-standalone-"));
      await copyFile(join(project.root, ran.script ?? ""), join(elsewhere, "reproduce.R"));
      const env = { ...process.env };
      delete env.R_LIBS;
      await run("Rscript", ["reproduce.R", "results.json"], { cwd: elsewhere, env });

      // Every number in the Run's output comes from R; Node adds units and labels.
      const [result] = JSON.parse(await readFile(join(elsewhere, "results.json"), "utf8")) as [
        Record<string, unknown>,
      ];
      const output = ran.output as NcaOutput;
      expect(result).toEqual({
        fitCriteria: output.fitCriteria,
        subjects: output.subjects,
        summary: output.summary,
      });
    },
  );

  test("a rerun matches exactly, even after the Dataset was replaced", async () => {
    const other = await writeDataset([
      {
        id: 1,
        dose: 100,
        samples: [
          [1, 5],
          [2, 4],
          [4, 2],
          [8, 1],
        ],
      },
    ]);
    const replaced = await runner.run(project, "import-dataset", {
      file: other,
      origin: "simulated",
      units: { TIME: "h", DV: "mg/L", AMT: "mg" },
    });
    expect(replaced.status).toBe("succeeded");
    const history = await project.listRuns();

    const report = await runner.rerun(project, nca.id);
    expect(report).toMatchObject({ matches: true, differences: [], versionChanges: [] });
    expect(await project.listRuns()).toEqual(history);
  });

  test("a failed Tool leaves the Project as it was, but for the failed Run's record", async () => {
    const before = await project.listRuns();
    const dataset = await project.readText("dataset/dataset.csv");
    const failed = await runner.run(project, "nca", {
      lambdaZPoints: [{ id: 99, times: [1, 2, 4] }],
    });
    expect(failed).toMatchObject({ status: "failed", files: [], script: null });
    expect(failed.error?.message).toMatch(/no subject 99/);
    expect(await project.listRuns()).toEqual([...before, failed]);
    expect(await project.readText("dataset/dataset.csv")).toBe(dataset);
    const { stdout } = await run("git", ["status", "--porcelain"], { cwd: project.root });
    expect(stdout).toBe("");
    // A failed Run reruns too, and fails the same way.
    expect(await runner.rerun(project, failed.id)).toMatchObject({ matches: true });
  });
});
