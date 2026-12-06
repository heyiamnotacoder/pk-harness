// Validation arm 1, steady state: the nca Tool with a dosing interval (tau),
// through the Tool runner with real R, against closed forms on a simulated
// one-compartment profile and hand sums on small integer profiles.
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import { createRunner, type Project, type ToolRunner } from "@pkh/core";
import {
  EXACT,
  projectWith,
  relative,
  runNca,
  subjectOf,
  writeDataset,
  type SteadyStateNca,
  type Subject,
} from "./nca-fixtures.ts";

let runner: ToolRunner;
beforeAll(() => {
  runner = createRunner();
});
afterAll(async () => {
  await runner.close();
});

async function nca(project: Project, input: object): Promise<SteadyStateNca> {
  const output = await runNca(runner, project, input);
  if (output.regimen !== "steady-state") throw new Error("Expected steady-state results.");
  return output;
}

const projectOf = async (subjects: readonly Subject[]) =>
  projectWith(runner, await writeDataset(subjects));

/**
 * One-compartment IV bolus at steady state, 100 mg every 12 h, V = 20 L,
 * t½ = 4 h: over the last interval C(t) = Dose/V · e^(−k·t) / (1 − e^(−k·τ)).
 * The log-down trapezoids, the C0 back-extrapolation and the λz fit are exact
 * on a mono-exponential decline, so AUCτ = Dose/CL and every derived
 * parameter has a closed form. The sample at the last dose time is the
 * pre-dose trough: at steady state it is not taken as C0.
 */
describe.runIf(inject("rAvailable"))("one-compartment IV bolus at steady state, analytical", () => {
  const dose = 100;
  const tau = 12;
  const volume = 20;
  const k = Math.LN2 / 4;
  const steady = (t: number) => ((dose / volume) * Math.exp(-k * t)) / (1 - Math.exp(-k * tau));
  const lastDose = 36;
  const times = [0.5, 1, 2, 4, 6, 8, 12];
  let project: Project;

  beforeAll(async () => {
    project = await projectOf([
      {
        id: 1,
        dose,
        doseTimes: [0, 12, 24, lastDose],
        samples: [
          // Samples after the first dose belong to another interval and are ignored.
          [1, 3],
          [2, 2.5],
          [lastDose, steady(tau)],
          ...times.map((t) => [lastDose + t, steady(t)] as const),
        ],
      },
    ]);
  });

  test("every parameter matches its closed form, with derived units", async () => {
    const output = await nca(project, { route: "iv-bolus", tau });
    expect(output).toMatchObject({ regimen: "steady-state", tau, route: "iv-bolus" });
    expect(output.labels).toEqual({ cl: "CLss", vz: "Vz" });
    expect(output.units).toEqual({
      cmax: "mg/L",
      tmax: "h",
      cmin: "mg/L",
      ctau: "mg/L",
      auctau: "h*mg/L",
      cavg: "mg/L",
      fluctuation: "%",
      swing: "%",
      halfLife: "h",
      lambdaZ: "1/h",
      accumulationIndex: "1",
      cl: "L/h",
      vz: "L",
    });
    const s = subjectOf(output, 1);
    const cmax = steady(0.5);
    const cmin = steady(tau);
    const auctau = dose / (k * volume);
    const cavg = auctau / tau;
    expect(relative(s.auctau, auctau)).toBeLessThan(EXACT);
    expect(relative(s.cavg, cavg)).toBeLessThan(EXACT);
    expect(relative(s.cmax, cmax)).toBeLessThan(EXACT);
    expect(s.tmax).toBe(0.5);
    expect(relative(s.cmin, cmin)).toBeLessThan(EXACT);
    expect(relative(s.ctau, cmin)).toBeLessThan(EXACT);
    expect(relative(s.fluctuation, (100 * (cmax - cmin)) / cavg)).toBeLessThan(EXACT);
    expect(relative(s.swing, (100 * (cmax - cmin)) / cmin)).toBeLessThan(EXACT);
    expect(relative(s.lambdaZ, k)).toBeLessThan(EXACT);
    expect(relative(s.halfLife, 4)).toBeLessThan(EXACT);
    // 1 / (1 − e^(−k·τ)) with τ three half-lives: 1 / (1 − 1/8).
    expect(relative(s.accumulationIndex, 8 / 7)).toBeLessThan(EXACT);
    expect(relative(s.cl, k * volume)).toBeLessThan(EXACT);
    expect(relative(s.vz, volume)).toBeLessThan(EXACT);
    expect(s.flags).toEqual([]);
    expect(relative(output.summary.auctau.mean, auctau)).toBeLessThan(EXACT);
    expect(output.summary.auctau.n).toBe(1);
  });
});

/**
 * One-compartment oral absorption at steady state, 100 mg every 24 h with
 * ka = 3/h, k = 0.1/h, V/F = 10 L: over the last interval C(t) =
 * Dose·ka/(V/F·(ka − k)) · (e^(−k·t)/(1 − e^(−k·τ)) − e^(−ka·t)/(1 − e^(−ka·τ))),
 * so AUCτ = Dose/(CL/F) = 100 h·mg/L. The linear-up/log-down trapezoids are not
 * exact while absorption shapes the curve; on this design they, and λz fitted
 * where e^(−ka·t) is not quite negligible, are within 0.5%.
 */
describe.runIf(inject("rAvailable"))("oral absorption at steady state, analytical", () => {
  const ka = 3;
  const k = 0.1;
  const tau = 24;
  const steady = (t: number) =>
    ((100 * ka) / (10 * (ka - k))) *
    (Math.exp(-k * t) / (1 - Math.exp(-k * tau)) - Math.exp(-ka * t) / (1 - Math.exp(-ka * tau)));
  const times = [0, 0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 20, 24];
  const APPROXIMATE = 5e-3;

  test("AUCτ, CLss/F, λz and the accumulation index within 0.5% of the closed form", async () => {
    const project = await projectOf([
      {
        id: 1,
        dose: 100,
        doseTimes: [0, 24, 48, 72],
        samples: times.map((t) => [72 + t, steady(t)] as const),
      },
    ]);
    const s = subjectOf(await nca(project, { tau }), 1);
    expect(relative(s.auctau, 100)).toBeLessThan(APPROXIMATE);
    expect(relative(s.cavg, 100 / tau)).toBeLessThan(APPROXIMATE);
    expect(relative(s.cl, 1)).toBeLessThan(APPROXIMATE);
    expect(relative(s.lambdaZ, k)).toBeLessThan(APPROXIMATE);
    expect(relative(s.vz, 10)).toBeLessThan(APPROXIMATE);
    expect(relative(s.accumulationIndex, 1 / (1 - Math.exp(-k * tau)))).toBeLessThan(APPROXIMATE);
    // Observed values are exact.
    expect(relative(s.cmin, steady(0))).toBeLessThan(EXACT);
    expect(relative(s.ctau, steady(tau))).toBeLessThan(EXACT);
    const sampled = times.map(steady);
    expect(relative(s.cmax, Math.max(...sampled))).toBeLessThan(EXACT);
  });
});

/**
 * Hand sums on NonCompart's steady-state fixture (tests/Test-SS.R in
 * NonCompart 0.8.5, CRAN): 100 mg every 12 h, with samples 0, 1, 2, 4, 8 and
 * 12 h after the last dose of 2, 6, 10, 8, 4 and 2 mg/L. With the linear
 * trapezoidal rule AUCτ = 4 + 8 + 18 + 24 + 12 = 66, and the terminal points
 * 8, 4 and 2 halve every 4 h, so λz = ln2/4.
 */
describe.runIf(inject("rAvailable"))("extravascular steady state, hand sums", () => {
  const times = [0, 1, 2, 4, 8, 12];
  const concentrations = [2, 6, 10, 8, 4, 2];
  const lambdaZ = Math.LN2 / 4;
  const lastDose = 24;
  const samples = (offset: number, extra: readonly (readonly [number, number])[] = []) => [
    ...times.map((t, i) => [offset + t, concentrations[i] ?? Number.NaN] as const),
    ...extra.map(([t, c]) => [offset + t, c] as const),
  ];
  let project: Project;

  beforeAll(async () => {
    project = await projectOf([
      // Three doses, or only the last one recorded: the same interval.
      { id: 1, dose: 100, doseTimes: [0, 12, lastDose], samples: samples(lastDose) },
      { id: 2, dose: 100, samples: samples(0) },
    ]);
  });

  test("AUCτ, Cavg, CLss/F and Vz/F with tau at the last sample", async () => {
    const output = await nca(project, { tau: 12, aucMethod: "linear" });
    expect(output.labels).toEqual({ cl: "CLss/F", vz: "Vz/F" });
    for (const id of [1, 2]) {
      const s = subjectOf(output, id);
      expect(relative(s.auctau, 66)).toBeLessThan(EXACT);
      expect(relative(s.cavg, 5.5)).toBeLessThan(EXACT);
      expect(s).toMatchObject({ cmax: 10, tmax: 2, cmin: 2, ctau: 2 });
      expect(relative(s.fluctuation, (100 * 8) / 5.5)).toBeLessThan(EXACT);
      expect(relative(s.swing, 400)).toBeLessThan(EXACT);
      expect(relative(s.lambdaZ, lambdaZ)).toBeLessThan(EXACT);
      expect(relative(s.cl, 100 / 66)).toBeLessThan(EXACT);
      expect(relative(s.vz, 100 / 66 / lambdaZ)).toBeLessThan(EXACT);
      // The fit spans 8 h, two half-lives: on PKNCA's limit, so rounding may flag it.
      expect(s.flags.filter((flag) => flag !== "span-ratio-short")).toEqual([]);
    }
  });

  test("tau between samples interpolates; tau beyond the last sample extrapolates with λz", async () => {
    // C(10) = 3 by linear interpolation: AUCτ = 4 + 8 + 18 + 24 + (4 + 3)/2 · 2 = 61.
    const between = subjectOf(await nca(project, { tau: 10, aucMethod: "linear" }), 1);
    expect(relative(between.auctau, 61)).toBeLessThan(EXACT);
    expect(relative(between.ctau, 3)).toBeLessThan(EXACT);
    expect(relative(between.cavg, 6.1)).toBeLessThan(EXACT);
    expect(between.flags).not.toContain("auctau-extrapolated");
    // From 12 to 16 h the curve is C(12) · e^(−λz·(t − 12)), from 2 down to 1 mg/L.
    const beyond = subjectOf(await nca(project, { tau: 16, aucMethod: "linear" }), 1);
    expect(relative(beyond.auctau, 66 + 1 / lambdaZ)).toBeLessThan(EXACT);
    expect(relative(beyond.ctau, 1)).toBeLessThan(EXACT);
    expect(beyond.flags).toContain("auctau-extrapolated");
  });

  test("without a sample at the dose time, the interval starts from the lowest concentration within it", async () => {
    const withoutPredose = await projectOf([
      {
        id: 1,
        dose: 100,
        doseTimes: [0, 12, lastDose],
        // A lower concentration after tau does not count.
        samples: samples(lastDose, [[16, 1]]).filter(([t]) => t !== lastDose),
      },
    ]);
    const s = subjectOf(await nca(withoutPredose, { tau: 12, aucMethod: "linear" }), 1);
    expect(relative(s.auctau, 66)).toBeLessThan(EXACT);
    expect(s.cmin).toBe(2);
  });

  test("Cmax and Tmax come from within the interval", async () => {
    const later = await projectOf([
      { id: 1, dose: 100, doseTimes: [0, 12, lastDose], samples: samples(lastDose, [[16, 20]]) },
    ]);
    const s = subjectOf(await nca(later, { tau: 12, aucMethod: "linear" }), 1);
    expect(s).toMatchObject({ cmax: 10, tmax: 2 });
    expect(relative(s.auctau, 66)).toBeLessThan(EXACT);
  });

  test("λz points the user chooses are times after the last dose", async () => {
    const output = await nca(project, {
      tau: 12,
      aucMethod: "linear",
      lambdaZPoints: [{ id: 1, times: [4, 8, 12] }],
    });
    const s = subjectOf(output, 1);
    expect(s.lambdaZFit).toMatchObject({
      selection: "user",
      points: 3,
      firstTime: 4,
      lastTime: 12,
    });
    expect(relative(s.lambdaZ, lambdaZ)).toBeLessThan(EXACT);
  });

  test("a subject whose concentrations in the interval are all zero gets zero areas", async () => {
    const zeros = await projectOf([
      { id: 1, dose: 100, doseTimes: [0, 12], samples: [12, 18, 24].map((t) => [t, 0] as const) },
    ]);
    const s = subjectOf(await nca(zeros, { tau: 12 }), 1);
    expect(s).toMatchObject({ auctau: 0, cavg: 0, ctau: 0, cmax: 0, lambdaZ: null });
    expect(s.flags).toEqual(["lambda-z-not-estimated"]);
  });

  test("a subject without concentrations in the interval fails the Run", async () => {
    // A pre-dose sample at the last dose time alone describes no interval.
    const empty = await projectOf([
      {
        id: 1,
        dose: 100,
        doseTimes: [0, 12],
        samples: [
          [1, 5],
          [2, 4],
          [4, 3],
          [12, 2],
        ],
      },
    ]);
    const run = await runner.run(empty, "nca", { tau: 12 });
    expect(run.status).toBe("failed");
    expect(run.error?.message).toMatch(
      /Subject 1 has no concentrations within tau after its last dose/,
    );
  });
});

/**
 * Hand sums on NonCompart's steady-state infusion fixture (tests/Test-SS.R):
 * a 1 h infusion every 12 h, samples 0, 0.5, 1, 2, 4, 8 and 12 h after the
 * dose of 1, 6, 8, 7, 5, 3 and 1.5 mg/L, linear trapezoidal rule.
 */
describe.runIf(inject("rAvailable"))("IV infusion at steady state, hand sums", () => {
  const times = [0, 0.5, 1, 2, 4, 8, 12];
  const concentrations = [1, 6, 8, 7, 5, 3, 1.5];
  const trapezoids = times
    .slice(1)
    .reduce(
      (sum, t, i) =>
        sum +
        ((t - (times[i] ?? 0)) * ((concentrations[i] ?? 0) + (concentrations[i + 1] ?? 0))) / 2,
      0,
    );
  const input = { route: "iv-infusion", infusionDuration: 1, tau: 12, aucMethod: "linear" };

  test("AUCτ is the trapezoid sum, CLss is not divided by F, and the observed values come from the interval", async () => {
    const project = await projectOf([
      {
        id: 1,
        dose: 100,
        doseTimes: [0, 12, 24],
        samples: times.map((t, i) => [24 + t, concentrations[i] ?? Number.NaN]),
      },
    ]);
    const output = await nca(project, input);
    expect(output.labels).toEqual({ cl: "CLss", vz: "Vz" });
    expect(output.infusionDuration).toBe(1);
    const s = subjectOf(output, 1);
    const cavg = trapezoids / 12;
    expect(relative(s.auctau, trapezoids)).toBeLessThan(EXACT);
    expect(relative(s.cl, 100 / trapezoids)).toBeLessThan(EXACT);
    expect(relative(s.cavg, cavg)).toBeLessThan(EXACT);
    expect(s).toMatchObject({ cmax: 8, tmax: 1, cmin: 1, ctau: 1.5 });
    expect(relative(s.fluctuation, (100 * 7) / cavg)).toBeLessThan(EXACT);
    expect(relative(s.swing, 700)).toBeLessThan(EXACT);
    // λz, and the parameters that need it, follow from the fit PKNCA reports.
    const lambdaZ = s.lambdaZ ?? Number.NaN;
    expect(relative(s.halfLife, Math.LN2 / lambdaZ)).toBeLessThan(EXACT);
    expect(relative(s.accumulationIndex, 1 / (1 - Math.exp(-lambdaZ * 12)))).toBeLessThan(EXACT);
    expect(relative(s.vz, 100 / trapezoids / lambdaZ)).toBeLessThan(EXACT);
  });

  test("without a sample at the dose time, the lowest concentration within tau starts the curve", async () => {
    const project = await projectOf([
      {
        id: 1,
        dose: 100,
        samples: times.slice(1).map((t, i) => [t, concentrations[i + 1] ?? Number.NaN]),
      },
    ]);
    const s = subjectOf(await nca(project, input), 1);
    // The first segment runs from 1.5 mg/L (at 12 h) instead of 1 mg/L.
    expect(
      relative(s.auctau, trapezoids - ((1 + 6) / 2) * 0.5 + ((1.5 + 6) / 2) * 0.5),
    ).toBeLessThan(EXACT);
  });

  test("the infusion cannot outlast the dosing interval", async () => {
    const project = await projectOf([
      {
        id: 1,
        dose: 100,
        samples: [
          [1, 5],
          [2, 4],
          [4, 3],
        ],
      },
    ]);
    const run = await runner.run(project, "nca", { ...input, infusionDuration: 13 });
    expect(run.error?.message).toMatch(/infusion.*tau/i);
  });

  test("durations from the Dataset's DUR column are read for the last dose, and checked against tau", async () => {
    const subject = (duration: number | readonly number[]) => ({
      id: 1,
      dose: 100,
      doseTimes: [0, 12, 24],
      duration,
      samples: times.map((t, i) => [24 + t, concentrations[i] ?? Number.NaN] as const),
    });
    const fromDur = { route: "iv-infusion", tau: 12, aucMethod: "linear" };
    const project = await projectWith(runner, await writeDataset([subject([2, 2, 1])]), {
      route: "iv-infusion",
    });
    const output = await nca(project, fromDur);
    expect(output.infusionDuration).toBe(1);
    expect(subjectOf(output, 1).infusionDuration).toBe(1);
    const long = await projectWith(runner, await writeDataset([subject(13)]), {
      route: "iv-infusion",
    });
    expect((await runner.run(long, "nca", fromDur)).error?.message).toMatch(/infusion.*tau/i);
  });
});
