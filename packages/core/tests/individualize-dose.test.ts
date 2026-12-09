// The individualize-dose Tool through the Tool runner (M5-2, D39, D43), on a
// fixture library whose one-compartment Model has closed forms: at steady
// state AUC24 = daily dose / CL, so the a priori Dosing Range is the target
// × CL per day on the dose grid, and the MAP η is the minimum of a
// hand-coded objective. Missing inputs are refused before R runs.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  type IndividualizeDoseOutput,
  type Project,
  type ToolRunner,
} from "@pkh/core";

const drug = {
  format: 1,
  drug: "testmycin",
  name: "Testmycin",
  route: "iv-infusion",
  targets: [
    {
      target: {
        name: "auc24",
        metric: "auc",
        window: "last-24h",
        minimum: { value: 400, unit: "mg*h/L" },
        maximum: { value: 600, unit: "mg*h/L" },
      },
      source: { citation: "A guideline, 2020." },
    },
  ],
  regimens: {
    intervals: [
      { value: 12, unit: "h" },
      { value: 24, unit: "h" },
    ],
    doseStep: { value: 250, unit: "mg" },
    minimumDose: { value: 250, unit: "mg" },
    maximumDose: { value: 3000, unit: "mg" },
    infusion: {
      minimumDuration: { value: 1, unit: "h" },
      maximumRate: { value: 1000, unit: "mg/h" },
    },
    source: { citation: "pk-harness default." },
  },
};

// CL = 4.5 L/h × exp(η) × WT / 70, V = 50 L; AGE / AGE only makes age an input with no default.
const TYPICAL_CL = 4.5;
const V = 50;
const OMEGA = 0.1;
const SIGMA = 2;
const model = {
  format: 1,
  id: "closed-2020",
  drug: "testmycin",
  title: "Testmycin, one compartment",
  source: { citation: "Closed forms.", locations: { model: "here" } },
  population: {
    description: "Adults.",
    excluded: [],
    ranges: [
      {
        of: "weight",
        minimum: 40,
        maximum: 65,
        unit: "kg",
        basis: "range",
        reported: "40–65 kg",
        location: "Table 1",
      },
    ],
  },
  covariates: { WT: { input: "weight", unit: "kg" }, AGE: { input: "age", unit: "y" } },
  defaults: {
    weight: {
      value: { value: 70, unit: "kg" },
      words: "70 kg when weight was not recorded",
      location: "Methods",
    },
  },
  units: { time: "h", concentration: "mg/L", amount: "mg" },
  parameters: {
    cl: { unit: "L/h", description: "clearance" },
    v: { unit: "L", description: "volume of distribution" },
  },
  model: [
    "function() {",
    "  ini({",
    `    tcl <- fix(${String(TYPICAL_CL)})`,
    `    tv <- fix(${String(V)})`,
    `    eta.cl ~ fix(${String(OMEGA)})`,
    `    add.sd <- fix(${String(SIGMA)})`,
    "  })",
    "  model({",
    "    cl <- tcl * exp(eta.cl) * WT / 70 * (AGE / AGE)",
    "    v <- tv",
    "    cp <- linCmt()",
    "    cp ~ add(add.sd)",
    "  })",
    "}",
  ],
  reproduces: [
    {
      kind: "parameter",
      name: "cl",
      at: { covariates: { WT: 70, AGE: 50 } },
      value: TYPICAL_CL,
      unit: "L/h",
      tolerance: 0.001,
      location: "here",
    },
  ],
};

/** Another one-compartment Model, CL = `cl` L/h × WT / 70, for a population of `weights` kg. */
function otherModel(id: string, cl: number, weights: readonly [number, number]) {
  return {
    ...model,
    id,
    title: `Testmycin, CL ${String(cl)} L/h`,
    population: {
      ...model.population,
      ranges: [
        {
          ...model.population.ranges[0],
          minimum: weights[0],
          maximum: weights[1],
          reported: `${String(weights[0])}–${String(weights[1])} kg`,
        },
      ],
    },
    covariates: { WT: { input: "weight", unit: "kg" } },
    defaults: {},
    model: model.model.map((line) =>
      line.replace(/tcl <- fix\(.*\)/, `tcl <- fix(${String(cl)})`).replace(" * (AGE / AGE)", ""),
    ),
    reproduces: [{ ...model.reproduces[0], at: { covariates: { WT: 70 } }, value: cl }],
  };
}

const adult = { age: { value: 50, unit: "y" }, sex: "male" };
const at = (day: number, clock: string) => ({ day, clock });
const infusion = { value: 1, unit: "h" };
// Two 1 g infusions over 1 h, at 08:00 and 20:00, and a trough at 07:54 the next day: 23.9 h.
const doses = [
  { amount: { value: 1000, unit: "mg" }, start: at(1, "08:00"), infusionDuration: infusion },
  { amount: { value: 1000, unit: "mg" }, start: at(1, "20:00"), infusionDuration: infusion },
];
const LEVEL = { time: 23.9, value: 15 };

/** The concentration of 1 h infusions of 1000 mg at 0 and 12 h, at `t`, by the closed form. */
function concentration(t: number, cl: number): number {
  const k = cl / V;
  const rate = 1000;
  return [0, 12].reduce((sum, start) => {
    const since = t - start;
    if (since <= 0) return sum;
    if (since <= 1) return sum + (rate / cl) * (1 - Math.exp(-k * since));
    return sum + (rate / cl) * (1 - Math.exp(-k)) * Math.exp(-k * (since - 1));
  }, 0);
}

/** The MAP objective: residuals over σ², plus η² over ω². */
function objective(eta: number): number {
  const predicted = concentration(LEVEL.time, TYPICAL_CL * Math.exp(eta));
  return (LEVEL.value - predicted) ** 2 / SIGMA ** 2 + eta ** 2 / OMEGA;
}

function goldenSection(f: (x: number) => number, low: number, high: number): number {
  const ratio = (Math.sqrt(5) - 1) / 2;
  let [a, b] = [low, high];
  while (b - a > 1e-9) {
    const c = b - ratio * (b - a);
    const d = a + ratio * (b - a);
    if (f(c) < f(d)) b = d;
    else a = c;
  }
  return (a + b) / 2;
}

async function libraryWith(files: Record<string, unknown>): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "pkh-library-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(folder, path.split("/")[0] ?? ""), { recursive: true });
    await writeFile(join(folder, path), JSON.stringify(content, null, 2));
  }
  return folder;
}

describe("individualize-dose", () => {
  let project: Project;
  let runner: ToolRunner;
  beforeAll(async () => {
    project = await initProject(await mkdtemp(join(tmpdir(), "pkh-dose-")));
    runner = createRunner({
      library: await libraryWith({
        "testmycin/drug.json": drug,
        "testmycin/closed-2020.json": model,
        // At steady state over 24 h, 400–600 mg·h/L needs 2400–3600 mg a day at CL 6 L/h
        // (2500–3000 on the grid), and 3600–5400 mg at CL 9 L/h (none up to 3000 mg).
        "testmycin/fast-2021.json": otherModel("fast-2021", 6, [40, 100]),
        "testmycin/faster-2022.json": otherModel("faster-2022", 9, [80, 120]),
        "testmycin/slow-2019.json": otherModel("slow-2019", 2, [40, 55]),
      }),
    });
  });
  afterAll(async () => {
    await runner.close();
  });

  const dose = (patient: object, more: object = {}) =>
    runner.run(project, "individualize-dose", {
      drug: "testmycin",
      models: ["closed-2020"],
      patient,
      ...more,
    });
  const daily = { intervals: [{ value: 24, unit: "h" }] };
  const weighing = (kg: number) => ({ inputs: { ...adult, weight: { value: kg, unit: "kg" } } });

  test("refuses a missing input the paper gives no default for, before R runs", async () => {
    const done = await dose({ inputs: { sex: "male" } });
    expect(done.status).toBe("failed");
    expect(done.error?.message).toMatch(/closed-2020 needs the patient's age/);
    expect(done.error?.message).not.toMatch(/weight/);
    expect(done.versions.r).toBeNull();
  });

  test.runIf(inject("fitAvailable"))(
    "gives the a priori Dosing Range as target × CL per day, with the default and extrapolation it used",
    { timeout: 120_000 },
    async () => {
      const done = await dose({ inputs: adult });
      expect(done.status, done.error?.message).toBe("succeeded");
      expect(done.summary).toMatch(/^Not for clinical use\. Testmycin, closed-2020, a priori:/);
      expect(done.datasetFingerprint).toBeNull();
      const output = done.output as IndividualizeDoseOutput;
      expect(Object.keys(output)[0]).toBe("label");
      expect(output.label).toBe("Not for clinical use");
      const [result] = output.models;
      expect(result?.approach).toBe("a-priori");
      expect(result?.defaults).toEqual([
        {
          input: "weight",
          value: { value: 70, unit: "kg" },
          words: "70 kg when weight was not recorded",
          location: "Methods",
        },
      ]);
      expect(result?.extrapolation.join()).toMatch(
        /weight 70 kg is above the source population's 65 kg/,
      );
      expect(result?.parameters.find((p) => p.name === "cl")?.typical).toBeCloseTo(TYPICAL_CL, 6);

      // Steady-state AUC24 = daily dose / CL: doses from 400 to 600 × CL per day, on the 250 mg grid.
      for (const interval of result?.intervals ?? []) {
        const perDose = (auc: number) => (auc * TYPICAL_CL * interval.interval.value) / 24;
        const lowest = interval.range[0]?.dose.value ?? Number.NaN;
        const highest = interval.range.at(-1)?.dose.value ?? Number.NaN;
        expect(lowest).toBeGreaterThanOrEqual(perDose(400));
        expect(lowest - 250).toBeLessThan(perDose(400));
        expect(highest).toBeLessThanOrEqual(perDose(600));
        expect(highest + 250).toBeGreaterThan(perDose(600));
        for (const d of interval.range) {
          const auc = d.exposure[0]?.value ?? Number.NaN;
          expect(auc / ((d.dose.value * 24) / interval.interval.value / TYPICAL_CL)).toBeCloseTo(
            1,
            1,
          );
          expect(d.probability).toBeNull();
        }
      }
    },
  );

  test.runIf(inject("fitAvailable"))(
    "estimates η by MAP as a hand-coded objective does, and repeats exactly",
    { timeout: 180_000 },
    async () => {
      const done = await dose(
        {
          inputs: { ...adult, weight: { value: 70, unit: "kg" } },
          doses,
          levels: [{ concentration: { value: LEVEL.value, unit: "mg/L" }, time: at(2, "07:54") }],
        },
        { uncertainty: { samples: 200 }, intervals: [{ value: 12, unit: "h" }] },
      );
      expect(done.status, done.error?.message).toBe("succeeded");
      const [result] = (done.output as IndividualizeDoseOutput).models;
      expect(result?.approach).toBe("bayesian");
      const expected = goldenSection(objective, -3, 3);
      expect(result?.eta?.["eta.cl"]).toBeCloseTo(expected, 3);
      expect(result?.fit[0]?.observed).toBe(LEVEL.value);
      expect(result?.fit[0]?.individual).toBeCloseTo(
        concentration(LEVEL.time, TYPICAL_CL * Math.exp(expected)),
        2,
      );
      expect(result?.extrapolation.length).toBe(1);
      const range = result?.intervals[0]?.range ?? [];
      expect(range.length).toBeGreaterThan(0);
      for (const d of range) expect(d.probability).toEqual(expect.any(Number));

      const rerun = await runner.rerun(project, done.id);
      expect(rerun.matches, JSON.stringify(rerun.differences)).toBe(true);
    },
  );

  test.runIf(inject("fitAvailable"))(
    "censors a level below the limit at it, which raises clearance when the typical prediction is above",
    { timeout: 180_000 },
    async () => {
      // The typical prediction at 23.9 h is about 10 mg/L; below 1 mg/L means faster clearance.
      const done = await dose(
        {
          inputs: { ...adult, weight: { value: 60, unit: "kg" } },
          doses,
          levels: [{ belowLimit: { value: 1, unit: "mg/L" }, time: at(2, "07:54") }],
        },
        { intervals: [{ value: 12, unit: "h" }] },
      );
      expect(done.status, done.error?.message).toBe("succeeded");
      const [result] = (done.output as IndividualizeDoseOutput).models;
      expect(result?.approach).toBe("bayesian");
      expect(result?.fit[0]).toMatchObject({ observed: null, belowLimit: 1 });
      expect(result?.eta?.["eta.cl"]).toBeGreaterThan(0);
    },
  );

  test.runIf(inject("fitAvailable"))(
    "reports the nearest doses when none meets the targets",
    { timeout: 120_000 },
    async () => {
      const done = await dose(
        { inputs: adult },
        {
          intervals: [{ value: 24, unit: "h" }],
          targets: [
            {
              target: {
                name: "narrow",
                metric: "auc",
                window: "last-24h",
                minimum: { value: 600, unit: "mg*h/L" },
                maximum: { value: 601, unit: "mg*h/L" },
              },
              source: { citation: "A protocol." },
            },
          ],
        },
      );
      expect(done.status, done.error?.message).toBe("succeeded");
      const output = done.output as IndividualizeDoseOutput;
      expect(output.targets[0]?.source.citation).toBe("A protocol.");
      const interval = output.models[0]?.intervals[0];
      expect(interval?.range).toEqual([]);
      // 600 × 4.5 = 2700 mg a day lies between 2500 and 2750 mg.
      expect(interval?.nearest?.below?.dose).toEqual({ value: 2500, unit: "mg" });
      expect(interval?.nearest?.above?.dose).toEqual({ value: 2750, unit: "mg" });
      expect(interval?.nearest?.above?.exposure[0]?.status).toBe("above");
    },
  );

  test.runIf(inject("fitAvailable"))(
    "uses by default the Models whose population takes the patient, and gives the doses they agree on",
    { timeout: 180_000 },
    async () => {
      // 60 kg: within closed-2020's 40–65 kg and fast-2021's 40–100 kg, outside faster-2022's
      // 80–120 kg and slow-2019's 40–55 kg.
      const done = await dose(weighing(60), { ...daily, models: undefined });
      expect(done.status, done.error?.message).toBe("succeeded");
      const output = done.output as IndividualizeDoseOutput;
      expect(output.models.map((m) => m.id)).toEqual(["closed-2020", "fast-2021"]);
      expect(output.selection.requested).toBe(false);
      expect(output.selection.leftOut.map((m) => m.id)).toEqual(["faster-2022", "slow-2019"]);
      expect(output.selection.leftOut[0]?.reason).toMatch(/below the source population's 80 kg/);
      expect(output.selection.leftOut[1]?.reason).toMatch(/above the source population's 55 kg/);
      // closed-2020 at 60 kg: CL 3.857 L/h, 1542.9–2314.3 mg a day; fast-2021: CL 5.143 L/h, 2057.1–3085.7 mg.
      expect(output.agreement).toEqual([
        {
          interval: { value: 24, unit: "h" },
          status: "agree",
          shared: [{ value: 2250, unit: "mg" }],
          description:
            "The Models agree on 2250 mg: closed-2020 1750–2250 mg; fast-2021 2250–3000 mg.",
        },
      ]);
      expect(done.summary).toBe(
        "Not for clinical use. Testmycin, closed-2020 and fast-2021, a priori: every 24 h agree on 2250 mg",
      );
    },
  );

  test.runIf(inject("fitAvailable"))(
    "reports a disagreement when one Model finds a range and another none",
    { timeout: 180_000 },
    async () => {
      const done = await dose(weighing(100), { ...daily, models: ["fast-2021", "faster-2022"] });
      expect(done.status, done.error?.message).toBe("succeeded");
      const output = done.output as IndividualizeDoseOutput;
      expect(output.selection).toEqual({ requested: true, leftOut: [] });
      // At 100 kg: fast-2021 CL 8.571 L/h, 3428.6–5142.9 mg a day, none up to 3000 mg; faster-2022 none either.
      expect(output.agreement?.[0]?.status).toBe("no-range");
      const lighter = await dose(weighing(80), { ...daily, models: ["fast-2021", "faster-2022"] });
      const agreement = (lighter.output as IndividualizeDoseOutput).agreement?.[0];
      // At 80 kg: fast-2021 2742.9–4114.3 mg (2750–3000 on the grid); faster-2022 4114.3–6171.4 mg, none.
      expect(agreement?.status).toBe("disagree");
      expect(agreement?.description).toBe(
        "The Models disagree, some Models find a range and others none: fast-2021 2750–3000 mg; faster-2022 finds no dose.",
      );
    },
  );

  test.runIf(inject("fitAvailable"))(
    "reports a disagreement when the ranges share no dose",
    { timeout: 180_000 },
    async () => {
      // At 50 kg: closed-2020 CL 3.214 L/h, 1285.7–1928.6 mg a day; slow-2019 CL 1.429 L/h, 571.4–857.1 mg.
      const done = await dose(weighing(50), { ...daily, models: ["closed-2020", "slow-2019"] });
      expect(done.status, done.error?.message).toBe("succeeded");
      expect((done.output as IndividualizeDoseOutput).agreement).toEqual([
        {
          interval: { value: 24, unit: "h" },
          status: "disagree",
          shared: [],
          description:
            "The Models disagree, their ranges share no dose: closed-2020 1500–1750 mg; slow-2019 750 mg.",
        },
      ]);
    },
  );

  test("by default, refuses a missing input any Model needs, before R runs", async () => {
    // closed-2020 has a default weight; the other Models need the patient's.
    const done = await dose({ inputs: adult }, { models: undefined });
    expect(done.status).toBe("failed");
    expect(done.error?.message).toMatch(/fast-2021 needs the patient's weight/);
    expect(done.error?.message).toMatch(/Or name in models the Published Models to use\./);
    expect(done.versions.r).toBeNull();
  });

  test.runIf(inject("fitAvailable"))(
    "uses every Model with a warning when no population takes the patient",
    { timeout: 180_000 },
    async () => {
      const done = await dose(weighing(130), { ...daily, models: undefined });
      expect(done.status, done.error?.message).toBe("succeeded");
      const output = done.output as IndividualizeDoseOutput;
      expect(output.models.map((m) => m.id)).toEqual([
        "closed-2020",
        "fast-2021",
        "faster-2022",
        "slow-2019",
      ]);
      expect(output.warnings.join()).toMatch(/No Published Model's population takes this patient/);
    },
  );
});
