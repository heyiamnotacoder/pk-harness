// The published module: reading and checking the library (format 1), the
// patient's input, and checking a patient against a Published Model (D39).
import { describe, expect, test } from "vitest";
import { checkPatient, LibraryError, loadLibrary, patient } from "../index.ts";
import { drug, libraryWith, model } from "./fixtures.ts";

async function problemsOf(files: Record<string, unknown>): Promise<readonly string[]> {
  const folder = await libraryWith(files);
  const error: unknown = await loadLibrary(folder).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(LibraryError);
  return (error as LibraryError).problems;
}

describe("the library", () => {
  test("reads each drug with its Published Models and the inputs they need", async () => {
    const library = await loadLibrary(
      await libraryWith({ "testmycin/drug.json": drug, "testmycin/smith-2001.json": model }),
    );
    const testmycin = library.drug("testmycin");
    expect(testmycin?.models.map((m) => m.id)).toEqual(["smith-2001"]);
    expect(testmycin?.models[0]?.inputs).toEqual(["age", "sex", "weight", "serumCreatinine"]);
    expect(library.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  test("refuses a malformed library, listing every problem by file", async () => {
    const problems = await problemsOf({
      "testmycin/drug.json": { ...drug, drug: "othermycin" },
      "testmycin/smith-2001.json": {
        ...model,
        id: "smith-2002",
        covariates: {
          CLCR: { derived: { formula: "cockcroft-gault", weight: "total" }, unit: "mg" },
          WT: { input: "weight", unit: "mL" },
          SEX: { input: "sex", values: { male: 1 } },
          ALB: { input: "albumin", unit: "umol/L" },
          BSA: { derived: { formula: "body-surface-area" }, unit: "kg" },
        },
        defaults: { dialysis: { value: false, words: "assumed", location: "p. 2" } },
      },
      "testmycin/jones-2003.json": { ...model, id: "jones-2003", format: 2 },
      "emptymycin/jones-2003.json": { ...model, id: "jones-2003", drug: "emptymycin" },
    });
    const expected = [
      /emptymycin\/: no drug.json/,
      /testmycin\/drug.json: drug is "othermycin" but the folder is testmycin/,
      /testmycin\/jones-2003.json \(format\)/,
      /smith-2001.json: covariate CLCR: "mg" is a mass unit; expected a flow unit/,
      /smith-2001.json: covariate WT: "mL" is a volume unit; expected a mass unit/,
      /smith-2001.json: covariate SEX: give the number the Model uses for each of female, male/,
      /smith-2001.json: covariate SEX is not used by the Model text/,
      /smith-2001.json: covariate ALB: "umol\/L" is a molar concentration; give albumin in a mass concentration unit, such as g\/L/,
      /smith-2001.json: covariate BSA: "kg" is a mass unit; expected an area unit/,
      /smith-2001.json: default for dialysis: the Model does not use dialysis/,
      /smith-2001.json: id is "smith-2002" but the file is smith-2001.json/,
    ];
    for (const pattern of expected)
      expect(
        problems.some((p) => pattern.test(p)),
        String(pattern),
      ).toBe(true);
  });

  test("refuses duplicate ids and paper results it cannot compute", async () => {
    const problems = await problemsOf({
      "testmycin/drug.json": drug,
      "testmycin/smith-2001.json": {
        ...model,
        reproduces: [
          { ...model.reproduces[0], at: { covariates: { CLCR: 6 } } },
          { ...model.reproduces[0], name: "ke", at: { inputs: { age: { value: 50, unit: "y" } } } },
        ],
      },
      "othermycin/drug.json": { ...drug, drug: "othermycin" },
      "othermycin/smith-2001.json": { ...model, drug: "othermycin" },
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/reproduces\[0\]: no value for covariate WT/),
        expect.stringMatching(
          /reproduces\[1\]: no value or documented default for sex, weight, serumCreatinine/,
        ),
        expect.stringMatching(/reproduces\[1\]: ke is not a name in the Model text/),
        expect.stringMatching(
          /othermycin\/smith-2001.json: id "smith-2001" is also used by testmycin\/smith-2001.json|testmycin\/smith-2001.json: id "smith-2001" is also used by othermycin/,
        ),
      ]),
    );
  });

  test("refuses results and parameters in units the Model cannot compute them in", async () => {
    const at = { covariates: { CLCR: 6, WT: 70 } };
    const problems = await problemsOf({
      "testmycin/drug.json": drug,
      "testmycin/smith-2001.json": {
        ...model,
        reproduces: [
          { ...model.reproduces[0], unit: "mg/L" },
          { ...model.reproduces[0], kind: "covariate", name: "CLCR", at, unit: "kg" },
        ],
        parameters: {
          cl: { unit: "mg", description: "clearance" },
          ke: { unit: "1/h", description: "elimination rate constant" },
        },
      },
      "testmycin/zero-2003.json": {
        ...model,
        id: "zero-2003",
        reproduces: [{ ...model.reproduces[0], value: 0 }],
      },
      "othermycin/drug.json": { ...drug, drug: "othermycin" },
      "othermycin/jones-2002.json": {
        ...model,
        id: "jones-2002",
        drug: "othermycin",
        units: { ...model.units, amount: "g" },
      },
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/reproduces\[0\]: .*"mg\/L" is a concentration unit/),
        expect.stringMatching(/reproduces\[1\]: .*"kg" is a mass unit/),
        expect.stringMatching(/smith-2001.json: parameter cl: .*"mg" is a mass unit/),
        expect.stringMatching(/smith-2001.json: parameter ke is not a name in the Model text/),
        expect.stringMatching(/zero-2003.json \(reproduces\.0\.value\)/),
        expect.stringMatching(
          /jones-2002.json: units: the amount is in g but concentrations are in mg\/L/,
        ),
      ]),
    );
  });
});

describe("a patient", () => {
  const inputs = {
    age: { value: 54, unit: "y" },
    sex: "male",
    weight: { value: 82, unit: "kg" },
    serumCreatinine: { value: 106, unit: "umol/L" },
  };

  test("takes inputs with units, doses and levels at a day and clock time", () => {
    const parsed = patient.parse({
      inputs,
      doses: [
        {
          amount: { value: 1, unit: "g" },
          start: { day: 1, clock: "08:00" },
          infusionDuration: { value: 1, unit: "h" },
        },
      ],
      levels: [{ concentration: { value: 11, unit: "mg/L" }, time: { day: 2, clock: "07:30" } }],
    });
    expect(parsed.levels).toHaveLength(1);
  });

  test("refuses wrong dimensions, unknown inputs and calendar dates", () => {
    const result = patient.safeParse({
      inputs: { ...inputs, weight: { value: 82, unit: "cm" }, mrn: "12345" },
      doses: [{ amount: { value: 1, unit: "g" }, start: { day: 1, clock: "2024-03-01" } }],
      levels: [
        {
          concentration: { value: 11, unit: "mg/L" },
          time: { day: 2, clock: "07:30" },
          date: "2024-03-02",
        },
      ],
    });
    expect(result.success).toBe(false);
    const messages = result.error?.issues.map((i) => i.message).join("\n") ?? "";
    expect(messages).toMatch(/weight: "cm" is a length unit/);
    expect(messages).toMatch(/"mrn" is not a patient input/);
    expect(messages).toMatch(/HH:MM/);
    expect(result.error?.issues.some((i) => i.code === "unrecognized_keys")).toBe(true);
  });

  test("takes albumin in mass concentration units, refusing a molar albumin", () => {
    expect(
      patient.safeParse({ inputs: { ...inputs, albumin: { value: 3.4, unit: "g/dL" } } }).success,
    ).toBe(true);
    const molar = patient.safeParse({
      inputs: { ...inputs, albumin: { value: 500, unit: "umol/L" } },
    });
    expect(molar.success).toBe(false);
    expect(molar.error?.issues.map((i) => i.message).join("\n")).toMatch(
      /albumin: "umol\/L" is a molar concentration; give albumin in a mass concentration unit, such as g\/L/,
    );
  });

  test("names a missing input, or uses and reports the paper's documented default", () => {
    const needs = { inputs: ["age", "sex", "weight", "dialysis"] as const, defaults: {} };
    expect(checkPatient(needs, { age: { value: 54, unit: "y" } }).missing).toEqual([
      "sex",
      "weight",
      "dialysis",
    ]);
    const documented = {
      value: false,
      words: "Patients not recorded as on dialysis were taken as not.",
      location: "p. 213",
    };
    const check = checkPatient(
      { ...needs, defaults: { dialysis: documented } },
      { age: { value: 54, unit: "y" }, sex: "female", weight: { value: 60, unit: "kg" } },
    );
    expect(check.missing).toEqual([]);
    expect(check.defaults).toEqual([{ input: "dialysis", ...documented }]);
  });
});
