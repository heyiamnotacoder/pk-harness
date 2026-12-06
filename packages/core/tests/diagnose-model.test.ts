// The diagnose-model Tool through the Tool runner with real R: on a Dataset
// simulated from a two-compartment Model, the true Model's Diagnostic Summary
// shows no residual trend and VPC coverage near nominal, while a
// one-compartment Model's shows the trend; a diagnosis repeats exactly; and
// the Agent's view holds aggregates only.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  tools,
  type DiagnoseModelOutput,
  type DiagnosticSummary,
  type Project,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";
import { simulate, TWO_COMPARTMENT_IV } from "./fit-model-fixtures.ts";

const cache = await mkdtemp(join(tmpdir(), "pkh-model-cache-"));
let runner: ToolRunner;
beforeAll(() => {
  runner = createRunner({ r: { env: { ...process.env, PKH_MODEL_CACHE: cache } } });
});
afterAll(async () => {
  await runner.close();
});

const twoCompartments = {
  format: 1,
  structure: { compartments: 2, elimination: "linear" },
  parameters: { CL: { variability: {} }, VC: { variability: {} }, Q: {}, VP: {} },
  residualError: { type: "proportional" },
};

const oneCompartment = {
  format: 1,
  structure: { compartments: 1, elimination: "linear" },
  parameters: { CL: { variability: {} }, VC: { variability: {} } },
  residualError: { type: "proportional" },
};

async function succeeded(run: Promise<RunRecord>): Promise<RunRecord> {
  const done = await run;
  expect(done.status, done.error?.message).toBe("succeeded");
  return done;
}

/** Share of the VPC's observed percentiles that lie within their simulated confidence intervals. */
function percentilesWithin(summary: DiagnosticSummary): number {
  const all = summary.vpc.bins.flatMap((bin) => bin.percentiles);
  return all.filter((p) => p.withinConfidenceInterval).length / all.length;
}

/** Every number anywhere in a value. */
function numbersIn(value: unknown): number[] {
  if (typeof value === "number") return [value];
  if (Array.isArray(value)) return value.flatMap(numbersIn);
  if (typeof value === "object" && value !== null) return Object.values(value).flatMap(numbersIn);
  return [];
}

describe.runIf(inject("fitAvailable"))("diagnosing Models of a two-compartment Dataset", () => {
  let project: Project;
  let fitTrue: RunRecord;
  let fitWrong: RunRecord;
  let diagnosisTrue: RunRecord;
  let diagnosisWrong: RunRecord;
  const output = (run: RunRecord) => run.output as DiagnoseModelOutput;

  beforeAll(async () => {
    project = await initProject(await mkdtemp(join(tmpdir(), "pkh-diagnose-")));
    await succeeded(
      runner.run(project, "import-dataset", {
        file: await simulate(TWO_COMPARTMENT_IV),
        origin: "simulated",
        units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
        route: "iv-bolus",
      }),
    );
    fitTrue = await succeeded(runner.run(project, "fit-model", { model: twoCompartments }));
    fitWrong = await succeeded(runner.run(project, "fit-model", { model: oneCompartment }));
    diagnosisTrue = await succeeded(runner.run(project, "diagnose-model", { model: fitTrue.id }));
    diagnosisWrong = await succeeded(runner.run(project, "diagnose-model", { model: fitWrong.id }));
  }, 300_000);

  test("the true Model shows no residual trend and VPC coverage near nominal", () => {
    const { summary } = output(diagnosisTrue);
    expect(summary.counts).toEqual({ subjects: 20, observations: 240, censored: 0 });
    const residuals = summary.residuals;
    expect(Math.abs(residuals?.mean ?? Infinity)).toBeLessThan(0.2);
    expect(residuals?.sd).toBeGreaterThan(0.8);
    expect(residuals?.sd).toBeLessThan(1.2);
    // No trend, straight or not, against time or the population prediction.
    expect(residuals?.time.binsPValue).toBeGreaterThan(0.05);
    expect(residuals?.prediction.binsPValue).toBeGreaterThan(0.05);
    expect(residuals?.time.slopePValue).toBeGreaterThan(0.05);
    // A 90% prediction interval leaves about 10% of observations outside.
    expect(summary.vpc.outside).toBeGreaterThan(0.05);
    expect(summary.vpc.outside).toBeLessThan(0.15);
    expect(percentilesWithin(summary)).toBeGreaterThanOrEqual(0.9);
    expect(summary.npde?.globalPValue).toBeGreaterThan(0.05);
    expect(summary.shrinkage.eta.map((eta) => eta.parameter)).toEqual(["CL", "VC"]);
  });

  test("a one-compartment Model shows the trend and misses the VPC's percentiles", () => {
    const { summary } = output(diagnosisWrong);
    expect(summary.residuals?.time.binsPValue).toBeLessThan(1e-6);
    expect(summary.residuals?.prediction.binsPValue).toBeLessThan(1e-6);
    // Early concentrations lie above what one compartment predicts.
    expect(summary.residuals?.time.bins[0]?.mean).toBeGreaterThan(1);
    expect(percentilesWithin(summary)).toBeLessThan(0.75);
    expect(summary.predictionError.population?.precision).toBeGreaterThan(
      output(diagnosisTrue).summary.predictionError.population?.precision ?? Infinity,
    );
  });

  test.runIf(inject("rasterAvailable"))(
    "keeps every plot as SVG, and as PNG the ones the Agent may be shown",
    async () => {
      const { plots } = output(diagnosisTrue);
      expect(plots.map((plot) => plot.svg)).toEqual([
        "observed-vs-predicted.svg",
        "residuals.svg",
        "random-effects.svg",
        "vpc.svg",
        "individual-fits-01.svg",
        "individual-fits-02.svg",
      ]);
      const images = tools.get("diagnose-model")?.agentImages(diagnosisTrue.output) ?? [];
      expect(images).toEqual([
        "observed-vs-predicted.png",
        "residuals.png",
        "random-effects.png",
        "vpc.png",
        "individual-fits-01.png",
      ]);
      const folder = `runs/${diagnosisTrue.id}`;
      for (const image of images) {
        const bytes = await project.readBytes(`${folder}/${image}`);
        expect([...bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      }
      expect(await project.readText(`${folder}/vpc.svg`)).toMatch(/^<svg [^>]*>/);
      expect(diagnosisTrue.runFiles).toHaveLength(11);
    },
  );

  test("the Agent's view holds the Diagnostic Summary and no record-level value", async () => {
    const view = tools.get("diagnose-model")?.agentView(diagnosisWrong.output);
    expect(view).toMatchObject({ model: fitWrong.id, summary: output(diagnosisWrong).summary });
    // Every concentration, prediction and residual of a record, to the 6
    // significant digits predictions.csv keeps. Sampling times are the
    // study's design and do appear, as bin boundaries.
    const csv = await project.readText(`runs/${fitWrong.id}/predictions.csv`);
    const [header = "", ...rows] = csv.trim().split("\n");
    const columns = header.split(",").map((name) => name.replaceAll('"', ""));
    const recordValues = new Set(
      rows.flatMap((row) =>
        row
          .split(",")
          .filter((_value, i) =>
            ["DV", "PRED", "IPRED", "CWRES", "IWRES"].includes(columns[i] ?? ""),
          )
          .map((value) => Number(value).toPrecision(6)),
      ),
    );
    const shown = numbersIn(view).filter((n) => !Number.isInteger(n));
    expect(shown.length).toBeGreaterThan(20);
    expect(shown.filter((n) => recordValues.has(n.toPrecision(6)))).toEqual([]);
  });

  test("repeats exactly with the same seed, and simulates differently with another", async () => {
    const rerun = await runner.rerun(project, diagnosisTrue.id);
    expect(rerun.differences).toEqual([]);
    const reseeded = await succeeded(
      runner.run(project, "diagnose-model", { model: fitTrue.id, vpc: { seed: 2 } }),
    );
    expect(output(reseeded).summary.vpc.seed).toBe(2);
    expect(output(reseeded).summary.vpc).not.toEqual(output(diagnosisTrue).summary.vpc);
  }, 120_000);

  test("takes the VPC's time bins as given", async () => {
    const run = await succeeded(
      runner.run(project, "diagnose-model", {
        model: fitTrue.id,
        vpc: { simulations: 100, breaks: [1, 6, 24] },
      }),
    );
    const bins = output(run).summary.vpc.bins.map((bin) => [bin.lower, bin.upper]);
    expect(bins).toEqual([
      [0.1, 1],
      [1, 6],
      [6, 24],
      [24, 48],
    ]);
  }, 120_000);

  test("simulates censored records at the LLOQ, as the fit censored them", async () => {
    const censoredProject = await initProject(await mkdtemp(join(tmpdir(), "pkh-diagnose-")));
    await succeeded(
      runner.run(censoredProject, "import-dataset", {
        file: await simulate({ ...TWO_COMPARTMENT_IV, lloq: 0.2 }),
        origin: "simulated",
        units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
        route: "iv-bolus",
      }),
    );
    const fit = await succeeded(
      runner.run(censoredProject, "fit-model", { model: twoCompartments, blq: "censored" }),
    );
    const run = await succeeded(
      runner.run(censoredProject, "diagnose-model", {
        model: fit.id,
        vpc: { simulations: 200 },
      }),
    );
    const { counts, vpc } = output(run).summary;
    expect(counts.censored).toBeGreaterThan(20);
    expect(vpc.censoredAtLloq).toBe(true);
    // The true Model predicts about as many records below the LLOQ as were observed.
    const late = vpc.bins.at(-1)?.belowLloq;
    expect(late?.observed).toBeGreaterThan(0.5);
    expect(Math.abs((late?.observed ?? 0) - (late?.simulated ?? Infinity))).toBeLessThan(0.25);
    expect(vpc.outside).toBeLessThan(0.15);
  }, 120_000);

  test("refuses a Run that fitted nothing, and a Model fitted to another Dataset", async () => {
    const failed = await runner.run(project, "diagnose-model", { model: "0001" });
    expect(failed.error?.message).toMatch(/Run 0001 \(import-dataset\) did not fit a Model/);
    await succeeded(
      runner.run(project, "import-dataset", {
        file: await simulate({ ...TWO_COMPARTMENT_IV, seed: 7 }),
        origin: "simulated",
        units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
        route: "iv-bolus",
      }),
    );
    const changed = await runner.run(project, "diagnose-model", { model: fitTrue.id });
    expect(changed.error?.message).toMatch(/Dataset has changed since Model \d+ was fitted/);
  }, 120_000);
});

test("refuses bins and breaks together, before anything runs", async () => {
  const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-diagnose-")));
  await writeFile(join(project.root, "x"), "");
  await expect(
    runner.run(project, "diagnose-model", { model: "0001", vpc: { bins: 4, breaks: [1] } }),
  ).rejects.toThrow(/Give bins or breaks, not both/);
});
