// The pre-import Profile (M2-11): the aggregate view of an original file that
// the Agent proposes a column mapping from, before anything is imported.
// D36's Identifier detection runs first, so suspected Identifier, date and
// ID-like columns show their name and kind only: never a value, a row or a
// statistic (ADR-0002, D35).
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  DATASET_FILES,
  initProject,
  tools,
  type FileProfile,
  type Project,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";

/**
 * A hospital spreadsheet with every kind of Identifier: names, numeric
 * hospital numbers, subject numbers under an ID-like name, calendar dates,
 * dates of birth, a date encoded as yyyymmdd and one as a spreadsheet serial
 * number, and a coded text column. Every value below is distinctive, so the
 * test can look for it in the Profile.
 */
const TABLE = `Patient Name,Hosp No,Subject,Sample Date,DOB,Dosing Date,Collection Date,Sex,Time (h),Conc (ng/mL),Dose_mg,WT
Ramesh Kumar,4829173,48213,2024-03-15,1961-07-04,20240316,45367,M,0,.,250,71.35
Ramesh Kumar,4829173,48213,2024-03-15,1961-07-04,20240316,45367,M,1.5,12.41,0,71.35
Ramesh Kumar,4829173,48213,2024-03-16,1961-07-04,20240316,45368,M,24,BLQ,0,71.35
Sunita Devi,5937208,48214,2024-04-02,1975-11-23,20240402,45384,F,0,.,250,58.15
Sunita Devi,5937208,48214,2024-04-02,1975-11-23,20240402,45384,F,1.5,15.93,0,58.15
Sunita Devi,5937208,48214,2024-04-03,1975-11-23,20240402,45385,F,24,<0.5,0,
`;

/** Every value of the columns that must show their name and kind only. */
const IDENTIFYING = [
  "Ramesh Kumar",
  "Sunita Devi",
  "4829173",
  "5937208",
  "48213",
  "48214",
  "2024-03-15",
  "2024-03-16",
  "2024-04-02",
  "2024-04-03",
  "1961-07-04",
  "1975-11-23",
  "20240316",
  "20240402",
  "45367",
  "45368",
  "45384",
  "45385",
];

let runner: ToolRunner;
beforeAll(() => {
  runner = createRunner();
});
afterAll(async () => {
  await runner.close();
});

describe.runIf(inject("rAvailable"))("the pre-import Profile of an original file", () => {
  let project: Project;
  let file: string;
  let run: RunRecord;
  let profile: FileProfile;
  beforeAll(async () => {
    project = await initProject(await mkdtemp(join(tmpdir(), "pkh-file-profile-")));
    file = join(await mkdtemp(join(tmpdir(), "pkh-file-profile-src-")), "ward 7 levels.csv");
    await writeFile(file, TABLE);
    run = await runner.run(project, "profile-file", { file });
    expect(run.status, run.error?.message).toBe("succeeded");
    profile = run.output as FileProfile;
  }, 60_000);

  const column = (name: string) => profile.columns.find((c) => c.name === name);

  test("describes every column by name, kind, unit in its header and missing values", () => {
    expect(profile.rows).toBe(6);
    expect(profile.columns.map((c) => [c.name, c.kind, c.unit, c.missing])).toEqual([
      ["Patient Name", "text", null, 0],
      ["Hosp No", "number", null, 0],
      ["Subject", "number", null, 0],
      ["Sample Date", "date", null, 0],
      ["DOB", "date", null, 0],
      ["Dosing Date", "number", null, 0],
      ["Collection Date", "number", null, 0],
      ["Sex", "text", null, 0],
      ["Time (h)", "number", "h", 0],
      ["Conc (ng/mL)", "number", "ng/mL", 2],
      ["Dose_mg", "number", "mg", 0],
      ["WT", "number", null, 1],
    ]);
  });

  test("treats suspected Identifier, date and ID-like columns as Identifiers, without statistics", () => {
    for (const name of [
      "Patient Name",
      "Hosp No",
      "Subject",
      "Sample Date",
      "DOB",
      "Dosing Date",
      "Collection Date",
      "Sex",
    ]) {
      expect(column(name)?.identifier, name).toEqual(expect.any(String));
      expect(column(name)?.statistics, name).toBeNull();
    }
  });

  test("summarises the other number columns in R, counting BLQ markers apart", () => {
    for (const name of ["Time (h)", "Conc (ng/mL)", "Dose_mg", "WT"]) {
      expect(column(name)?.identifier, name).toBeNull();
    }
    expect(column("Conc (ng/mL)")).toMatchObject({
      blq: 2,
      statistics: { n: 2, min: 12.41, max: 15.93 },
    });
    expect(column("Conc (ng/mL)")?.statistics?.mean).toBeCloseTo((12.41 + 15.93) / 2, 10);
    expect(column("Dose_mg")?.statistics).toMatchObject({ n: 6, min: 0, max: 250 });
    expect(column("WT")?.statistics).toMatchObject({ n: 5, min: 58.15, max: 71.35 });
    expect(column("Time (h)")?.blq).toBe(0);
    expect(run.versions.r).not.toBeNull();
  });

  test("suggests a mapping from the column names, for the Agent to start from", () => {
    expect(profile.suggestions).toEqual([
      { standard: "ID", column: "Subject", unit: null },
      { standard: "TIME", column: "Time (h)", unit: "h" },
      { standard: "DV", column: "Conc (ng/mL)", unit: "ng/mL" },
      { standard: "AMT", column: "Dose_mg", unit: "mg" },
    ]);
  });

  test("holds no value of an Identifier column, in its output, what the Agent sees or the Run", () => {
    const agentView = tools.get("profile-file")?.agentView(profile);
    // Fingerprints are hexadecimal, so a digit string could turn up in one by chance.
    const text = (value: unknown) => JSON.stringify(value).replace(/sha256:[0-9a-f]{64}/g, "");
    const recorded = text(run);
    for (const shown of [text(profile), text(agentView), recorded]) {
      for (const value of IDENTIFYING) expect(shown).not.toContain(value);
      for (const value of ["Ramesh", "Sunita", "1961", "1975"]) expect(shown).not.toContain(value);
    }
    // The file's path may name the ward or a patient: only its fingerprint is recorded.
    expect(recorded).not.toContain("ward 7");
    expect(run.datasetFingerprint).toBe(profile.sourceFingerprint);
  });

  test("writes nothing but its Run: no Dataset is imported", async () => {
    expect(run.files).toEqual([]);
    const datasetFolder = DATASET_FILES.table.split("/")[0] ?? "";
    expect(await readdir(project.root)).not.toContain(datasetFolder);
  });
});

test.runIf(inject("rAvailable"))(
  "treats long whole numbers and years as Identifiers whatever the column's name",
  async () => {
    const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-file-profile-num-")));
    const file = join(await mkdtemp(join(tmpdir(), "pkh-file-profile-num-src-")), "levels.csv");
    // Five-digit hospital numbers, spreadsheet serial dates and years of birth
    // under names that say nothing, and a serial date in a TIME column.
    await writeFile(
      file,
      "Reg,Sampled On,YOB,TIME,Conc,Dose,CRCL\n" +
        "48213,45367,1961,45367,12000,250,88.5\n" +
        "48214,45368,1975,45368,15500,0,102.25\n",
    );
    const run = await runner.run(project, "profile-file", { file });
    expect(run.status, run.error?.message).toBe("succeeded");
    const profile = run.output as FileProfile;
    const byName = new Map(profile.columns.map((c) => [c.name, c]));
    for (const name of ["Reg", "Sampled On", "YOB", "TIME"]) {
      expect(byName.get(name)?.identifier, name).toEqual(expect.any(String));
      expect(byName.get(name)?.statistics, name).toBeNull();
    }
    // Large concentrations and amounts are measurements; other covariates are summarised.
    for (const name of ["Conc", "Dose", "CRCL"]) {
      expect(byName.get(name)?.identifier, name).toBeNull();
      expect(byName.get(name)?.statistics?.n, name).toBe(2);
    }
    const shown = JSON.stringify(profile).replace(/sha256:[0-9a-f]{64}/, "");
    for (const value of ["48213", "45367", "1961", "1975"]) expect(shown).not.toContain(value);
  },
);

test("refuses a relative path without recording a Run", async () => {
  const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-file-profile-rel-")));
  await expect(runner.run(project, "profile-file", { file: "data.csv" })).rejects.toThrow(
    /absolute path/,
  );
});
