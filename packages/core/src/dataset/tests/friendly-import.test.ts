// Friendly import (M1-6): mapping suggestions from column names, consistency
// checks that name the column and row, single-dose tables completed from dose
// options, and values below the limit of quantification (BLQ) recognised.
import { describe, expect, test } from "vitest";
import {
  buildDataset,
  DatasetError,
  suggestMapping,
  summarizeDataset,
  type BuildDatasetOptions,
  type Table,
} from "../index.ts";

const base: BuildDatasetOptions = {
  units: { TIME: "h", DV: "mg/L", AMT: "mg" },
  origin: "public",
  sourceFingerprint: "sha256:abc",
};

function problemsOf(table: Table, options: BuildDatasetOptions): string[] {
  try {
    buildDataset(table, options);
  } catch (error) {
    if (error instanceof DatasetError) return [...error.problems];
    throw error;
  }
  throw new Error("expected buildDataset to fail");
}

describe("suggestMapping", () => {
  test("suggests standard columns from common names, with units written in the header", () => {
    const columns = ["Subject", "Time (h)", "Conc [ng/mL]", "Dose_mg", "WT", "BQL flag"];
    expect(suggestMapping(columns, {})).toEqual([
      { standard: "ID", column: "Subject", unit: null },
      { standard: "TIME", column: "Time (h)", unit: "h" },
      { standard: "DV", column: "Conc [ng/mL]", unit: "ng/mL" },
      { standard: "AMT", column: "Dose_mg", unit: "mg" },
      { standard: "BLQ", column: "BQL flag", unit: null },
    ]);
  });

  test("suggests nothing for a standard column already mapped or named exactly, and no column twice", () => {
    const columns = ["ID", "time", "Cp", "concentration", "AMT"];
    expect(suggestMapping(columns, { DV: "Cp" })).toEqual([
      { standard: "TIME", column: "time", unit: null },
    ]);
  });

  test("suggests DUR for an infusion's duration, which takes TIME's unit", () => {
    expect(suggestMapping(["Infusion duration (h)", "TINF"], {})).toEqual([
      { standard: "DUR", column: "Infusion duration (h)", unit: null },
    ]);
  });

  test("does not suggest a unit the header holds if it is the wrong kind", () => {
    expect(suggestMapping(["Time (mg)"], {})).toEqual([
      { standard: "TIME", column: "Time (mg)", unit: null },
    ]);
  });
});

describe("consistency checks", () => {
  test("name the column and the rows, never a value from the file", () => {
    const table: Table = {
      columns: ["Subject", "Time", "Conc", "Dose"],
      rows: [
        ["1", "0", "", "100"],
        ["1", "2", "high", "0"],
        ["1", "1", "4", "0"],
        ["", "3", "4", "0"],
        ["2", "0", "5", "0"],
        ["2", "1", "n/a", "0"],
      ],
    };
    const problems = problemsOf(table, {
      ...base,
      mapping: { ID: "Subject", TIME: "Time", DV: "Conc", AMT: "Dose" },
    });
    expect(problems).toEqual([
      "Column DV (file column Conc): rows 2, 6 are not numbers.",
      "Column ID (file column Subject): row 4 is empty; every record needs a subject.",
      "Column TIME (file column Time): row 3 is earlier than row 2 of the same subject; times must not decrease within a subject.",
      "Column AMT (file column Dose): the subject first seen at row 5 has no dose record (no row with an amount above 0).",
    ]);
    expect(problems.join("\n")).not.toMatch(/high|n\/a/);
  });

  test("a covariate without a unit gets an error listing the accepted units", () => {
    const table: Table = { columns: ["ID", "TIME", "DV", "AMT", "WT"], rows: [] };
    expect(problemsOf(table, base)).toEqual([
      expect.stringMatching(/^Column WT needs a unit \(.*a mass unit such as mg.*1, %\)\.$/),
    ]);
  });
});

describe("a single-dose time–concentration table", () => {
  const student: Table = {
    columns: ["TIME", "DV"],
    rows: [
      ["0.5", "4.2"],
      ["1", "6.1"],
      ["4", "3.0"],
    ],
  };

  test("is completed with one dose record per subject from the dose options", () => {
    const dataset = buildDataset(student, {
      ...base,
      dose: { amount: 100, time: 0 },
      route: "extravascular",
    });
    expect(dataset.columns.map((c) => c.name)).toEqual(["ID", "TIME", "DV", "AMT", "EVID", "MDV"]);
    expect(dataset.values).toEqual({
      ID: [1, 1, 1, 1],
      TIME: [0, 0.5, 1, 4],
      DV: [null, 4.2, 6.1, 3],
      AMT: [100, 0, 0, 0],
      EVID: [1, 0, 0, 0],
      MDV: [1, 0, 0, 0],
    });
    expect(dataset.route).toBe("extravascular");
    expect(summarizeDataset(dataset)).toEqual({ subjects: 1, doses: 1, observations: 3, blq: 0 });
  });

  test("places each subject's dose after any pre-dose samples, copying covariates but not CMT", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "CMT", "WT"],
      rows: [
        ["1", "-0.5", "0", "2", "70"],
        ["1", "2", "5", "2", "70"],
        ["2", "0", "0", "2", "60"],
        ["2", "1", "7", "2", "60"],
      ],
    };
    const dataset = buildDataset(table, {
      ...base,
      units: { ...base.units, WT: "kg" },
      dose: { amount: 50, time: 0 },
    });
    expect(dataset.values.ID).toEqual([1, 1, 1, 2, 2, 2]);
    expect(dataset.values.TIME).toEqual([-0.5, 0, 2, 0, 0, 1]);
    expect(dataset.values.AMT).toEqual([0, 50, 0, 0, 50, 0]);
    expect(dataset.values.CMT).toEqual([2, null, 2, 2, null, 2]);
    expect(dataset.values.WT).toEqual([70, 70, 70, 60, 60, 60]);
    expect(dataset.route).toBeNull();
  });

  test("refuses dose options for a file that already has dose amounts", () => {
    const table: Table = { columns: ["ID", "TIME", "DV", "AMT"], rows: [["1", "0", "", "5"]] };
    expect(problemsOf(table, { ...base, dose: { amount: 5, time: 0 } })).toEqual([
      "The file already has dose amounts (column AMT): give the dose as options only for a table without dose records.",
    ]);
  });

  test("needs the dose amount's unit", () => {
    expect(
      problemsOf(student, {
        ...base,
        units: { TIME: "h", DV: "mg/L" },
        dose: { amount: 5, time: 0 },
      }),
    ).toEqual([
      "Column AMT needs a unit (a mass unit such as mg, ug, ng, kg or an amount unit such as mmol, umol, nmol).",
    ]);
  });
});

describe("values below the limit of quantification", () => {
  test("are recognised from markers in DV, counted, stored as 0 with a BLQ flag and the LLOQ where known", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT"],
      rows: [
        ["1", "0", ".", "100"],
        ["1", "1", "<0.5", "0"],
        ["1", "2", "3.1", "0"],
        ["1", "24", "BLQ", "0"],
        ["1", "30", "below", "0"],
      ],
    };
    const dataset = buildDataset(table, { ...base, blq: { markers: ["below"], lloq: 0.2 } });
    expect(dataset.columns.map((c) => c.name)).toEqual([
      "ID",
      "TIME",
      "DV",
      "AMT",
      "EVID",
      "MDV",
      "BLQ",
      "LLOQ",
    ]);
    expect(dataset.columns.find((c) => c.name === "LLOQ")?.unit?.symbol).toBe("mg/L");
    expect(dataset.values.DV).toEqual([null, 0, 3.1, 0, 0]);
    expect(dataset.values.MDV).toEqual([1, 0, 0, 0, 0]);
    expect(dataset.values.BLQ).toEqual([0, 1, 0, 1, 1]);
    expect(dataset.values.LLOQ).toEqual([null, 0.5, null, 0.2, 0.2]);
    expect(summarizeDataset(dataset)).toEqual({ subjects: 1, doses: 1, observations: 4, blq: 3 });
  });

  test("are recognised from a BLQ flag column, whose DV is never taken as the LLOQ", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT", "BQLFLAG"],
      rows: [
        ["1", "0", "", "100", ""],
        ["1", "1", "5.5", "0", "N"],
        ["1", "24", "0.1", "0", "Y"],
        ["1", "30", "", "0", "yes"],
      ],
    };
    const dataset = buildDataset(table, { ...base, mapping: { BLQ: "BQLFLAG" } });
    expect(dataset.values.BLQ).toEqual([0, 0, 1, 1]);
    expect(dataset.values.DV).toEqual([null, 5.5, 0, 0]);
    expect(dataset.values.LLOQ).toEqual([null, null, null, null]);
    expect(dataset.values.MDV).toEqual([1, 0, 0, 0]);
  });

  test("a flag that is not a yes or no names the column and rows", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT", "BLQ"],
      rows: [
        ["1", "0", "", "100", "0"],
        ["1", "1", "5.5", "0", "maybe"],
      ],
    };
    expect(problemsOf(table, base)).toEqual([
      "Column BLQ: row 2 is not a BLQ flag (use 1 or 0, Y or N, yes or no, true or false).",
    ]);
  });

  test("no BLQ columns are added when nothing is below the LLOQ", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT"],
      rows: [
        ["1", "0", "", "100"],
        ["1", "1", "2", "0"],
      ],
    };
    expect(buildDataset(table, base).columns.map((c) => c.name)).not.toContain("BLQ");
  });
});
