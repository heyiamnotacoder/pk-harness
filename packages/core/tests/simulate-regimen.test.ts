// The simulate-regimen Tool through the Tool runner with real R (D42): on a
// one-compartment IV Model, steady-state exposure and the probability of
// target attainment agree with closed forms computed from the fitted
// estimates; MIC targets fall with the MIC; parameter uncertainty gives an
// interval; a simulation repeats exactly; covariates are resampled or stated;
// a fitted Model's code is never run unchecked; and the Agent's view holds no
// Dataset value.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  tools,
  type FitModelOutput,
  type Project,
  type RunRecord,
  type SimulateRegimenOutput,
  type ToolRunner,
} from "@pkh/core";
import { ORAL, simulate, type Population } from "./fit-model-fixtures.ts";

const cache = await mkdtemp(join(tmpdir(), "pkh-model-cache-"));
let runner: ToolRunner;
beforeAll(() => {
  runner = createRunner({ r: { env: { ...process.env, PKH_MODEL_CACHE: cache } } });
});
afterAll(async () => {
  await runner.close();
});

const IV_BOLUS: Population = {
  subjects: 30,
  dose: 100,
  times: [0.25, 0.5, 1, 2, 4, 6, 8, 12, 24],
  typical: { cl: 4, v: 30 },
  omega: { cl: 0.3, v: 0.2 },
  sigma: 0.1,
};

const oneCompartmentIv = {
  format: 1,
  structure: { compartments: 1, elimination: "linear" },
  parameters: { CL: { variability: {} }, VC: { variability: {} } },
  residualError: { type: "proportional" },
};

const oneCompartmentOral = {
  format: 1,
  structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
  parameters: { CL: { variability: {} }, VC: { variability: {} }, KA: {} },
  covariates: [{ parameter: "CL", column: "WT", form: "power" }],
  residualError: { type: "proportional" },
};

async function succeeded(run: Promise<RunRecord>): Promise<RunRecord> {
  const done = await run;
  expect(done.status, done.error?.message).toBe("succeeded");
  return done;
}

async function failed(run: Promise<RunRecord>): Promise<string> {
  const done = await run;
  expect(done.status).toBe("failed");
  return done.error?.message ?? "";
}

/** The standard normal distribution function (Abramowitz and Stegun 7.1.26, |error| < 1.5e-7). */
function phi(x: number): number {
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** Seeded standard normal draws (mulberry32 and Box–Muller), for Monte Carlo references. */
function normals(seed: number): () => number {
  let state = seed >>> 0;
  const uniform = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

/** Every number anywhere in a value. */
function numbersIn(value: unknown): number[] {
  if (typeof value === "number") return [value];
  if (Array.isArray(value)) return value.flatMap(numbersIn);
  if (typeof value === "object" && value !== null) return Object.values(value).flatMap(numbersIn);
  return [];
}

const output = (run: RunRecord) => run.output as SimulateRegimenOutput;

const q12h = {
  name: "q12h",
  dose: { value: 100, unit: "mg" },
  interval: { value: 12, unit: "h" },
};

describe.runIf(inject("fitAvailable"))("simulating Regimens of a one-compartment IV Model", () => {
  let project: Project;
  let fit: RunRecord;
  let simulation: RunRecord;
  const fitted = () => fit.output as FitModelOutput;
  const typical = (name: "CL" | "VC") => {
    const p = fitted().parameters.find((x) => x.name === name);
    if (p?.estimate == null || p.variability?.cv == null) throw new Error(`no ${name}`);
    return { value: p.estimate, omega: Math.sqrt(Math.log(1 + (p.variability.cv / 100) ** 2)) };
  };

  beforeAll(async () => {
    project = await initProject(await mkdtemp(join(tmpdir(), "pkh-simulate-")));
    await succeeded(
      runner.run(project, "import-dataset", {
        file: await simulate(IV_BOLUS),
        origin: "simulated",
        units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
        route: "iv-bolus",
      }),
    );
    fit = await succeeded(runner.run(project, "fit-model", { model: oneCompartmentIv }));
    simulation = await succeeded(
      runner.run(project, "simulate-regimen", {
        model: fit.id,
        regimens: [q12h, { ...q12h, name: "q12h-150", dose: { value: 150, unit: "mg" } }],
        duration: { value: 5, unit: "d" },
        targets: [
          { name: "auc", metric: "auc", minimum: { value: 25, unit: "mg*h/L" } },
          {
            name: "peak",
            metric: "cmax",
            window: { from: { value: 0, unit: "h" }, to: { value: 12, unit: "h" } },
            maximum: { value: 10, unit: "mg/L" },
          },
          {
            name: "ft-mic",
            metric: "time-above-mic",
            mics: [0.25, 1, 4].map((value) => ({ value, unit: "mg/L" })),
            minimumPercent: 50,
          },
          { name: "css-max", metric: "cmax", minimum: { value: 1, unit: "mg/L" } },
          { name: "css-min", metric: "cmin", minimum: { value: 1, unit: "mg/L" } },
          {
            name: "auc-mic",
            metric: "auc-mic",
            window: "last-24h",
            mics: [0.25, 1, 4].map((value) => ({ value, unit: "mg/L" })),
            minimumRatio: 100,
          },
        ],
        population: { subjects: 2000 },
      }),
    );
  }, 300_000);

  test("steady-state AUC and its probability agree with the closed forms", () => {
    // Over a dosing interval at steady state AUC = dose / CL, so with
    // log-normal CL, P(AUC ≥ T) = Φ((ln(dose / T) − ln CL) / ω).
    const cl = typical("CL");
    const [low, high] = output(simulation).regimens;
    for (const [regimen, dose] of [
      [low, 100],
      [high, 150],
    ] as const) {
      const auc = regimen?.targets[0];
      expect(auc?.exposure?.unit).toBe("h*mg/L");
      expect(auc?.exposure?.p50).toBeCloseTo(dose / cl.value, 0);
      expect(Math.abs((auc?.exposure?.p50 ?? 0) / (dose / cl.value) - 1)).toBeLessThan(0.03);
      const expected = phi((Math.log(dose / 25) - Math.log(cl.value)) / cl.omega);
      // 2000 subjects: the Monte Carlo SE is at most 0.011; three of them.
      expect(Math.abs((auc?.attainment[0]?.probability ?? 0) - expected)).toBeLessThan(0.035);
      expect(auc?.attainment[0]?.interval).toBeNull();
    }
  });

  test("steady-state Cmax and Cmin agree with the closed forms per subject", () => {
    // At steady state with k = CL / V: Cmax = dose / V / (1 − e^(−kτ)) and
    // Cmin = Cmax e^(−kτ). Their medians come from 200,000 draws of CL and V.
    const cl = typical("CL");
    const v = typical("VC");
    const draw = normals(7);
    const cmax: number[] = [];
    const cmin: number[] = [];
    for (let i = 0; i < 200_000; i++) {
      const clI = cl.value * Math.exp(cl.omega * draw());
      const vI = v.value * Math.exp(v.omega * draw());
      const decay = Math.exp((-clI / vI) * 12);
      cmax.push(100 / vI / (1 - decay));
      cmin.push(((100 / vI) * decay) / (1 - decay));
    }
    const [, , , max, min] = output(simulation).regimens[0]?.targets ?? [];
    expect(max?.exposure).toMatchObject({ metric: "Cmax", unit: "mg/L" });
    expect(Math.abs((max?.exposure?.p50 ?? 0) / median(cmax) - 1)).toBeLessThan(0.03);
    expect(Math.abs((min?.exposure?.p50 ?? 0) / median(cmin) - 1)).toBeLessThan(0.05);
    expect(output(simulation).warnings).toEqual([]);
  });

  test("a window from the first dose sees the bolus peak, dose / V", () => {
    const v = typical("VC");
    const peak = output(simulation).regimens[0]?.targets[1];
    expect(Math.abs((peak?.exposure?.p50 ?? 0) / (100 / v.value) - 1)).toBeLessThan(0.03);
    const expected = 1 - phi((Math.log(100 / 10) - Math.log(v.value)) / v.omega);
    expect(Math.abs((peak?.attainment[0]?.probability ?? 0) - expected)).toBeLessThan(0.035);
  });

  test("MIC targets give one probability per MIC, falling as the MIC rises", () => {
    const ft = output(simulation).regimens[0]?.targets[2];
    expect(ft?.attainment.map((a) => a.mic?.value)).toEqual([0.25, 1, 4]);
    const p = ft?.attainment.map((a) => a.probability) ?? [];
    expect(p[0]).toBeGreaterThanOrEqual(p[1] ?? 1);
    expect(p[1]).toBeGreaterThanOrEqual(p[2] ?? 1);
    expect(ft?.exposure).toBeNull();
    const ratio = output(simulation).regimens[0]?.targets[5];
    expect(ratio?.exposure).toMatchObject({ metric: "AUC", unit: "h*mg/L" });
    const q = ratio?.attainment.map((a) => a.probability) ?? [];
    expect(q[0]).toBeGreaterThanOrEqual(q[1] ?? 1);
    expect(q[1]).toBeGreaterThanOrEqual(q[2] ?? 1);
    expect(q[0]).toBeGreaterThan(q[2] ?? 1);
  });

  test("every Regimen simulates the same subjects", () => {
    // Doses scale exposure exactly in a linear Model with the same subjects.
    const [low, high] = output(simulation).regimens;
    expect(
      (high?.targets[0]?.exposure?.p25 ?? 0) / (low?.targets[0]?.exposure?.p25 ?? 1),
    ).toBeCloseTo(1.5, 6);
  });

  test("keeps the concentration bands as the Run's own file", async () => {
    const csv = await project.readText(`runs/${simulation.id}/concentrations.csv`);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe('"regimen","time","p5","p25","p50","p75","p95"');
    expect(lines).toHaveLength(1 + 2 * 100);
    expect(output(simulation).units).toEqual({ time: "h", concentration: "mg/L" });
  });

  test("parameter uncertainty gives each probability an interval around it", async () => {
    const run = await succeeded(
      runner.run(project, "simulate-regimen", {
        model: fit.id,
        regimens: [q12h],
        duration: { value: 3, unit: "d" },
        targets: [{ name: "auc", metric: "auc", minimum: { value: 25, unit: "mg*h/L" } }],
        population: { subjects: 200 },
        uncertainty: { replicates: 20 },
      }),
    );
    const attained = output(run).regimens[0]?.targets[0]?.attainment[0];
    // Pooled bands: under uncertainty they hold each trial's subjects together.
    const csv = await project.readText(`runs/${run.id}/concentrations.csv`);
    expect(csv.trim().split("\n")).toHaveLength(1 + 100);
    expect(output(run).settings.replicates).toBe(20);
    expect(attained?.interval?.lower).toBeLessThan(attained?.interval?.upper ?? 0);
    expect(attained?.interval?.lower).toBeLessThanOrEqual(attained?.probability ?? 0);
    expect(attained?.interval?.upper).toBeGreaterThanOrEqual(attained?.probability ?? 1);
  });

  test("warns when troughs still rise at the last dose", async () => {
    const run = await succeeded(
      runner.run(project, "simulate-regimen", {
        model: fit.id,
        regimens: [{ ...q12h, interval: { value: 2, unit: "h" }, doses: 3 }],
        duration: { value: 6, unit: "h" },
        targets: [{ name: "auc", metric: "auc", minimum: { value: 25, unit: "mg*h/L" } }],
        population: { subjects: 100 },
      }),
    );
    expect(output(run).warnings).toEqual([
      expect.stringMatching(
        /^Regimen q12h: the median trough still rises by \d+% from one dose to the next at the last dose/,
      ),
    ]);
  });

  test("repeats exactly on a rerun", async () => {
    const report = await runner.rerun(project, simulation.id);
    expect(report.differences).toEqual([]);
  });

  test("refuses a window outside the simulated time, before simulating", async () => {
    const message = await failed(
      runner.run(project, "simulate-regimen", {
        model: fit.id,
        regimens: [{ ...q12h, doses: 1 }],
        duration: { value: 18, unit: "h" },
        targets: [
          {
            name: "auc",
            metric: "auc",
            window: "last-24h",
            minimum: { value: 25, unit: "mg*h/L" },
          },
          {
            name: "late",
            metric: "cmax",
            window: { from: { value: 0, unit: "h" }, to: { value: 30, unit: "h" } },
            minimum: { value: 1, unit: "mg/L" },
          },
        ],
      }),
    );
    expect(message).toMatch(/Regimen q12h: the window of target auc starts before the first dose/);
    expect(message).toMatch(
      /Regimen q12h: the window of target late ends after the simulated duration/,
    );
  });

  test("never runs a fitted Model's code that fails the Custom Model check", async () => {
    const path = join(project.root, "runs", fit.id, "model.R");
    const code = await readFile(path, "utf8");
    await writeFile(path, code.replace("model({", 'model({\n        system("touch pwned")'));
    try {
      const message = await failed(
        runner.run(project, "simulate-regimen", {
          model: fit.id,
          regimens: [q12h],
          duration: { value: 1, unit: "d" },
          targets: [{ name: "auc", metric: "auc", minimum: { value: 25, unit: "mg*h/L" } }],
        }),
      );
      expect(message).toMatch(/did not pass the Custom Model check/);
    } finally {
      await writeFile(path, code);
    }
  });
});

describe.runIf(inject("fitAvailable"))("simulating a Model with a covariate", () => {
  let project: Project;
  let fit: RunRecord;
  let datasetValues: number[];

  beforeAll(async () => {
    project = await initProject(await mkdtemp(join(tmpdir(), "pkh-simulate-oral-")));
    const file = await simulate(ORAL);
    datasetValues = (await readFile(file, "utf8"))
      .split("\n")
      .slice(1)
      .flatMap((line) =>
        line
          .split(",")
          .map(Number)
          .filter((x) => Number.isFinite(x) && !Number.isInteger(x)),
      );
    await succeeded(
      runner.run(project, "import-dataset", {
        file,
        origin: "patient-derived",
        units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
        route: "extravascular",
      }),
    );
    fit = await succeeded(runner.run(project, "fit-model", { model: oneCompartmentOral }));
  }, 300_000);

  const request = (population: unknown, regimen: object = q12h) => ({
    model: fit.id,
    regimens: [regimen],
    duration: { value: 3, unit: "d" },
    targets: [{ name: "trough", metric: "cmin", maximum: { value: 2, unit: "mg/L" } }],
    population,
  });

  test("resamples the Dataset's subjects, and shows the Agent no Dataset value", async () => {
    const run = await succeeded(
      runner.run(project, "simulate-regimen", request({ subjects: 300, covariates: "dataset" })),
    );
    expect(output(run).settings.covariates).toBe("dataset");
    const view = tools.get("simulate-regimen")?.agentView(run.output);
    const shown = new Set(numbersIn(view));
    expect(datasetValues.filter((x) => shown.has(x))).toEqual([]);
  });

  test("simulates a stated patient, in any unit of the column's kind", async () => {
    const kg = await succeeded(
      runner.run(
        project,
        "simulate-regimen",
        request({ subjects: 100, covariates: { WT: { value: 70, unit: "kg" } } }),
      ),
    );
    const g = await succeeded(
      runner.run(
        project,
        "simulate-regimen",
        request({ subjects: 100, covariates: { WT: { value: 70_000, unit: "g" } } }),
      ),
    );
    expect(output(g).regimens).toEqual(output(kg).regimens);
  });

  test("never guesses a covariate, and gives no infusions to a Model that absorbs its doses", async () => {
    const message = await failed(
      runner.run(
        project,
        "simulate-regimen",
        request({ subjects: 100 }, { ...q12h, infusionDuration: { value: 1, unit: "h" } }),
      ),
    );
    expect(message).toMatch(/infusions, but the Model absorbs its doses/);
    expect(message).toMatch(/The Model uses WT: set population.covariates/);
  });

  test("gives no infusions to a Custom Model that doses into a depot", async () => {
    const custom = await succeeded(
      runner.run(project, "fit-custom-model", {
        label: "depot",
        model: `function() {
  ini({
    tka <- log(1)
    tcl <- log(4)
    tv <- log(40)
    eta.cl ~ 0.1
    prop.sd <- c(0, 0.2)
  })
  model({
    ka <- exp(tka)
    cl <- exp(tcl + eta.cl)
    v <- exp(tv)
    d/dt(depot) <- -ka * depot
    d/dt(central) <- ka * depot - cl / v * central
    conc <- central / v
    cp <- conc
    cp ~ prop(prop.sd)
  })
}`,
      }),
    );
    const message = await failed(
      runner.run(project, "simulate-regimen", {
        ...request({ subjects: 100 }, { ...q12h, infusionDuration: { value: 1, unit: "h" } }),
        model: custom.id,
      }),
    );
    expect(message).toMatch(
      /Regimen q12h gives infusions, but the Model doses into a compartment that absorbs them \(depot\)/,
    );
  });
});
