// De-identification at import (D36, ADR-0002), through the Tool runner: a
// synthetic hospital export full of Identifiers becomes a Dataset holding none,
// and no Identifier reaches any file or git object of the Project.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeEach, describe, expect, test } from "vitest";
import {
  createRunner,
  initProject,
  type ImportDatasetOutput,
  type ImportDatasetPreview,
  type Project,
  type ToolRunner,
} from "@pkh/core";

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]) =>
  (await run("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 })).stdout;

/** Everything in the synthetic file that could single out a person. All invented. */
const IDENTIFIERS = [
  "Ravi Kumar",
  "Asha Rao",
  "H0012345",
  "H0099881",
  "+91 98765 43210",
  "+91 91234 56789",
  "1960-03-15",
  "1985-11-02",
  "2024-03-14",
  "2024-03-15",
  "2024-04-01",
  "2024-04-02",
  "ravi@example.org",
  "called the ward",
];

const HOSPITAL_EXPORT = `MRN,Patient Name,DOB,SampleTime,Conc,Dose,Phone,WT,Notes
H0012345,Ravi Kumar,1960-03-15,2024-03-14 08:00,,1000,+91 98765 43210,70,loading dose
H0012345,Ravi Kumar,1960-03-15,2024-03-14 09:30,21.4,0,+91 98765 43210,70,
H0012345,Ravi Kumar,1960-03-15,2024-03-15 07:45,8.2,0,+91 98765 43210,70,ravi@example.org called the ward
H0099881,Asha Rao,1985-11-02,2024-04-01 22:00,,750,+91 91234 56789,58,
H0099881,Asha Rao,1985-11-02,2024-04-02 01:00,12.5,0,+91 91234 56789,58,after midnight
`;

let project: Project;
let runner: ToolRunner;
let file: string;
let importInput: Record<string, unknown>;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-deid-")));
  // R must not start: de-identification and import happen in TypeScript.
  runner = createRunner({ r: { command: "pkh-r-must-not-start" } });
  // The folder name is an Identifier too: the original's path is never recorded (D22).
  const folder = join(await mkdtemp(join(tmpdir(), "pkh-deid-src-")), "Ravi Kumar");
  await mkdir(folder);
  file = join(folder, "H0012345 levels.csv");
  await writeFile(file, HOSPITAL_EXPORT);
  importInput = {
    file,
    origin: "patient-derived",
    mapping: { ID: "MRN", TIME: "SampleTime", DV: "Conc", AMT: "Dose" },
    units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
  };
});

/** Every file in the Project folder, and every object in its git repository, as text. */
async function everythingInProject(): Promise<string> {
  const texts: string[] = [];
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else texts.push(path, await readFile(path, "latin1"));
    }
  }
  await walk(project.root);
  // Objects are compressed on disk; ask git for their contents.
  texts.push(await git(project.root, "cat-file", "--batch-all-objects", "--batch"));
  texts.push(await git(project.root, "log", "--all", "-p", "--format=%H%n%B"));
  return texts.join("\n");
}

async function expectNoIdentifierInProject(): Promise<void> {
  const everything = await everythingInProject();
  for (const identifier of [...IDENTIFIERS, file]) {
    expect(everything, `found "${identifier}"`).not.toContain(identifier);
  }
}

describe("importing a patient-derived Dataset", () => {
  test("the preview shows every change and every suspected Identifier, and writes nothing", async () => {
    const preview = (await runner.preview(
      project,
      "import-dataset",
      importInput,
    )) as ImportDatasetPreview;
    expect(preview.ready).toBe(false);
    expect(preview.changes.map((change) => [change.column, change.action])).toEqual([
      ["MRN", "renumbered"],
      ["Patient Name", "dropped"],
      ["DOB", "converted"],
      ["SampleTime", "converted"],
      ["Notes", "dropped"],
    ]);
    expect(preview.suspected).toEqual([
      { column: "Phone", reason: "its name suggests an Identifier, and it holds phone numbers" },
    ]);
    expect(preview.dataset).toBeNull();
    expect(JSON.stringify(preview)).not.toMatch(/Ravi|Asha|H00|98765|1960|2024/);
    expect(await git(project.root, "log", "--format=%s")).toBe("Create pk-harness Project\n");
    expect(await git(project.root, "status", "--porcelain")).toBe("");
  });

  test("an undecided suspected Identifier fails the Run, which names the column and nothing else", async () => {
    const failed = await runner.run(project, "import-dataset", importInput);
    expect(failed.status).toBe("failed");
    expect(failed.summary).toBe(
      "Column Phone looks like an Identifier (its name suggests an Identifier, and it holds phone numbers): decide to drop or keep it.",
    );
    expect(await project.exists("dataset/dataset.csv")).toBe(false);
    await expectNoIdentifierInProject();
  });

  test("once decided, the de-identified Dataset is written and no Identifier is anywhere in the Project", async () => {
    const decided = { ...importInput, identifiers: { Phone: "drop" } };
    const preview = (await runner.preview(
      project,
      "import-dataset",
      decided,
    )) as ImportDatasetPreview;
    expect(preview).toMatchObject({
      ready: true,
      problems: [],
      dataset: { subjects: 2, doses: 2, observations: 3 },
    });

    const imported = await runner.run(project, "import-dataset", decided);
    expect(imported.status, imported.error?.message).toBe("succeeded");
    // The decision is recorded in the Run.
    expect(imported.input).toMatchObject({ identifiers: { Phone: "drop" } });
    const output = imported.output as ImportDatasetOutput;
    expect(output.origin).toBe("patient-derived");
    expect(output.deidentification).toContainEqual({
      column: "Phone",
      action: "dropped",
      detail: "your decision (its name suggests an Identifier, and it holds phone numbers)",
    });
    expect(await project.readText("dataset/dataset.csv")).toBe(
      [
        "ID,TIME,DV,AMT,EVID,MDV,AGE,WT",
        "1,0,.,1000,1,1,63,70",
        "1,1.5,21.4,0,0,0,63,70",
        "1,23.75,8.2,0,0,0,63,70",
        "2,0,.,750,1,1,38,58",
        "2,3,12.5,0,0,0,38,58",
        "",
      ].join("\n"),
    );
    await expectNoIdentifierInProject();
  });

  test("a failed import records no value and no path, whatever the Origin", async () => {
    // A name where a concentration should be, in a file wrongly declared public.
    await writeFile(file, HOSPITAL_EXPORT.replace(",21.4,", ",Ravi Kumar,"));
    const wrongValue = await runner.run(project, "import-dataset", {
      ...importInput,
      origin: "public",
      identifiers: { Phone: "drop" },
    });
    expect(wrongValue.error?.message).toContain(
      "Column DV (file column Conc): row 2 is not a number.",
    );
    const missing = await runner.run(project, "import-dataset", {
      ...importInput,
      file: `${file}.missing`,
    });
    expect(missing.error?.message).toBe("The file could not be read (ENOENT).");
    expect([wrongValue.status, missing.status]).toEqual(["failed", "failed"]);
    await expectNoIdentifierInProject();
  });

  test("refuses to import a file that changed after its preview", async () => {
    const decided = { ...importInput, identifiers: { Phone: "drop" } };
    const preview = (await runner.preview(
      project,
      "import-dataset",
      decided,
    )) as ImportDatasetPreview;
    await writeFile(file, HOSPITAL_EXPORT.replace("21.4", "21.5"));
    const run = await runner.run(project, "import-dataset", {
      ...decided,
      previewedFingerprint: preview.sourceFingerprint,
    });
    expect(run.status).toBe("failed");
    expect(run.summary).toBe(
      "The file has changed since its preview. Preview it again before importing.",
    );
    expect(await project.exists("dataset/dataset.csv")).toBe(false);
  });
});
