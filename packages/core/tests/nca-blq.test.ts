// Validation arm 1, BLQ rules: the nca Tool on records below the limit of
// quantification (BLQ), through the Tool runner with real R, against
// NonCompart's analytic BLQ reference and hand sums for each named rule.
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import { createRunner, type Project, type ToolRunner } from "@pkh/core";
import {
  EXACT,
  projectWith,
  readReference,
  relative,
  runNca,
  subjectOf,
  writeDataset,
  type SingleDoseNca,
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

const projectOf = async (subjects: readonly Subject[]) =>
  projectWith(runner, await writeDataset(subjects));

const RULES = ["zero-then-missing", "zero-then-lloq-half", "all-zero", "all-missing"] as const;
type Rule = (typeof RULES)[number];

/** "<1": below the limit of quantification, with the limit 1 mg/L stated. */
const BLQ = "<1";

/**
 * Subject 1 is NonCompart 0.8.5's analytic BLQ fixture (.oqFixtureBLQ in
 * R/OQNCA.R), 100 mg extravascular: a BLQ sample at the dose time, Cmax 12 at
 * 2 h, a terminal phase 16·2^(−t/8) at 4, 16 and 24 h with a BLQ sample
 * embedded at 8 h, and BLQ samples trailing at 36 and 48 h. Subject 2 puts a
 * BLQ sample after the dose time and before the first measurable one, then
 * halves every 2 h from Cmax, with a BLQ sample trailing at 12 h.
 */
const c4 = 16 / Math.SQRT2;
const k1 = Math.LN2 / 8;
const k2 = Math.LN2 / 2;
const singleDose: readonly Subject[] = [
  {
    id: 1,
    dose: 100,
    samples: [
      [0, BLQ],
      [1, 5],
      [2, 12],
      [4, c4],
      [8, BLQ],
      [16, 4],
      [24, 2],
      [36, BLQ],
      [48, BLQ],
    ],
  },
  {
    id: 2,
    dose: 100,
    samples: [
      [0.5, BLQ],
      [1, 4],
      [2, 8],
      [4, 4],
      [6, 2],
      [8, 1],
      [12, BLQ],
    ],
  },
];

/**
 * Linear-trapezoidal AUClast and the Clast AUCinf extrapolates from, by rule,
 * summed by hand. The terminal phase is fitted on measurable concentrations
 * only, so λz is the same under every rule.
 */
const singleDoseExpected: Record<Rule, Record<1 | 2, { auclast: number; clast: number }>> = {
  // Subject 1: 0→1 2.5, 1→2 8.5, 2→4 12 + c4, 4→16 6·(c4 + 4), 16→24 24.
  // Subject 2: 0.5→1 1, 1→2 6, 2→4 12, 4→6 6, 6→8 3.
  "zero-then-missing": { 1: { auclast: 71 + 7 * c4, clast: 2 }, 2: { auclast: 28, clast: 1 } },
  // Subject 1: 0→2 11, 2→4 12 + c4, 4→8 2·(c4 + 0.5), 8→16 18, 16→24 24, 24→36 15, 36→48 6.
  // Subject 2: as zero-then-missing, then 8→12 3.
  "zero-then-lloq-half": {
    1: { auclast: 87 + 3 * c4, clast: 0.5 },
    2: { auclast: 31, clast: 0.5 },
  },
  // Subject 1: 0→2 11, 2→4 12 + c4, 4→8 2·c4, 8→16 16, 16→24 24 (NonCompart's reference).
  "all-zero": { 1: { auclast: 63 + 3 * c4, clast: 2 }, 2: { auclast: 28, clast: 1 } },
  // Without a sample at the dose time the curve starts from zero there, so
  // subject 1 is as zero-then-missing; subject 2: 0→1 2, then as before.
  "all-missing": { 1: { auclast: 71 + 7 * c4, clast: 2 }, 2: { auclast: 29, clast: 1 } },
};

describe.runIf(inject("rAvailable"))("BLQ rules after a single dose", () => {
  let project: Project;
  beforeAll(async () => {
    project = await projectOf(singleDose);
  });

  async function nca(blqRule: Rule): Promise<SingleDoseNca> {
    const output = await runNca(runner, project, { aucMethod: "linear", blqRule });
    if (output.regimen !== "single-dose") throw new Error("Expected single-dose results.");
    return output;
  }

  test("NCA refuses BLQ records until the user names a rule", async () => {
    const run = await runner.run(project, "nca", {});
    expect(run.status).toBe("failed");
    expect(run.summary).toMatch(
      /^The Dataset has 6 records below the limit of quantification\. Choose how NCA handles them with blqRule: zero-then-missing \(/,
    );
  });

  test("all-zero reproduces NonCompart's analytic BLQ reference", async () => {
    const [reference] = await readReference("noncompart-blq-extravascular-linear.csv");
    if (reference === undefined) throw new Error("Empty reference table.");
    const s = subjectOf(await nca("all-zero"), 1);
    expect(s.cmax).toBe(reference.Cmax);
    expect(s.tmax).toBe(reference.Tmax);
    expect(s.lambdaZFit).toMatchObject({
      points: reference.No_points_lambda_z,
      firstTime: reference.Lambda_z_lower,
      lastTime: reference.Lambda_z_upper,
    });
    const compared = {
      lambdaZ: "Lambda_z",
      halfLife: "HL_Lambda_z",
      auclast: "AUClast",
      aucinf: "AUCINF_obs",
      aucPctExtrap: "AUC_.Extrap_obs",
      cl: "Cl_F_obs",
      vz: "Vz_F_obs",
    } as const;
    for (const [parameter, column] of Object.entries(compared)) {
      expect(
        relative(s[parameter as keyof typeof compared], reference[column] ?? Number.NaN),
        parameter,
      ).toBeLessThan(EXACT);
    }
  });

  test.each(RULES)("%s: hand sums, recorded in the Run", async (rule) => {
    const output = await nca(rule);
    expect(output.blqRule?.name).toBe(rule);
    for (const [id, lambdaZ, cmax, tmax] of [
      [1, k1, 12, 2],
      [2, k2, 8, 2],
    ] as const) {
      const s = subjectOf(output, id);
      const { auclast, clast } = singleDoseExpected[rule][id];
      const aucinf = auclast + clast / lambdaZ;
      expect(s).toMatchObject({ cmax, tmax });
      expect(s.lambdaZFit.points, `subject ${String(id)}`).toBe(3);
      expect(relative(s.lambdaZ, lambdaZ)).toBeLessThan(EXACT);
      expect(relative(s.auclast, auclast), `subject ${String(id)} AUClast`).toBeLessThan(EXACT);
      expect(relative(s.aucinf, aucinf), `subject ${String(id)} AUCinf`).toBeLessThan(EXACT);
      expect(relative(s.cl, 100 / aucinf)).toBeLessThan(EXACT);
    }
  });

  test("the rule is recorded with what it does in each position", async () => {
    const run = await runner.run(project, "nca", { blqRule: "zero-then-missing" });
    expect(run.output).toMatchObject({
      blqRule: {
        name: "zero-then-missing",
        leading: "zero",
        embedded: "missing",
        trailing: "missing",
      },
    });
    expect(run.summary).toMatch(/BLQ zero-then-missing/);
  });

  test("user-chosen λz points cannot be BLQ samples", async () => {
    const run = await runner.run(project, "nca", {
      blqRule: "zero-then-lloq-half",
      lambdaZPoints: [{ id: 2, times: [6, 8, 12] }],
    });
    expect(run.status).toBe("failed");
    expect(run.summary).toContain(
      "Subject 2 has no measurable concentration at time 12 after the dose.",
    );
  });
});

describe.runIf(inject("rAvailable"))("BLQ positions and limits", () => {
  test("positions count from the dose: a measurable pre-dose level does not start the profile", async () => {
    // Dose at 2 h after a pre-dose level of 0.5; the BLQ at 2.5 h is leading, so
    // zero-then-missing makes it 0: 2→2.5 0, 2.5→3 1, 3→4 6, 4→6 12, 6→8 6, 8→10 3.
    const project = await projectOf([
      {
        id: 1,
        dose: 100,
        doseTimes: [2],
        samples: [
          [0, 0.5],
          [2.5, BLQ],
          [3, 4],
          [4, 8],
          [6, 4],
          [8, 2],
          [10, 1],
        ],
      },
    ]);
    const output = await runNca(runner, project, {
      aucMethod: "linear",
      blqRule: "zero-then-missing",
    });
    if (output.regimen !== "single-dose") throw new Error("Expected single-dose results.");
    expect(relative(subjectOf(output, 1).auclast, 28)).toBeLessThan(EXACT);
  });

  test("LLOQ/2 needs the limit; the other rules do not", async () => {
    const project = await projectOf([
      {
        id: 1,
        dose: 100,
        samples: [
          [1, 4],
          [2, 8],
          [4, 4],
          [6, 2],
          [8, 1],
          [12, "BLQ"],
        ],
      },
    ]);
    const lloqHalf = await runner.run(project, "nca", { blqRule: "zero-then-lloq-half" });
    expect(lloqHalf.status).toBe("failed");
    expect(lloqHalf.summary).toContain(
      "Subject 1 has a record below the limit of quantification without its limit (LLOQ)",
    );
    const missing = await runNca(runner, project, { blqRule: "zero-then-missing" });
    expect(missing.blqRule?.name).toBe("zero-then-missing");
  });

  test("a Dataset without BLQ records needs no rule and records none", async () => {
    const project = await projectOf([
      { id: 1, dose: 100, samples: singleDose[1]?.samples.slice(1, 6) ?? [] },
    ]);
    const output = await runNca(runner, project, {});
    expect(output.blqRule).toBeNull();
  });
});

/**
 * At steady state: 100 mg every 12 h, last dose at 24 h, samples after it of
 * BLQ (the pre-dose trough), 12, 8, 4, BLQ, 1 and BLQ mg/L at 0, 1, 2, 4, 6, 8
 * and 12 h. The terminal phase 8, 4, 1 at 2, 4 and 8 h halves every 2 h.
 */
describe.runIf(inject("rAvailable"))("BLQ rules at steady state", () => {
  let project: Project;
  const lastDose = 24;
  beforeAll(async () => {
    project = await projectOf([
      {
        id: 1,
        dose: 100,
        doseTimes: [0, 12, lastDose],
        samples: (
          [
            [0, BLQ],
            [1, 12],
            [2, 8],
            [4, 4],
            [6, BLQ],
            [8, 1],
            [12, BLQ],
          ] as const
        ).map(([t, c]) => [lastDose + t, c] as const),
      },
    ]);
  });

  async function nca(blqRule: Rule, tau = 12): Promise<SteadyStateNca> {
    const output = await runNca(runner, project, { aucMethod: "linear", blqRule, tau });
    if (output.regimen !== "steady-state") throw new Error("Expected steady-state results.");
    return output;
  }

  // Past the last measurable concentration (8 h, 1 mg/L) without a later
  // sample, the curve follows λz: C(12) = 1/4, and 8→12 adds (1 − 1/4)/λz.
  const extrapolated = 0.75 / k2;
  const expected: Record<
    Rule,
    { auctau: number; cmin: number; ctau: number; flags: readonly string[] }
  > = {
    // 0→1 6, 1→2 10, 2→4 12, 4→8 10, then extrapolated.
    "zero-then-missing": {
      auctau: 38 + extrapolated,
      cmin: 0,
      ctau: 0.25,
      flags: ["auctau-extrapolated"],
    },
    // 0→1 6, 1→2 10, 2→4 12, 4→6 4.5, 6→8 1.5, 8→12 3.
    "zero-then-lloq-half": { auctau: 37, cmin: 0, ctau: 0.5, flags: [] },
    // 0→1 6, 1→2 10, 2→4 12, 4→6 4, 6→8 1, 8→12 2: the curve reaches zero at tau.
    "all-zero": { auctau: 35, cmin: 0, ctau: 0, flags: [] },
    // No dose-time sample: the curve starts from Cmin, 1. 0→1 6.5, then as zero-then-missing.
    "all-missing": {
      auctau: 38.5 + extrapolated,
      cmin: 1,
      ctau: 0.25,
      flags: ["auctau-extrapolated"],
    },
  };

  test.each(RULES)("%s: hand sums, recorded in the Run", async (rule) => {
    const output = await nca(rule);
    expect(output.blqRule?.name).toBe(rule);
    const s = subjectOf(output, 1);
    const { auctau, cmin, ctau, flags } = expected[rule];
    expect(s).toMatchObject({ cmax: 12, tmax: 1 });
    expect(relative(s.lambdaZ, k2)).toBeLessThan(EXACT);
    expect(s.lambdaZFit.points).toBe(3);
    expect(relative(s.auctau, auctau), "AUCτ").toBeLessThan(EXACT);
    expect(s.cmin).toBe(cmin);
    expect(Math.abs((s.ctau ?? Number.NaN) - ctau), "Cτ").toBeLessThan(EXACT);
    expect(relative(s.cl, 100 / auctau)).toBeLessThan(EXACT);
    expect(s.flags.filter((flag) => flag !== "span-ratio-short")).toEqual(flags);
  });

  test("a curve that reaches zero after tau falls linearly to it, without λz", async () => {
    // all-zero with tau 10: C(10) = 1/2 between 1 at 8 h and 0 at 12 h, and 8→10 adds 1.5.
    const s = subjectOf(await nca("all-zero", 10), 1);
    expect(relative(s.ctau, 0.5)).toBeLessThan(EXACT);
    expect(relative(s.auctau, 34.5)).toBeLessThan(EXACT);
    expect(s.flags.filter((flag) => flag !== "span-ratio-short")).toEqual([]);
  });
});
