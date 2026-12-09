// The published-models Tool through the Tool runner (M5-1, D17, D39): the
// library listed and described without R; with R, each paper result computed
// and compared, Derived Covariates matching hand-computed values for each
// formula and option, a steady-state AUC matching its closed form, and Model
// text the checker refuses never built.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  type Project,
  type PublishedModelsOutput,
  type RunRecord,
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

const man = {
  age: { value: 50, unit: "y" },
  sex: "male",
  weight: { value: 65, unit: "kg" },
  height: { value: 175, unit: "cm" },
  serumCreatinine: { value: 79.56, unit: "umol/L" }, // 0.9 mg/dL
  albumin: { value: 3.4, unit: "g/dL" },
};
const woman = {
  age: { value: 80, unit: "y" },
  sex: "female",
  weight: { value: 50, unit: "kg" },
  height: { value: 160, unit: "cm" },
  serumCreatinine: { value: 0.6, unit: "mg/dL" },
  albumin: { value: 40, unit: "g/L" },
};
const older = {
  ...man,
  age: { value: 70, unit: "y" },
  weight: { value: 80, unit: "kg" },
  serumCreatinine: { value: 2, unit: "mg/dL" },
};
const noHeight = Object.fromEntries(Object.entries(man).filter(([name]) => name !== "height"));
const young = {
  ...man,
  age: { value: 20, unit: "y" },
  weight: { value: 100, unit: "kg" },
  serumCreatinine: { value: 0.5, unit: "mg/dL" },
};

const check = (kind: string, name: string, inputs: object, value: number, unit: string) => ({
  kind,
  name,
  at: { inputs },
  value,
  unit,
  tolerance: 0.001,
  location: "hand-computed",
});

// Hand-computed: Cockcroft-Gault (140 − age) × weight / (72 × SCr mg/dL), × 0.85 for women;
// Devine 50 or 45.5 + 2.3 × (inches − 60); Janmahasatian 9270 × W / (6680 + 216 BMI) for men,
// / (8780 + 244 BMI) for women; Du Bois 0.007184 × W^0.425 × H(cm)^0.725 m². A result in
// another unit than the Model's is converted.
const model = (id: string, text: readonly string[], reproduces: readonly object[]) => ({
  format: 1,
  id,
  drug: "testmycin",
  title: "Testmycin, every formula",
  source: { citation: "Hand-computed values.", locations: { model: "here" } },
  population: {
    description: "Adults.",
    excluded: [],
    ranges: [
      {
        of: "age",
        minimum: 18,
        maximum: 90,
        unit: "y",
        basis: "range",
        reported: "18–90",
        location: "here",
      },
    ],
  },
  covariates: {
    CLCR: {
      derived: {
        formula: "cockcroft-gault",
        weight: "total",
        creatinineFloor: { value: 1, unit: "mg/dL" },
        maximum: { value: 150, unit: "mL/min" },
      },
      unit: "mL/min",
    },
    CLCRI: { derived: { formula: "cockcroft-gault", weight: "ideal" }, unit: "L/h" },
    CLCRL: {
      derived: {
        formula: "cockcroft-gault",
        weight: "lean",
        creatinineFloor: { value: 88.4, unit: "umol/L" }, // 1 mg/dL
      },
      unit: "mL/min",
    },
    IBW: { derived: { formula: "ideal-body-weight" }, unit: "kg" },
    LBW: { derived: { formula: "lean-body-weight" }, unit: "kg" },
    SEX: { input: "sex", values: { female: 1, male: 0 } },
    WT: { input: "weight", unit: "kg" },
    BSA: { derived: { formula: "body-surface-area" }, unit: "m2" },
    ALB: { input: "albumin", unit: "g/L" },
  },
  defaults: {
    height: { value: { value: 170, unit: "cm" }, words: "170 cm when unknown", location: "here" },
  },
  units: { time: "h", concentration: "mg/L", amount: "mg" },
  parameters: {
    cl: { unit: "L/h", description: "clearance" },
    v: { unit: "L", description: "volume" },
  },
  model: text,
  reproduces,
});

const oneCompartment = [
  "function() {",
  "  ini({",
  "    tcl <- fix(0.06)",
  "    tv <- fix(0.7)",
  "    eta.cl ~ fix(0.1)",
  "    add.sd <- fix(1)",
  "  })",
  "  model({",
  "    cl <- tcl * CLCRI * 1000 / 60 * exp(eta.cl) + 0 * (CLCR + CLCRL + IBW + LBW + SEX + BSA + ALB)",
  "    v <- tv * WT",
  "    cp <- linCmt()",
  "    cp ~ add(add.sd)",
  "  })",
  "}",
];

// CLCRI for the man: 90 × 70.4646 / (72 × 0.9) = 97.8675 mL/min = 5.87205 L/h; cl = 0.06 × 97.8675.
const everyFormula = model("every-formula", oneCompartment, [
  check("covariate", "CLCR", man, 81.25, "mL/min"),
  check("covariate", "CLCR", woman, 35.41667, "mL/min"),
  check("covariate", "CLCR", young, 150, "mL/min"),
  check("covariate", "CLCR", older, 38.88889, "mL/min"),
  check("covariate", "CLCR", man, 4.875, "L/h"),
  check("covariate", "CLCRL", man, 66.86388, "mL/min"),
  check("covariate", "CLCRI", man, 5.87205, "L/h"),
  check("covariate", "IBW", man, 70.46457, "kg"),
  check("covariate", "LBW", man, 53.49115, "kg"),
  check("covariate", "IBW", woman, 52.38189, "kg"),
  check("covariate", "LBW", woman, 34.21769, "kg"),
  { ...check("covariate", "IBW", noHeight, 65.93701, "kg"), note: "the documented default height" },
  check("covariate", "SEX", woman, 1, "1"),
  check("covariate", "BSA", man, 1.790841, "m2"),
  check("covariate", "BSA", woman, 1.501121, "m2"),
  check("covariate", "ALB", man, 34, "g/L"),
  check("covariate", "ALB", woman, 4, "g/dL"),
  check("parameter", "cl", man, 5.87205, "L/h"),
  check("parameter", "cl", man, 97.8675, "mL/min"),
  {
    kind: "exposure",
    metric: "auc24",
    regimen: {
      dose: { value: 1, unit: "g" },
      interval: { value: 12, unit: "h" },
      infusionDuration: { value: 1, unit: "h" },
    },
    at: { inputs: man },
    value: 2000 / 5.87205,
    unit: "mg*h/L",
    tolerance: 0.001,
    location: "closed form: daily dose / CL",
  },
  { ...check("parameter", "v", man, 50, "L"), note: "deliberately wrong: 0.7 × 65 = 45.5" },
]);

const refused = model(
  "refused-2000",
  oneCompartment.map((line) =>
    line.includes("v <- tv * WT") ? '    v <- tv * WT + nchar(Sys.getenv("HOME"))' : line,
  ),
  [check("parameter", "cl", man, 5.87205, "L/h")],
);

async function libraryWith(files: Record<string, unknown>): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "pkh-library-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(folder, path.split("/")[0] ?? ""), { recursive: true });
    await writeFile(join(folder, path), JSON.stringify(content, null, 2));
  }
  return folder;
}

async function run(runner: ToolRunner, project: Project, input: object): Promise<RunRecord> {
  return runner.run(project, "published-models", input);
}

describe("published-models", () => {
  let project: Project;
  const runners: ToolRunner[] = [];
  const runnerFor = async (files: Record<string, unknown>) => {
    const runner = createRunner({ library: await libraryWith(files) });
    runners.push(runner);
    return runner;
  };
  beforeAll(async () => {
    project = await initProject(await mkdtemp(join(tmpdir(), "pkh-published-")));
  });
  afterAll(async () => {
    await Promise.all(runners.map((r) => r.close()));
  });

  test("lists the drugs and describes one without R", async () => {
    const runner = await runnerFor({
      "testmycin/drug.json": drug,
      "testmycin/every-formula.json": everyFormula,
    });
    const listed = await run(runner, project, {});
    expect(listed.status, listed.error?.message).toBe("succeeded");
    const all = listed.output as PublishedModelsOutput;
    expect(all.drugs).toEqual([
      { drug: "testmycin", name: "Testmycin", models: ["every-formula"] },
    ]);

    const described = await run(runner, project, { drug: "testmycin" });
    const output = (described.output as PublishedModelsOutput).drug;
    expect(output?.targets[0]?.description).toMatch(
      /AUC over the last 24 hours between 400 mg\*h\/L and 600 mg\*h\/L/,
    );
    expect(output?.regimens.doses).toBe("250 mg to 3000 mg in steps of 250 mg");
    expect(output?.models[0]?.inputs).toEqual([
      "age",
      "sex",
      "weight",
      "height",
      "serumCreatinine",
      "albumin",
    ]);
    expect(output?.models[0]?.covariates).toEqual(
      expect.arrayContaining([
        "CLCR: Cockcroft-Gault with total body weight, serum creatinine raised to 1 mg/dL when lower, capped at 150 mL/min, in mL/min",
        "BSA: body surface area (Du Bois), in m2",
        "ALB: albumin in g/L",
      ]),
    );
    expect(output?.models[0]?.reproduces[0]?.computed).toBeUndefined();
    expect(described.versions.r).toBeNull();

    const unknown = await run(runner, project, { drug: "othermycin" });
    expect(unknown.error?.message).toMatch(/no drug "othermycin"; it holds testmycin/);
  });

  test.runIf(inject("fitAvailable"))(
    "computes each paper result in R: Derived Covariates as hand-computed, AUC24 as daily dose / CL",
    { timeout: 120_000 },
    async () => {
      const runner = await runnerFor({
        "testmycin/drug.json": drug,
        "testmycin/every-formula.json": everyFormula,
      });
      const done = await run(runner, project, { drug: "testmycin", reproduce: true });
      expect(done.status, done.error?.message).toBe("succeeded");
      const results = (done.output as PublishedModelsOutput).drug?.models[0]?.reproduces ?? [];
      expect(results.slice(0, -1).map((r) => [r.description, r.passed])).toEqual(
        results.slice(0, -1).map((r) => [r.description, true]),
      );
      expect(results.at(-1)).toMatchObject({
        passed: false,
        computed: expect.closeTo(45.5, 6) as number,
      });
      expect(done.summary).toBe("Testmycin: 1 of 21 paper results not reproduced");
    },
  );

  test.runIf(inject("fitAvailable"))(
    "never builds Model text the checker refuses",
    { timeout: 60_000 },
    async () => {
      const runner = await runnerFor({
        "testmycin/drug.json": drug,
        "testmycin/refused-2000.json": refused,
      });
      const done = await run(runner, project, { drug: "testmycin", reproduce: true });
      expect(done.status).toBe("failed");
      expect(done.error?.message).toMatch(/did not pass the Custom Model check/);
    },
  );
});

describe("the library shipped with pk-harness", () => {
  let project: Project;
  let runner: ToolRunner;
  beforeAll(async () => {
    project = await initProject(await mkdtemp(join(tmpdir(), "pkh-library-shipped-")));
    runner = createRunner();
  });
  afterAll(async () => {
    await runner.close();
  });

  test("reads, every file passing its checks", async () => {
    const done = await run(runner, project, {});
    expect(done.status, done.error?.message).toBe("succeeded");
    expect((done.output as PublishedModelsOutput).drugs).toEqual(
      expect.arrayContaining([
        { drug: "gentamicin", name: "Gentamicin", models: ["matthews-2004", "rosario-1998"] },
        expect.objectContaining({ drug: "vancomycin" }),
      ]),
    );
  });

  test("describes gentamicin's targets and the inputs its Models need", async () => {
    const done = await run(runner, project, { drug: "gentamicin" });
    expect(done.status, done.error?.message).toBe("succeeded");
    const gentamicin = (done.output as PublishedModelsOutput).drug;
    expect(gentamicin?.targets.map((t) => t.description)).toEqual([
      expect.stringMatching(/AUC over the last 24 hours between 70 mg\*h\/L and 100 mg\*h\/L/),
      expect.stringMatching(/Cmax over the last dosing interval at least 10 mg\/L/),
    ]);
    expect(Object.fromEntries(gentamicin?.models.map((m) => [m.id, m.inputs]) ?? [])).toEqual({
      "matthews-2004": ["age", "sex", "weight", "serumCreatinine"],
      "rosario-1998": ["age", "sex", "weight", "height", "serumCreatinine", "albumin"],
    });
  });

  test.runIf(inject("fitAvailable"))(
    "reproduces every paper result of every drug within its tolerance (D17)",
    { timeout: 240_000 },
    async () => {
      const listed = await run(runner, project, {});
      const drugs = (listed.output as PublishedModelsOutput).drugs.map((d) => d.drug);
      const results = [];
      for (const drug of drugs) {
        const done = await run(runner, project, { drug, reproduce: true });
        expect(done.status, done.error?.message).toBe("succeeded");
        results.push(
          ...((done.output as PublishedModelsOutput).drug?.models.flatMap((m) =>
            m.reproduces.map((r) => ({ model: m.id, check: r.description, passed: r.passed })),
          ) ?? []),
        );
      }
      expect(results.length).toBeGreaterThan(0);
      expect(results.filter((r) => r.passed !== true)).toEqual([]);
    },
  );
});
