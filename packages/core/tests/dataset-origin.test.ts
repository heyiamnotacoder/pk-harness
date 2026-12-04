// The Project's Dataset Origin (D30), read without reading the Dataset's rows,
// so the harness can lock patient-derived Projects to Strict mode.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, test } from "vitest";
import {
  createRunner,
  initProject,
  readDatasetOrigin,
  type DatasetOrigin,
  type Project,
} from "@pkh/core";

const CSV = `ID,TIME,DV,AMT,EVID
1,0,.,100,1
1,1,5.2,0,0
1,4,2.1,0,0
`;

let project: Project;
let file: string;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-origin-")));
  file = join(await mkdtemp(join(tmpdir(), "pkh-origin-src-")), "levels.csv");
  await writeFile(file, CSV);
});

async function importAs(origin: DatasetOrigin): Promise<void> {
  // Import happens in TypeScript: R must not start.
  const runner = createRunner({ r: { command: "pkh-r-must-not-start" } });
  const run = await runner.run(project, "import-dataset", {
    file,
    origin,
    units: { TIME: "h", DV: "mg/L", AMT: "mg" },
  });
  expect(run.status).toBe("succeeded");
}

describe("readDatasetOrigin", () => {
  test("is null while the Project has no Dataset", async () => {
    expect(await readDatasetOrigin(project)).toBeNull();
  });

  test.each(["patient-derived", "public", "simulated"] as const)(
    "is the Origin the Dataset was imported with (%s)",
    async (origin) => {
      await importAs(origin);
      expect(await readDatasetOrigin(project)).toBe(origin);
    },
  );

  test("does not read the Dataset's table", async () => {
    await importAs("public");
    await rm(join(project.root, "dataset", "dataset.csv"));
    expect(await readDatasetOrigin(project)).toBe("public");
  });
});
