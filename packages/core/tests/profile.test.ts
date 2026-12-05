// The Dataset Profile (M1-7), through the Tool runner with real R: what it
// reports, the plots it saves in the Project, and that it holds aggregates
// only, never row-level values (ADR-0002).
import { execFile } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  tools,
  type DatasetProfile,
  type Project,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";

let runner: ToolRunner;
beforeAll(() => {
  runner = createRunner();
});
afterAll(async () => {
  await runner.close();
});

/**
 * Three subjects with distinctive values: one BLQ sample (7101), one missing
 * concentration (7102), a second dose sampled 0.25 h after it (7103), a
 * constant covariate (WT) and a time-varying one (CRCL) that one subject lacks.
 */
const TABLE = `ID,TIME,DV,AMT,WT,CRCL
7101,0,.,100,71.3,88.1
7101,0.5,3.17,0,71.3,88.1
7101,2,5.43,0,71.3,88.1
7101,8,1.91,0,71.3,84.6
7101,24,<0.05,0,71.3,84.6
7102,0,.,100,64.9,102.7
7102,0.5,2.66,0,64.9,102.7
7102,2,6.02,0,64.9,102.7
7102,8,.,0,64.9,102.7
7102,24,0.212,0,64.9,102.7
7103,0,.,150,82.6,.
7103,0.5,4.48,0,82.6,.
7103,2,8.91,0,82.6,.
7103,8,3.35,0,82.6,.
7103,20,.,150,82.6,.
7103,20.25,2.04,0,82.6,.
7103,24,1.27,0,82.6,.
`;

const UNITS = { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg", CRCL: "mL/min" };

/** The quantified concentrations (BLQ and missing left out), and each subject's first WT. */
const DV = [3.17, 5.43, 1.91, 2.66, 6.02, 0.212, 4.48, 8.91, 3.35, 2.04, 1.27];
const WT = [71.3, 64.9, 82.6];

const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs: readonly number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
};

async function projectWithDataset(): Promise<Project> {
  const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-profile-")));
  const file = join(await mkdtemp(join(tmpdir(), "pkh-profile-src-")), "data.csv");
  await writeFile(file, TABLE);
  const run = await runner.run(project, "import-dataset", {
    file,
    origin: "simulated",
    units: UNITS,
    route: "extravascular",
  });
  expect(run.status, run.error?.message).toBe("succeeded");
  return project;
}

describe.runIf(inject("rAvailable"))("pkh profile", () => {
  let project: Project;
  let run: RunRecord;
  let profile: DatasetProfile;
  beforeAll(async () => {
    project = await projectWithDataset();
    run = await runner.run(project, "profile-dataset", {});
    expect(run.status, run.error?.message).toBe("succeeded");
    profile = run.output as DatasetProfile;
  }, 60_000);

  test("is recorded as a Run of the Dataset it profiled", () => {
    expect(run.tool.name).toBe("profile-dataset");
    expect(run.datasetFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(run.versions.r).not.toBeNull();
    expect(run.summary).toBe(
      "Profile of 3 subjects, 4 doses and 12 observations (1 BLQ); plots in profile/",
    );
  });

  test("reports structure, counts, units, missing values and sampling times", () => {
    expect(profile).toMatchObject({
      origin: "simulated",
      route: "extravascular",
      records: 17,
      subjects: 3,
      doses: 4,
      observations: 12,
      blq: 1,
      perSubject: { observations: { min: 3, max: 5 }, doses: { min: 1, max: 2 } },
      samplingTimes: {
        unit: "h",
        time: { min: 0.5, max: 24 },
        timeAfterDose: { min: 0.25, max: 24 },
      },
    } satisfies Partial<DatasetProfile>);
    expect(profile.columns.map((c) => [c.name, c.unit, c.basis, c.missing])).toEqual([
      ["ID", null, "records", 0],
      ["TIME", "h", "records", 0],
      ["DV", "mg/L", "observation-records", 1],
      ["AMT", "mg", "dose-records", 0],
      ["EVID", null, "records", 0],
      ["MDV", null, "records", 0],
      ["BLQ", null, "records", 0],
      ["LLOQ", "mg/L", "blq-records", 0],
      ["WT", "kg", "subjects", 0],
      ["CRCL", "mL/min", "subjects", 1],
    ]);
  });

  test("summarises each value column, leaving BLQ records out of the concentrations", () => {
    const column = (name: string) => profile.columns.find((c) => c.name === name);
    const dv = column("DV")?.statistics;
    expect(dv?.n).toBe(DV.length);
    expect(dv?.mean).toBeCloseTo(mean(DV), 10);
    expect(dv?.sd).toBeCloseTo(sd(DV), 10);
    expect(dv?.min).toBe(0.212);
    expect(dv?.max).toBe(8.91);
    expect(column("AMT")?.statistics).toMatchObject({ n: 4, mean: 125, min: 100, max: 150 });
    expect(column("WT")?.statistics?.mean).toBeCloseTo(mean(WT), 10);
    expect(column("WT")?.timeVarying).toBe(false);
    expect(column("CRCL")?.statistics).toMatchObject({ n: 2, min: 88.1, max: 102.7 });
    expect(column("CRCL")?.timeVarying).toBe(true);
    expect(column("LLOQ")?.statistics).toMatchObject({ n: 1, min: 0.05, max: 0.05 });
    expect(column("ID")?.statistics).toBeNull();
    expect(column("EVID")?.statistics).toBeNull();
  });

  test("saves mean and individual concentration–time plots in the Project, committed with the Run", async () => {
    expect(profile.plots).toEqual({
      mean: "profile/mean-concentration-time.svg",
      individual: "profile/individual-concentration-time.svg",
    });
    expect(run.files).toEqual(
      expect.arrayContaining([profile.plots.mean, profile.plots.individual]),
    );
    for (const path of [profile.plots.mean, profile.plots.individual]) {
      expect(await project.readText(path)).toContain("<svg");
    }
    const { stdout } = await promisify(execFile)("git", ["status", "--porcelain"], {
      cwd: project.root,
    });
    expect(stdout).toBe("");
  });

  test("contains no row-level values, in its output or in what the Agent sees", () => {
    const agentView = tools.get("profile-dataset")?.agentView(profile);
    for (const view of [profile, agentView]) {
      const numbers = numbersIn(view);
      // No subject ID appears at all.
      for (const id of [7101, 7102, 7103]) {
        expect(numbers.filter((n) => n.value === id)).toEqual([]);
      }
      // A recorded value appears only where an aggregate equals it: a minimum,
      // maximum or median.
      const recorded = new Set([...DV, ...WT, 88.1, 84.6, 102.7, 100, 150]);
      const quoted = numbers.filter((n) => recorded.has(n.value));
      expect(quoted.length).toBeGreaterThan(0);
      for (const { key } of quoted) expect(key).toMatch(/^(min|max|median)$/);
    }
  });
});

test.runIf(inject("rAvailable"))(
  "describes concentrations by observed records only: a value on a record with MDV 1 is left out",
  async () => {
    const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-profile-mdv-")));
    const file = join(await mkdtemp(join(tmpdir(), "pkh-profile-mdv-src-")), "data.csv");
    await writeFile(
      file,
      "ID,TIME,DV,AMT,EVID,MDV\n1,0,.,100,1,1\n1,1,5.2,0,0,0\n1,2,99.9,0,0,1\n1,4,3.1,0,0,0\n",
    );
    const imported = await runner.run(project, "import-dataset", {
      file,
      origin: "simulated",
      units: { TIME: "h", DV: "mg/L", AMT: "mg" },
    });
    expect(imported.status, imported.error?.message).toBe("succeeded");
    const run = await runner.run(project, "profile-dataset", {});
    expect(run.status, run.error?.message).toBe("succeeded");
    const profile = run.output as DatasetProfile;
    expect(profile.observations).toBe(2);
    expect(profile.columns.find((c) => c.name === "DV")).toMatchObject({
      total: 3,
      missing: 0,
      statistics: { n: 2, max: 5.2 },
    });
  },
);

test("fails without a Dataset, explaining how to import one", async () => {
  const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-profile-empty-")));
  const run = await runner.run(project, "profile-dataset", {});
  expect(run.status).toBe("failed");
  expect(run.summary).toBe("This Project has no Dataset yet. Import one first with `pkh import`.");
});

/** Every number in a JSON value, with the key it sits under. */
function numbersIn(value: unknown, key = ""): { key: string; value: number }[] {
  if (typeof value === "number") return [{ key, value }];
  if (Array.isArray(value)) return value.flatMap((item) => numbersIn(item, key));
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([k, v]) => numbersIn(v, k));
  }
  return [];
}
