import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  buildDataset,
  DatasetError,
  decodeDataset,
  encodeDataset,
  fingerprintFile,
  readTable,
  summarizeDataset,
  type BuildDatasetOptions,
  type Table,
} from "../index.ts";

const nonmem: Table = {
  columns: ["ID", "TIME", "DV", "AMT", "EVID", "MDV", "WT"],
  rows: [
    ["1", "0", ".", "320", "1", "1", "79.6"],
    ["1", "0.5", "6.5", "0", "0", "0", "79.6"],
    ["1", "2", "9.1", "0", "0", "0", "79.6"],
    ["2", "0", ".", "300", "1", "1", "72.4"],
    ["2", "1", "8.0", "0", "0", "0", "72.4"],
  ],
};

const options: BuildDatasetOptions = {
  units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
  origin: "public",
  sourceFingerprint: "sha256:abc",
};

function problemsOf(table: Table, opts: BuildDatasetOptions): string[] {
  try {
    buildDataset(table, opts);
  } catch (error) {
    if (error instanceof DatasetError) return [...error.problems];
    throw error;
  }
  throw new Error("expected buildDataset to fail");
}

describe("buildDataset", () => {
  test("keeps a NONMEM-style table, with units on every value column", () => {
    const dataset = buildDataset(nonmem, options);
    expect(dataset.columns).toEqual([
      { name: "ID", unit: null },
      { name: "TIME", unit: { symbol: "h", dimension: "time" } },
      { name: "DV", unit: { symbol: "mg/L", dimension: "concentration" } },
      { name: "AMT", unit: { symbol: "mg", dimension: "mass" } },
      { name: "EVID", unit: null },
      { name: "MDV", unit: null },
      { name: "WT", unit: { symbol: "kg", dimension: "mass" } },
    ]);
    expect(dataset.values.DV).toEqual([null, 6.5, 9.1, null, 8]);
    expect(dataset.origin).toBe("public");
    expect(summarizeDataset(dataset)).toEqual({ subjects: 2, doses: 2, observations: 3, blq: 0 });
  });

  test("maps source columns onto the standard layout and derives EVID and MDV", () => {
    const table: Table = {
      columns: ["Subject", "Time", "conc", "Dose"],
      rows: [
        ["7", "0", "", "100"],
        ["7", "1", "3.2", "0"],
      ],
    };
    const dataset = buildDataset(table, {
      ...options,
      mapping: { ID: "Subject", TIME: "Time", DV: "conc", AMT: "Dose" },
      units: { TIME: "h", DV: "ng/mL", AMT: "mg" },
    });
    expect(dataset.columns.map((c) => c.name)).toEqual(["ID", "TIME", "DV", "AMT", "EVID", "MDV"]);
    expect(dataset.values.EVID).toEqual([1, 0]);
    expect(dataset.values.MDV).toEqual([1, 0]);
  });

  test("requires a unit for every value column, naming each one", () => {
    expect(problemsOf(nonmem, { ...options, units: { TIME: "h", DV: "mg/L" } })).toEqual([
      "Column AMT needs a unit (a mass unit such as mg, ug, ng, kg or an amount unit such as mmol, umol, nmol).",
      expect.stringMatching(/^Column WT needs a unit \(a time unit such as h, min, d or .*\)\.$/),
    ]);
  });

  test("rejects units of the wrong kind and units for columns that take none", () => {
    const problems = problemsOf(nonmem, {
      ...options,
      units: { ...options.units, DV: "mg", EVID: "h", HT: "cm" },
    });
    expect(problems).toEqual([
      'Column DV: "mg" is a mass unit; expected a concentration unit such as mg/L, ug/mL, ng/mL, umol/L.',
      "Column EVID takes no unit.",
      "A unit was given for HT, which is not a column of the Dataset.",
    ]);
  });

  test("requires ID, TIME, DV and AMT", () => {
    const table: Table = { columns: ["ID", "TIME"], rows: [["1", "0"]] };
    expect(problemsOf(table, { ...options, units: { TIME: "h" } })).toEqual([
      "The Dataset needs a DV column: map one with DV=<source column>.",
      "The Dataset needs an AMT column: map one with AMT=<source column>.",
    ]);
  });

  test("rejects a mapping to a column the file does not have", () => {
    expect(problemsOf(nonmem, { ...options, mapping: { DV: "Conc" } })).toEqual([
      'DV is mapped to "Conc", which is not a column of the file (columns: ID, TIME, DV, AMT, EVID, MDV, WT).',
    ]);
  });

  test("keeps infusion durations in DUR, in TIME's unit", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT", "Infusion"],
      rows: [
        ["1", "0", ".", "100", "30"],
        ["1", "60", "4.2", "0", ""],
      ],
    };
    const opts = { ...options, mapping: { DUR: "Infusion" } };
    const dataset = buildDataset(table, { ...opts, units: { TIME: "min", DV: "mg/L", AMT: "mg" } });
    expect(dataset.columns.find((c) => c.name === "DUR")).toEqual({
      name: "DUR",
      unit: { symbol: "min", dimension: "time" },
    });
    expect(dataset.values.DUR).toEqual([30, null]);
    const units = { TIME: "min", DV: "mg/L", AMT: "mg" };
    expect(problemsOf(table, { ...opts, units: { ...units, DUR: "h" } })).toEqual([
      "Column DUR takes TIME's unit; give that one instead.",
    ]);
    expect(
      problemsOf({ ...table, rows: [["1", "0", ".", "100", "-1"]] }, { ...opts, units }),
    ).toEqual([
      "Column DUR (file column Infusion): row 1 is negative; an infusion's duration is 0 or more.",
    ]);
  });

  test("reports non-numeric values without quoting them, subjects without a dose and times that go backwards", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT"],
      rows: [
        ["1", "0", "", "100"],
        ["1", "2", "high", "0"],
        ["1", "1", "4", "0"],
        ["2", "0", "5", "0"],
      ],
    };
    expect(problemsOf(table, { ...options, units: { TIME: "h", DV: "mg/L", AMT: "mg" } })).toEqual([
      "Column DV: row 2 is not a number.",
      "Column TIME: row 3 is earlier than row 2 of the same subject; times must not decrease within a subject.",
      "Column AMT: the subject first seen at row 4 has no dose record (no row with an amount above 0).",
    ]);
  });
});

describe("encodeDataset and decodeDataset", () => {
  test("round-trip a Dataset through its stored files", () => {
    const dataset = buildDataset(nonmem, options);
    const files = encodeDataset(dataset);
    expect(files.csv.split("\n")[1]).toBe("1,0,.,320,1,1,79.6");
    expect(decodeDataset(files.csv, files.metadata)).toEqual(dataset);
  });
});

describe("reading a source file", () => {
  test("reads CSV and TSV, and fingerprints the file with SHA-256", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pkh-dataset-"));
    const csv = join(dir, "data.csv");
    const tsv = join(dir, "data.tsv");
    await writeFile(csv, "﻿ID,TIME\n1,0\n\n1,2\n");
    await writeFile(tsv, "ID\tTIME\n1\t0\n");
    expect(await readTable(csv)).toEqual({
      columns: ["ID", "TIME"],
      rows: [
        ["1", "0"],
        ["1", "2"],
      ],
    });
    expect(await readTable(tsv)).toEqual({ columns: ["ID", "TIME"], rows: [["1", "0"]] });
    expect(await fingerprintFile(tsv)).toBe(
      "sha256:54db9d878abd03dc07112c04c81c4ee239874ac6f350dd61de632dbedc218fcd",
    );
  });

  test("explains an unreadable file without its path or its contents, which may hold Identifiers", async () => {
    const dir = join(await mkdtemp(join(tmpdir(), "pkh-dataset-")), "Ravi Kumar");
    const broken = join(`${dir}.csv`);
    await writeFile(broken, 'ID,NAME\n1,Ravi "RK" Kumar\n');
    await expect(readTable(broken)).rejects.toThrow(
      new DatasetError([
        "The file is not a valid CSV or TSV table (INVALID_OPENING_QUOTE, line 2).",
      ]),
    );
    await expect(readTable(join(dir, "missing.csv"))).rejects.toThrow(
      new DatasetError(["The file could not be read (ENOENT)."]),
    );
    await expect(fingerprintFile(join(dir, "missing.csv"))).rejects.toThrow(
      new DatasetError(["The file could not be read (ENOENT)."]),
    );
  });
});
