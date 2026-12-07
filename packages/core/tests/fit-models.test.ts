// The fit-models Tool through the Tool runner with real R: Candidate Models
// are fitted in parallel inside one R call (D32), each to the estimates a fit
// of its own gives, one failure fails only its candidate, every candidate is
// found by its Model reference, and cancelling stops every R worker.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import {
  createRunner,
  failedCandidatesIn,
  findFittedModel,
  initProject,
  parseModelReference,
  tools,
  type FitModelOutput,
  type FitModelsOutput,
  type Project,
  type ToolRunner,
} from "@pkh/core";
import { ORAL, simulate } from "./fit-model-fixtures.ts";

const cache = await mkdtemp(join(tmpdir(), "pkh-model-cache-"));
/** Marks this file's R processes, forked workers included, which share R's command line. */
const marker = `pkh-fit-models-${randomUUID()}`;
let runner: ToolRunner;
beforeAll(() => {
  runner = createRunner({
    r: {
      env: { ...process.env, PKH_MODEL_CACHE: cache },
      args: ["--no-echo", "--no-restore", "-e", `pkharness::serve() # ${marker}`],
    },
  });
});
afterAll(async () => {
  await runner.close();
});

/** A one-compartment oral Model; candidates differ from it as given. */
const oralSpec = (changes: Record<string, unknown> = {}) => ({
  format: 1,
  structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
  parameters: { CL: { variability: {} }, VC: { variability: {} }, KA: {} },
  residualError: { type: "proportional" },
  ...changes,
});

const CANDIDATES = {
  base: oralSpec(),
  "wt-on-cl": oralSpec({ covariates: [{ parameter: "CL", column: "WT", form: "power" }] }),
  combined: oralSpec({ residualError: { type: "combined" } }),
};

/** No subject has the reference category 1 of WT, which only R finds out. */
const FAILING = oralSpec({
  covariates: [{ parameter: "CL", column: "WT", form: "categorical", reference: 1 }],
});

const candidates = (specs: Record<string, object>) =>
  Object.entries(specs).map(([name, model]) => ({ name, model }));

async function oralProject(): Promise<Project> {
  const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-fit-models-")));
  const run = await runner.run(project, "import-dataset", {
    file: await simulate(ORAL),
    origin: "simulated",
    units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
    route: "extravascular",
  });
  expect(run.status, run.error?.message).toBe("succeeded");
  return project;
}

/** R processes of this file: the engine and the workers it forked. */
function rProcesses(): number[] {
  return execFileSync("ps", ["-A", "-o", "pid=,stat=,command="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(marker) && !/^\s*\d+\s+Z/.test(line))
    .map((line) => Number(line.trim().split(/\s+/)[0]));
}

describe.runIf(inject("rAvailable"))("refusing candidates before R fits anything", () => {
  test("with a Specification that does not fit the Dataset, or names given twice", async () => {
    const project = await oralProject();
    const refused = await runner.run(project, "fit-models", {
      candidates: [
        { name: "base", model: oralSpec() },
        {
          name: "age-on-cl",
          model: oralSpec({ covariates: [{ parameter: "CL", column: "AGE", form: "power" }] }),
        },
      ],
    });
    expect(refused.status).toBe("failed");
    expect(refused.error?.message).toMatch(/Candidate Model age-on-cl cannot be fitted.*AGE/s);
    await expect(
      runner.run(project, "fit-models", {
        candidates: [
          { name: "base", model: oralSpec() },
          { name: "base", model: oralSpec() },
        ],
      }),
    ).rejects.toThrow(/base is given to more than one Candidate Model/);
  });
});

// Fits share the CI runner's few cores with other test files (and fit-models
// fills them): a test may take well over the default 30 s there.
describe.runIf(inject("fitAvailable"))(
  "fitting Candidate Models in parallel",
  { timeout: 180_000 },
  () => {
    let project: Project;
    beforeAll(async () => {
      project = await oralProject();
    });

    test("gives each the estimates a fit of its own gives, and fails only the one that fails", async () => {
      const run = await runner.run(project, "fit-models", {
        candidates: [...candidates(CANDIDATES), { name: "bad-reference", model: FAILING }],
      });
      expect(run.status, run.error?.message).toBe("succeeded");
      const output = run.output as FitModelsOutput;
      expect(output.candidates.map((c) => [c.name, c.status])).toEqual([
        ["base", "succeeded"],
        ["wt-on-cl", "succeeded"],
        ["combined", "succeeded"],
        ["bad-reference", "failed"],
      ]);
      expect(run.summary).toMatch(/3 of 4 Candidate Models fitted/);

      for (const [name, model] of Object.entries(CANDIDATES)) {
        const alone = await runner.run(project, "fit-model", { model });
        expect(alone.status, alone.error?.message).toBe("succeeded");
        const separate = alone.output as FitModelOutput;
        const candidate = output.candidates.find((c) => c.name === name);
        if (candidate?.status !== "succeeded") throw new Error(`${name} did not fit.`);
        expect(candidate, name).toEqual({ name, status: "succeeded", ...separate });
        // The same files as its own fit's, in a folder named after it.
        expect(await project.readText(`runs/${run.id}/${name}/model.R`)).toBe(
          await project.readText(`runs/${alone.id}/model.R`),
        );
      }

      // Side by side, best first by AIC, with the failure last.
      expect(output.comparison.map((row) => row.name).slice(-1)).toEqual(["bad-reference"]);
      expect(output.comparison[0]?.deltaAic).toBe(0);
      const failed = output.comparison.find((row) => row.name === "bad-reference");
      expect(failed).toMatchObject({ status: "failed", objectiveFunction: null, deltaAic: null });

      // Every candidate is a Model with a reference: diagnose-model,
      // compare-models and select-model find it, and its files, this way.
      const record = await project.readRun(run.id);
      const found = findFittedModel(record, parseModelReference(`${run.id}/wt-on-cl`));
      expect(found.specification?.covariates?.[0]?.column).toBe("WT");
      expect(found.files.model).toBe(`runs/${run.id}/wt-on-cl/model.R`);
      expect(found.files.predictions).toBe(`runs/${run.id}/wt-on-cl/predictions.csv`);
      expect(failedCandidatesIn(record)).toEqual([
        {
          reference: { run: run.id, candidate: "bad-reference" },
          error: expect.stringMatching(/reference category/) as string,
          // Its Run's input says what it was based on.
          basedOn: null,
        },
      ]);
      expect(() => findFittedModel(record, parseModelReference(`${run.id}/bad-reference`))).toThrow(
        /failed/,
      );
      // The Agent sees each candidate's aggregates, never a record's value.
      expect(tools.get("fit-models")?.agentView(output)).toEqual(output);

      const report = await runner.rerun(project, run.id);
      expect(report.matches, JSON.stringify(report.differences)).toBe(true);

      // compare-models and select-model take a candidate's reference.
      const compared = await runner.run(project, "compare-models", {
        first: `${run.id}/base`,
        second: `${run.id}/wt-on-cl`,
      });
      expect(compared.status, compared.error?.message).toBe("succeeded");
      expect(compared.output).toMatchObject({
        nesting: { reduced: `${run.id}/base`, full: `${run.id}/wt-on-cl`, degreesOfFreedom: 1 },
      });
      const selected = await runner.run(project, "select-model", {
        model: `${run.id}/wt-on-cl`,
        reason: "Lowest AIC.",
      });
      expect(selected.status, selected.error?.message).toBe("succeeded");
      expect(selected.output).toMatchObject({ model: `${run.id}/wt-on-cl` });
    });

    test("fits in a PSOCK cluster, as on Windows, to the same estimates", async () => {
      const psock = createRunner({
        r: { env: { ...process.env, PKH_MODEL_CACHE: cache, PKH_FIT_CLUSTER: "psock" } },
      });
      try {
        const input = {
          candidates: candidates({ base: CANDIDATES.base, combined: CANDIDATES.combined }),
        };
        const forked = await runner.run(project, "fit-models", input);
        const inCluster = await psock.run(project, "fit-models", input);
        expect(inCluster.status, inCluster.error?.message).toBe("succeeded");
        expect(inCluster.output).toEqual(forked.output);
      } finally {
        await psock.close();
      }
    });

    test("stops every R worker when cancelled", async () => {
      const controller = new AbortController();
      const pending = runner.run(
        project,
        "fit-models",
        {
          candidates: candidates({ base: CANDIDATES.base, "wt-on-cl": CANDIDATES["wt-on-cl"] }),
          estimation: "saem",
        },
        { signal: controller.signal },
      );
      // The engine and one forked worker per candidate.
      await vi.waitFor(
        () => {
          expect(rProcesses().length).toBeGreaterThanOrEqual(3);
        },
        { timeout: 20_000, interval: 100 },
      );
      controller.abort();
      const cancelled = await pending;
      expect(cancelled.status).toBe("failed");
      expect(cancelled.error?.message).toMatch(/cancel/i);
      await vi.waitFor(
        () => {
          expect(rProcesses()).toEqual([]);
        },
        { timeout: 5_000, interval: 100 },
      );
    });
  },
);
