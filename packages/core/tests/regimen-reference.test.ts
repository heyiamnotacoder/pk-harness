// A published probability-of-target-attainment analysis reproduced with
// simulate-regimen (M4-2): the oral clindamycin Model and Monte Carlo
// simulation of
//
//   Mimram L, Magréault S, Kerroumi Y, et al. "Population Pharmacokinetics
//   of Orally Administered Clindamycin to Treat Prosthetic Joint Infections:
//   A Prospective Study." Antibiotics (Basel). 2022;11(11):1462.
//   doi:10.3390/antibiotics11111462 (PMID 36358117, PMC9686637).
//
// Its final Model (Table 2) is one compartment with first-order absorption
// and no covariates: CL/F 23.00 L/h, V/F 103.00 L, ka 3.53 /h, with ω² 0.14,
// 0.08 and 0.60. (The abstract gives these as CVs of 14.4%, 8.2% and 59.6%;
// Table 3 is reproduced only when they are read as variances, as here.) It
// simulated 500 patients for each Regimen and MIC at steady state and
// reported the trough concentration (median, 90% interval) and the
// probability that it reaches 2 × MIC and 8 × MIC (Table 3). Here the Model
// is fitted as a Custom Model with every parameter fixed at those estimates
// (only the residual error is estimated, which simulate-regimen does not
// use), and simulated with 10,000 subjects.
//
// Recorded tolerance: 6 percentage points for each PTA, 8% for each median
// trough and 35% for each end of the trough's 90% interval. The paper's 500
// patients give a Monte Carlo standard error of up to 2.2 points for a PTA,
// and about 10% for a 5th or 95th percentile; whether it simulated residual
// error is not stated. Some of its values are further off than that: under
// its linear Model the troughs scale with the dose, yet 450 mg q6h and
// 600 mg q6h have nearly the same 5th percentile (0.42 and 0.41 mg/L, where
// the dose ratio gives about 0.53), so its 600 mg q6h column sits below a
// direct computation from its own Table 2 (and its 600 mg q8h 95th
// percentile above it). The interval tolerance covers that 5th percentile,
// about 29% off, with a margin for this simulation's own sampling.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  type Project,
  type RunRecord,
  type SimulateRegimenOutput,
  type ToolRunner,
} from "@pkh/core";
import { ORAL, simulate } from "./fit-model-fixtures.ts";

const CLINDAMYCIN = `function() {
  ini({
    tcl <- fix(log(23.00)); label("CL/F (L/h)")
    tv <- fix(log(103.00)); label("V/F (L)")
    tka <- fix(log(3.53)); label("ka (1/h)")
    eta.cl ~ fix(0.14)
    eta.v ~ fix(0.08)
    eta.ka ~ fix(0.60)
    prop.sd <- c(0, 0.2)
  })
  model({
    cl <- exp(tcl + eta.cl)
    v <- exp(tv + eta.v)
    ka <- exp(tka + eta.ka)
    d/dt(depot) <- -ka * depot
    d/dt(central) <- ka * depot - cl / v * central
    cp <- central / v
    cp ~ prop(prop.sd)
  })
}`;

/** Table 3's Regimens, in its order. */
const REGIMENS = [
  [450, 6],
  [600, 8],
  [600, 6],
  [750, 8],
  [750, 6],
  [900, 8],
  [900, 6],
] as const;

const MICS = [0.5, 0.25, 0.125, 0.0625, 0.03125];

/** Table 3: per Regimen, the trough's median and 90% interval (mg/L). */
const TROUGH = [
  [1.73, 0.42, 4.1],
  [1.31, 0.21, 4.67],
  [2.1, 0.41, 5.51],
  [1.51, 0.19, 4.92],
  [2.81, 0.63, 6.73],
  [1.92, 0.31, 5.89],
  [3.38, 0.71, 8.55],
];

/** Table 3: per Regimen, the PTA (%) of a trough ≥ 2 × MIC at each of MICS. */
const PTA_2 = [
  [75, 93, 97, 99, 100],
  [64, 86, 93, 97, 99],
  [81, 94, 97, 99, 100],
  [70, 85, 93, 97, 98],
  [89, 97, 99, 100, 100],
  [76, 91, 97, 99, 99],
  [92, 98, 99, 100, 100],
];

/** Table 3: per Regimen, the PTA (%) of a trough ≥ 8 × MIC at each of MICS. */
const PTA_8 = [
  [6, 39, 75, 93, 97],
  [8, 30, 64, 86, 93],
  [16, 53, 81, 94, 97],
  [9, 37, 70, 85, 93],
  [29, 68, 89, 97, 99],
  [15, 48, 76, 91, 97],
  [38, 74, 92, 98, 99],
];

const PTA_TOLERANCE = 0.06;
const MEDIAN_TOLERANCE = 0.08;
const INTERVAL_TOLERANCE = 0.35;

describe.runIf(inject("fitAvailable"))("reproducing a published PTA analysis", () => {
  let runner: ToolRunner;
  let project: Project;
  let simulation: RunRecord;
  const output = () => simulation.output as SimulateRegimenOutput;

  beforeAll(async () => {
    const cache = await mkdtemp(join(tmpdir(), "pkh-model-cache-"));
    runner = createRunner({ r: { env: { ...process.env, PKH_MODEL_CACHE: cache } } });
    project = await initProject(await mkdtemp(join(tmpdir(), "pkh-reference-")));
    // Any oral Dataset in mg, mg/L and h will do: every parameter is fixed.
    const imported = await runner.run(project, "import-dataset", {
      file: await simulate(ORAL),
      origin: "simulated",
      units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
      route: "extravascular",
    });
    expect(imported.status, imported.error?.message).toBe("succeeded");
    const fit = await runner.run(project, "fit-custom-model", {
      model: CLINDAMYCIN,
      label: "clindamycin",
    });
    expect(fit.status, fit.error?.message).toBe("succeeded");
    const ratio = (name: string, minimumRatio: number) => ({
      name,
      metric: "cmin-mic",
      mics: MICS.map((value) => ({ value, unit: "mg/L" })),
      minimumRatio,
    });
    simulation = await runner.run(project, "simulate-regimen", {
      model: fit.id,
      regimens: REGIMENS.map(([dose, interval]) => ({
        name: `q${String(interval)}h-${String(dose)}mg`,
        dose: { value: dose, unit: "mg" },
        interval: { value: interval, unit: "h" },
      })),
      // Steady state: the half-life is about three hours.
      duration: { value: 3, unit: "d" },
      targets: [ratio("trough-2mic", 2), ratio("trough-8mic", 8)],
      population: { subjects: 10_000 },
    });
    expect(simulation.status, simulation.error?.message).toBe("succeeded");
  }, 600_000);

  afterAll(async () => {
    await runner.close();
  });

  test("gives the published trough concentrations", () => {
    output().regimens.forEach((regimen, k) => {
      const exposure = regimen.targets[0]?.exposure;
      const [median = 0, p5 = 0, p95 = 0] = TROUGH[k] ?? [];
      expect(exposure).toMatchObject({ metric: "Cmin", unit: "mg/L" });
      for (const [simulated, published, tolerance] of [
        [exposure?.p50, median, MEDIAN_TOLERANCE],
        [exposure?.p5, p5, INTERVAL_TOLERANCE],
        [exposure?.p95, p95, INTERVAL_TOLERANCE],
      ] as const) {
        expect(Math.abs((simulated ?? 0) / published - 1), regimen.name).toBeLessThan(tolerance);
      }
    });
  });

  test("gives the published probabilities of target attainment", () => {
    output().regimens.forEach((regimen, k) => {
      for (const [target, published] of [
        [regimen.targets[0], PTA_2[k]],
        [regimen.targets[1], PTA_8[k]],
      ] as const) {
        target?.attainment.forEach((attained, i) => {
          const expected = (published?.[i] ?? Number.NaN) / 100;
          expect(
            Math.abs(attained.probability - expected),
            `${regimen.name} ${target.name} MIC ${String(attained.mic?.value)}`,
          ).toBeLessThanOrEqual(PTA_TOLERANCE);
        });
      }
    });
  });
});
