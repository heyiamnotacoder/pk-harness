// Friendly import (M1-6), through the Tool runner: mapping suggestions in the
// preview, the mapping saved in the Project and reusable as a mapping file,
// BLQ values counted, and a student's single-dose table imported from dose
// options and analysed by NCA.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  parseImportMapping,
  type ImportDatasetOutput,
  type ImportDatasetPreview,
  type NcaOutput,
  type Project,
  type ToolRunner,
} from "@pkh/core";

let runner: ToolRunner;
beforeAll(() => {
  runner = createRunner();
});
afterAll(async () => {
  await runner.close();
});

async function fileWith(name: string, text: string): Promise<string> {
  const file = join(await mkdtemp(join(tmpdir(), "pkh-friendly-src-")), name);
  await writeFile(file, text);
  return file;
}

async function newProject(): Promise<Project> {
  return initProject(await mkdtemp(join(tmpdir(), "pkh-friendly-")));
}

/** A student's table: one subject, no ID and no dose records, units in the headers. */
const STUDENT = `Time (h),Conc (mg/L)
0.5,4.8
1,7.6
2,9.0
4,7.4
8,4.4
12,2.6
24,0.55
`;

describe("mapping suggestions", () => {
  test("the preview lists the file's columns and suggests a mapping, with units from the headers", async () => {
    const file = await fileWith("levels.csv", STUDENT);
    const preview = (await runner.preview(await newProject(), "import-dataset", {
      file,
      origin: "public",
      units: {},
      dose: { amount: 100 },
    })) as ImportDatasetPreview;
    expect(preview.columns).toEqual(["Time (h)", "Conc (mg/L)"]);
    expect(preview.suggestions).toEqual([
      { standard: "TIME", column: "Time (h)", unit: "h" },
      { standard: "DV", column: "Conc (mg/L)", unit: "mg/L" },
    ]);
    expect(preview.ready).toBe(false);
  });
});

describe("a single-dose time–concentration table", () => {
  const input = (file: string) => ({
    file,
    origin: "public",
    mapping: { TIME: "Time (h)", DV: "Conc (mg/L)" },
    units: { TIME: "h", DV: "mg/L", AMT: "mg" },
    dose: { amount: 100, time: 0 },
    route: "extravascular",
  });

  test("imports from dose, route and dose-time options, and saves the mapping in the Project", async () => {
    const project = await newProject();
    const file = await fileWith("levels.csv", STUDENT);
    const run = await runner.run(project, "import-dataset", input(file));
    expect(run.status).toBe("succeeded");
    expect(run.output).toMatchObject({
      subjects: 1,
      doses: 1,
      observations: 7,
      blq: 0,
      route: "extravascular",
    } satisfies Partial<ImportDatasetOutput>);
    expect((await project.readText("dataset/dataset.csv")).split("\n").slice(0, 3)).toEqual([
      "ID,TIME,DV,AMT,EVID,MDV",
      "1,0,.,100,1,1",
      "1,0.5,4.8,0,0,0",
    ]);

    const saved = parseImportMapping(await project.readText("dataset/mapping.json"));
    expect(saved).toEqual({
      format: 1,
      mapping: { TIME: "Time (h)", DV: "Conc (mg/L)" },
      units: { TIME: "h", DV: "mg/L", AMT: "mg" },
      dose: { amount: 100, time: 0 },
      route: "extravascular",
    });

    // The saved mapping, used as a mapping file, repeats the import exactly.
    const again = await newProject();
    const { format, ...settings } = saved;
    expect(format).toBe(1);
    const rerun = await runner.run(again, "import-dataset", {
      file,
      origin: "public",
      ...settings,
    });
    expect(rerun.status).toBe("succeeded");
    expect(await again.readText("dataset/dataset.csv")).toBe(
      await project.readText("dataset/dataset.csv"),
    );
  });

  test.runIf(inject("rAvailable"))(
    "NCA runs on it, with the route recorded at import",
    async () => {
      const project = await newProject();
      const file = await fileWith("levels.csv", STUDENT);
      expect((await runner.run(project, "import-dataset", input(file))).status).toBe("succeeded");
      const nca = await runner.run(project, "nca", {});
      expect(nca.status).toBe("succeeded");
      const output = nca.output as NcaOutput;
      expect(output.route).toBe("extravascular");
      expect(output.subjects).toHaveLength(1);
      expect(output.subjects[0]?.cmax).toBe(9);
      expect(output.subjects[0]?.tmax).toBe(2);

      const conflicting = await runner.run(project, "nca", { route: "iv-bolus" });
      expect(conflicting.status).toBe("failed");
      expect(conflicting.summary).toBe(
        "The Dataset records the route extravascular; run NCA without a route, or re-import the Dataset with the route iv-bolus.",
      );
    },
  );
});

describe("values below the limit of quantification", () => {
  test("a BLQ flag column of Y and N passes de-identification once mapped", async () => {
    const file = await fileWith(
      "flagged.csv",
      "ID,TIME,DV,AMT,BLQ flag\n1,0,.,100,\n1,1,5.2,0,N\n1,24,0.1,0,Y\n",
    );
    const run = await runner.run(await newProject(), "import-dataset", {
      file,
      origin: "simulated",
      mapping: { BLQ: "BLQ flag" },
      units: { TIME: "h", DV: "mg/L", AMT: "mg" },
    });
    expect(run.output).toMatchObject({ observations: 2, blq: 1 });
  });

  test("are recognised at import and counted", async () => {
    const file = await fileWith(
      "blq.csv",
      "ID,TIME,DV,AMT\n1,0,.,100\n1,1,5.2,0\n1,12,<0.1,0\n1,24,BLQ,0\n",
    );
    const project = await newProject();
    const run = await runner.run(project, "import-dataset", {
      file,
      origin: "simulated",
      units: { TIME: "h", DV: "mg/L", AMT: "mg" },
    });
    expect(run.output).toMatchObject({ observations: 3, blq: 2 });
    expect((run.output as ImportDatasetOutput).columns.map((c) => c.name)).toEqual([
      "ID",
      "TIME",
      "DV",
      "AMT",
      "EVID",
      "MDV",
      "BLQ",
      "LLOQ",
    ]);
    expect(run.summary).toBe(
      "Imported 1 subjects, 1 doses and 3 observations, 2 below the LLOQ (simulated)",
    );

    // NCA refuses them until the user names a BLQ rule.
    const nca = await runner.run(project, "nca", {});
    expect(nca.status).toBe("failed");
    expect(nca.summary).toMatch(
      /^The Dataset has 2 records below the limit of quantification\. Choose how NCA handles them with blqRule/,
    );
  });
});
