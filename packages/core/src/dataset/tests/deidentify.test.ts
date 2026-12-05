import { describe, expect, test } from "vitest";
import {
  DatasetError,
  deidentify,
  type DeidentifyOptions,
  type Deidentification,
  type Table,
} from "../index.ts";

const units = { TIME: "h", DV: "mg/L", AMT: "mg" };

function ready(
  table: Table,
  options: DeidentifyOptions,
): Extract<Deidentification, { status: "ready" }> {
  const result = deidentify(table, options);
  if (result.status !== "ready") {
    throw new Error(`expected ready, got suspected ${JSON.stringify(result.suspected)}`);
  }
  return result;
}

function problemsOf(table: Table, options: DeidentifyOptions): string[] {
  try {
    deidentify(table, options);
  } catch (error) {
    if (error instanceof DatasetError) return [...error.problems];
    throw error;
  }
  throw new Error("expected deidentify to fail");
}

function column(table: Table, name: string): string[] {
  const index = table.columns.indexOf(name);
  if (index < 0) throw new Error(`no column ${name}`);
  return table.rows.map((row) => row[index] ?? "");
}

/** Two patients with calendar sampling times, as a hospital spreadsheet might hold them. */
const hospital: Table = {
  columns: ["MRN", "Patient Name", "DOB", "SampleTime", "Conc", "Dose", "Notes"],
  rows: [
    ["H0012345", "Ravi Kumar", "1960-03-15", "2024-03-14 08:00", "", "1000", "loading dose given"],
    ["H0012345", "Ravi Kumar", "1960-03-15", "2024-03-14 09:30", "21.4", "0", ""],
    ["H0012345", "Ravi Kumar", "1960-03-15", "2024-03-15 07:45", "8.2", "0", "trough"],
    ["H0099881", "Asha Rao", "1985-11-02", "2024-04-01 22:00", "", "750", ""],
    ["H0099881", "Asha Rao", "1985-11-02", "2024-04-02 01:00", "12.5", "0", "after midnight"],
  ],
};
const hospitalOptions: DeidentifyOptions = {
  mapping: { ID: "MRN", TIME: "SampleTime", DV: "Conc", AMT: "Dose" },
  units,
};

describe("deidentify", () => {
  test("drops name and free-text columns and says why", () => {
    const result = ready(hospital, hospitalOptions);
    expect(result.table.columns).toEqual(["MRN", "AGE", "SampleTime", "Conc", "Dose"]);
    expect(result.changes).toEqual([
      {
        column: "MRN",
        action: "renumbered",
        detail: "patient IDs replaced by sequential numbers 1–2; the original IDs are not kept",
      },
      { column: "Patient Name", action: "dropped", detail: "holds names" },
      {
        column: "DOB",
        action: "converted",
        detail: "date of birth → AGE, completed years at each subject's first dose",
      },
      {
        column: "SampleTime",
        action: "converted",
        detail: "calendar dates and times → h since each subject's first dose",
      },
      { column: "Notes", action: "dropped", detail: "holds free text" },
    ]);
  });

  test("replaces patient IDs with sequential numbers in order of first appearance", () => {
    const result = ready(hospital, hospitalOptions);
    expect(column(result.table, "MRN")).toEqual(["1", "1", "1", "2", "2"]);
  });

  test("turns calendar dates and times into time since each subject's first dose", () => {
    const result = ready(hospital, hospitalOptions);
    expect(column(result.table, "SampleTime")).toEqual(["0", "1.5", "23.75", "0", "3"]);
    expect(result.units).toEqual({ ...units, AGE: "y" });
  });

  test("turns date of birth into completed years at the first dose", () => {
    const result = ready(hospital, hospitalOptions);
    // 1960-03-15 → 2024-03-14 is one day short of 64 years; 1985-11-02 → 2024-04-01 is 38.
    expect(column(result.table, "AGE")).toEqual(["63", "63", "63", "38", "38"]);
  });

  test("counts a birthday reached on the first-dose day, and 29 February birthdays", () => {
    const table: Table = {
      columns: ["ID", "DOB", "TIME", "DV", "AMT"],
      rows: [
        ["1", "2000-06-10", "2024-06-10 08:00", "", "100"],
        ["2", "2000-02-29", "2023-02-28 08:00", "", "100"],
        ["3", "2000-02-29", "2023-03-01 08:00", "", "100"],
      ],
    };
    expect(column(ready(table, { units }).table, "AGE")).toEqual(["24", "22", "23"]);
  });

  test("combines a date column and a clock-time column into TIME", () => {
    const table: Table = {
      columns: ["ID", "Date", "Clock", "DV", "AMT"],
      rows: [
        ["7", "14/03/2024", "20:00", "", "500"],
        ["7", "15/03/2024", "08:30", "4.1", "0"],
      ],
    };
    const result = ready(table, { mapping: { TIME: "Clock" }, units });
    expect(result.table.columns).toEqual(["ID", "Clock", "DV", "AMT"]);
    expect(column(result.table, "Clock")).toEqual(["0", "12.5"]);
    expect(result.changes).toContainEqual({
      column: "Date",
      action: "converted",
      detail: "calendar dates combined with Clock into time since each subject's first dose",
    });
  });

  test("converts other date columns in TIME's unit, from the same first dose", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT", "Admitted"],
      rows: [
        ["1", "2024-01-02 06:00", "", "100", "2024-01-01"],
        ["1", "2024-01-02 18:00", "3", "0", "2024-01-01"],
      ],
    };
    const result = ready(table, { units: { ...units, TIME: "d" } });
    expect(column(result.table, "TIME")).toEqual(["0", "0.5"]);
    expect(column(result.table, "Admitted")).toEqual(["-1.25", "-1.25"]);
    expect(result.units.Admitted).toBe("d");
  });

  test("reads day/month order from the data, and asks when the data cannot tell", () => {
    const dayFirst: Table = {
      columns: ["ID", "TIME", "DV", "AMT"],
      rows: [
        ["1", "02/03/2024 08:00", "", "100"],
        ["1", "13/03/2024 08:00", "2", "0"],
      ],
    };
    expect(column(ready(dayFirst, { units }).table, "TIME")).toEqual(["0", "264"]);

    const ambiguous: Table = { ...dayFirst, rows: dayFirst.rows.slice(0, 1) };
    expect(problemsOf(ambiguous, { units })).toEqual([
      "Column TIME: the dates could be day/month or month/day. Say which with the date order (dmy or mdy).",
    ]);
    expect(column(ready(ambiguous, { units, dateOrder: "mdy" }).table, "TIME")).toEqual(["0"]);
  });

  test("flags columns that look like Identifiers and blocks until each is decided", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT", "Phone", "Contact", "Ward", "Lab", "WT", "Initials"],
      rows: [
        [
          "1",
          "0",
          "",
          "100",
          "+91 98765 43210",
          "ravi@example.org",
          "UHID/2023/00042",
          "4455667",
          "70",
          "RK",
        ],
        [
          "1",
          "1",
          "5",
          "0",
          "+91 98765 43210",
          "ravi@example.org",
          "UHID/2023/00042",
          "4455667",
          "70",
          "RK",
        ],
      ],
    };
    const result = deidentify(table, { units: { ...units, WT: "kg" } });
    expect(result.status).toBe("blocked");
    expect(result.suspected).toEqual([
      { column: "Phone", reason: "its name suggests an Identifier, and it holds phone numbers" },
      {
        column: "Contact",
        reason: "its name suggests an Identifier, and it holds email addresses",
      },
      { column: "Ward", reason: "it holds hospital or registration numbers" },
      { column: "Lab", reason: "it holds long digit sequences such as phone or hospital numbers" },
    ]);
    // "Initials" is a name column: always dropped, never a decision.
    expect(result.changes).toContainEqual({
      column: "Initials",
      action: "dropped",
      detail: "holds names",
    });
    expect(result).not.toHaveProperty("table");

    const decided = ready(table, {
      units: { ...units, WT: "kg" },
      decisions: { Phone: "drop", Contact: "drop", Ward: "drop", Lab: "keep" },
    });
    expect(decided.table.columns).toEqual(["ID", "TIME", "DV", "AMT", "Lab", "WT"]);
    expect(decided.changes).toContainEqual({
      column: "Phone",
      action: "dropped",
      detail: "your decision (its name suggests an Identifier, and it holds phone numbers)",
    });
    expect(decided.changes).toContainEqual({
      column: "Lab",
      action: "kept",
      detail: "your decision (it holds long digit sequences such as phone or hospital numbers)",
    });
  });

  test("flags hospital-number column names and six-digit codes, whatever the values look like", () => {
    const columns = ["PatientID", "IP Number", "UHIDNo", "Hosp_Num", "CR No", "Ref"];
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT", ...columns],
      rows: [["1", "0", "", "100", "7", "8", "9", "10", "11", "204518"]],
    };
    expect(deidentify(table, { units }).suspected.map((s) => s.column)).toEqual(columns);
  });

  test("flags a column named as a date that holds numbers, which may be encoded dates", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT", "Collection Date"],
      rows: [
        ["1", "0", ".", "100", "45367"],
        ["1", "1", "5.2", "0", "45367"],
      ],
    };
    expect(deidentify(table, { units }).suspected).toEqual([
      { column: "Collection Date", reason: "its name suggests an Identifier" },
    ]);
  });

  test("counts EVID written as 1.0 as a dose", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT", "EVID"],
      rows: [
        ["1", "2024-01-02 06:00", "", "100", "1.0"],
        ["1", "2024-01-02 08:00", "3", "0", "0.0"],
      ],
    };
    expect(column(ready(table, { units }).table, "TIME")).toEqual(["0", "2"]);
  });

  test("refuses a TIME column where some dates have a time of day and others do not", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT"],
      rows: [
        ["1", "2024-01-02 06:00", "", "100"],
        ["1", "2024-01-03", "3", "0"],
      ],
    };
    expect(problemsOf(table, { units })).toEqual([
      "Column TIME: row 2 has a date but no time of day, unlike the rest of the column.",
    ]);
  });

  test("flags single-word text outside the standard columns, which could be names", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT", "Who"],
      rows: [["1", "0", "BLQ", "100", "Ravi"]],
    };
    expect(deidentify(table, { units }).suspected).toEqual([
      { column: "Who", reason: "it holds text that could be names" },
    ]);
  });

  test("refuses decisions for columns that are always removed or do not exist", () => {
    expect(
      problemsOf(hospital, {
        ...hospitalOptions,
        decisions: { "Patient Name": "keep", Bed: "drop" },
      }),
    ).toEqual([
      "Column Patient Name holds names and is always dropped; it cannot be kept.",
      "A decision was given for Bed, which is not a column of the file.",
    ]);
  });

  test("never quotes a value in a problem, because the value may be an Identifier", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT"],
      rows: [
        ["H001", "2024-03-14 08:00", "", "100"],
        ["H001", "Ravi's sample", "3", "0"],
      ],
    };
    const problems = problemsOf(table, { units });
    expect(problems).toEqual([
      "Column TIME: row 2 is not a calendar date or time like the rest of the column.",
    ]);
  });

  test("leaves a public NONMEM-style table as it is, apart from listing the ID check", () => {
    const table: Table = {
      columns: ["ID", "TIME", "DV", "AMT", "WT"],
      rows: [
        ["1", "0", ".", "320", "79.6"],
        ["1", "0.5", "6.5", "0", "79.6"],
        ["2", "0", ".", "300", "72.4"],
      ],
    };
    const result = ready(table, { units: { ...units, WT: "kg" } });
    expect(result.table).toEqual(table);
    expect(result.changes).toEqual([
      {
        column: "ID",
        action: "renumbered",
        detail: "patient IDs replaced by sequential numbers 1–2; the original IDs are not kept",
      },
    ]);
  });
});
