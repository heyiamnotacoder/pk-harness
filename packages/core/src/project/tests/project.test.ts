import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeEach, describe, expect, test } from "vitest";
import {
  initProject,
  openProject,
  ProjectError,
  ProjectNotFoundError,
  type RunDraft,
} from "../index.ts";

const git = async (cwd: string, ...args: string[]) =>
  (await promisify(execFile)("git", args, { cwd })).stdout.trim();

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "pkh-project-"));
});

const draft: RunDraft = {
  tool: { name: "nca", version: "0.1.0" },
  status: "succeeded",
  summary: "NCA for 2 subjects",
  startedAt: "2026-12-03T10:00:00.000Z",
  finishedAt: "2026-12-03T10:00:01.000Z",
  input: {},
  output: { subjects: [] },
  versions: { pkh: "0.0.0", r: null },
  datasetFingerprint: null,
};

describe("a Project", () => {
  test("is created as a git repository with its first commit", async () => {
    const project = await initProject(dir);
    expect(project.root).toBe(dir);
    expect(await git(dir, "log", "--format=%s")).toBe("Create pk-harness Project");
    expect(await git(dir, "status", "--porcelain")).toBe("");
  });

  test("cannot be created twice in one folder", async () => {
    await initProject(dir);
    await expect(initProject(dir)).rejects.toThrow(ProjectError);
    await expect(initProject(dir)).rejects.toThrow(/already a pk-harness Project/);
  });

  test("is found from any folder inside it, and not outside one", async () => {
    await initProject(dir);
    await mkdir(join(dir, "notes", "deep"), { recursive: true });
    expect((await openProject(join(dir, "notes", "deep"))).root).toBe(dir);
    const outside = await mkdtemp(join(tmpdir(), "pkh-outside-"));
    await expect(openProject(outside)).rejects.toThrow(ProjectNotFoundError);
    await expect(openProject(outside)).rejects.toThrow(/pkh init/);
  });
});

describe("recording a Run", () => {
  test("writes the Run and its files and commits them as one commit", async () => {
    const project = await initProject(dir);
    const run = await project.recordRun(draft, [{ path: "results/nca.csv", content: "ID,CMAX\n" }]);
    expect(run.id).toBe("0001");
    expect(run.files).toEqual(["results/nca.csv"]);
    expect(run.script).toBeNull();
    const stored: unknown = JSON.parse(
      await readFile(join(dir, "runs", "0001", "run.json"), "utf8"),
    );
    expect(stored).toEqual(run);
    expect(await project.readText("results/nca.csv")).toBe("ID,CMAX\n");
    expect(await git(dir, "log", "-1", "--format=%B")).toBe("Run 0001 nca: NCA for 2 subjects");
    expect(await git(dir, "show", "--name-only", "--format=", "HEAD")).toBe(
      "results/nca.csv\nruns/0001/run.json",
    );
    expect(await git(dir, "status", "--porcelain")).toBe("");
  });

  test("numbers Runs in order, one commit each", async () => {
    const project = await initProject(dir);
    await project.recordRun(draft, []);
    const second = await project.recordRun(
      { ...draft, status: "failed", error: { message: "R crashed" } },
      [],
    );
    expect(second.id).toBe("0002");
    expect(await git(dir, "log", "--format=%s")).toBe(
      "Run 0002 nca (failed): NCA for 2 subjects\nRun 0001 nca: NCA for 2 subjects\nCreate pk-harness Project",
    );
  });

  test("refuses files outside the Project or inside its records", async () => {
    const project = await initProject(dir);
    for (const path of [
      "../escape.txt",
      "/etc/passwd",
      ".git/config",
      ".GIT/config",
      "Runs/0001/run.json",
    ]) {
      await expect(project.recordRun(draft, [{ path, content: "" }])).rejects.toThrow(ProjectError);
    }
    expect(await git(dir, "log", "--format=%s")).toBe("Create pk-harness Project");
  });
});

describe("a Run's standalone R script", () => {
  test("is saved next to the Run's record, in the same commit", async () => {
    const project = await initProject(dir);
    const run = await project.recordRun(draft, [], { script: "print(1)\n" });
    expect(run.script).toBe("runs/0001/reproduce.R");
    expect(await project.readText("runs/0001/reproduce.R")).toBe("print(1)\n");
    expect(await git(dir, "show", "--name-only", "--format=", "HEAD")).toBe(
      "runs/0001/reproduce.R\nruns/0001/run.json",
    );
  });
});

describe("a Run's own files", () => {
  test("are saved in the Run's folder, listed in its record, in the same commit", async () => {
    const project = await initProject(dir);
    const run = await project.recordRun(draft, [], {
      runFiles: [
        { name: "fit.rds", content: "A\n" },
        { name: "predictions.csv", content: "ID,PRED\n" },
      ],
    });
    expect(run.runFiles).toEqual(["runs/0001/fit.rds", "runs/0001/predictions.csv"]);
    expect(await project.readText("runs/0001/fit.rds")).toBe("A\n");
    expect(await git(dir, "show", "--name-only", "--format=", "HEAD")).toBe(
      "runs/0001/fit.rds\nruns/0001/predictions.csv\nruns/0001/run.json",
    );
  });

  test("may be binary, kept byte for byte now and in the Project's history", async () => {
    const project = await initProject(dir);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
    await project.recordRun(draft, [], { runFiles: [{ name: "plot.png", content: png }] });
    expect(await project.readBytes("runs/0001/plot.png")).toEqual(png);
    const { after } = await project.aroundRun("1");
    expect(await after.readBytes("runs/0001/plot.png")).toEqual(png);
    await expect(project.readBytes("runs/0001/none.png")).rejects.toThrow(ProjectError);
  });

  test("may sit in one folder of their own, as a Candidate Model's do", async () => {
    const project = await initProject(dir);
    const run = await project.recordRun(draft, [], {
      runFiles: [
        { name: "one-cmt/model.R", content: "A\n" },
        { name: "two-cmt/model.R", content: "B\n" },
      ],
    });
    expect(run.runFiles).toEqual(["runs/0001/one-cmt/model.R", "runs/0001/two-cmt/model.R"]);
    expect(await project.readText("runs/0001/two-cmt/model.R")).toBe("B\n");
  });

  test("have plain names that are not the record's or the script's", async () => {
    const project = await initProject(dir);
    const names = [
      "run.json",
      "Run.JSON",
      "REPRODUCE.r",
      "../x",
      "a/../b",
      "a/b/c",
      "run.json/model.R",
      "Reproduce.R/x",
      "/a",
      "a/",
      "",
      ".hidden",
      "a/.b",
    ];
    for (const name of names) {
      await expect(
        project.recordRun(draft, [], { runFiles: [{ name, content: "" }] }),
      ).rejects.toThrow(ProjectError);
    }
    expect(await project.listRuns()).toEqual([]);
  });

  test("have names that differ in more than case", async () => {
    const project = await initProject(dir);
    const runFiles = [
      { name: "fit.rds", content: "A\n" },
      { name: "FIT.rds", content: "B\n" },
    ];
    await expect(project.recordRun(draft, [], { runFiles })).rejects.toThrow(
      /"FIT.rds" is given twice/,
    );
    const clash = [
      { name: "fit", content: "A\n" },
      { name: "Fit/model.R", content: "B\n" },
    ];
    await expect(project.recordRun(draft, [], { runFiles: clash })).rejects.toThrow(
      /"fit" is both a file and a folder/,
    );
    expect(await project.listRuns()).toEqual([]);
  });

  test("are none in records written before Runs had them", async () => {
    const project = await initProject(dir);
    const recorded = await project.recordRun(draft, []);
    const old = Object.fromEntries(Object.entries(recorded).filter(([key]) => key !== "runFiles"));
    await writeFile(join(dir, "runs", "0001", "run.json"), JSON.stringify(old));
    expect((await project.readRun("1")).runFiles).toEqual([]);
  });
});

describe("reading Runs back", () => {
  test("lists them in order and reads one by its id, with or without leading zeros", async () => {
    const project = await initProject(dir);
    expect(await project.listRuns()).toEqual([]);
    const first = await project.recordRun(draft, []);
    const second = await project.recordRun({ ...draft, summary: "Second" }, [], { script: "1\n" });
    expect(await project.listRuns()).toEqual([first, second]);
    expect(await project.readRun("2")).toEqual(second);
    expect(await project.readRun("0001")).toEqual(first);
  });

  test("says so when there is no such Run", async () => {
    const project = await initProject(dir);
    await expect(project.readRun("7")).rejects.toThrow(
      new ProjectError("There is no Run 0007 in this Project."),
    );
    await expect(project.readRun("../x")).rejects.toThrow(/is not a Run id/);
  });

  test("reads records written before Runs had scripts", async () => {
    const project = await initProject(dir);
    const recorded = await project.recordRun(draft, []);
    const old = Object.fromEntries(Object.entries(recorded).filter(([key]) => key !== "script"));
    await writeFile(join(dir, "runs", "0001", "run.json"), JSON.stringify(old));
    expect((await project.readRun("1")).script).toBeNull();
  });
});

describe("the Project around a Run", () => {
  test("shows the committed files as they were before the Run and right after it", async () => {
    const project = await initProject(dir);
    await project.recordRun(draft, [{ path: "dataset/data.csv", content: "first\n" }]);
    await project.recordRun(draft, [{ path: "dataset/data.csv", content: "second\n" }]);
    await project.recordRun(draft, [{ path: "dataset/data.csv", content: "third\n" }]);

    const { before, after } = await project.aroundRun("2");
    expect(await before.readText("dataset/data.csv")).toBe("first\n");
    expect(await after.readText("dataset/data.csv")).toBe("second\n");
    expect(await before.exists("dataset/data.csv")).toBe(true);
    expect(await before.exists("dataset/other.csv")).toBe(false);
    expect(await before.exists("runs/0002/run.json")).toBe(false);
    // A missing file is the same error now and in the past, so a failed Run's rerun can match.
    const missing = new ProjectError('The Project has no file "dataset/other.csv".');
    await expect(before.readText("dataset/other.csv")).rejects.toThrow(missing);
    await expect(project.readText("dataset/other.csv")).rejects.toThrow(missing);
    expect(await project.readText("dataset/data.csv")).toBe("third\n");
    // Runs too, so a Tool that reads earlier Runs sees only those before it.
    expect((await before.listRuns()).map((run) => run.id)).toEqual(["0001"]);
    expect((await after.readRun("2")).id).toBe("0002");
    await expect(before.readRun("2")).rejects.toThrow(/There is no Run 0002/);
    await expect(project.aroundRun("9")).rejects.toThrow(/There is no Run 0009/);
  });
});

describe("saving files that are not a Run's", () => {
  test("writes and commits them as one commit, replacing earlier versions", async () => {
    const project = await initProject(dir);
    await project.saveFiles(
      [
        { path: "transcripts/a.jsonl", content: "1\n" },
        { path: "transcripts/b.jsonl", content: "2\n" },
      ],
      "Save transcripts",
    );
    await project.saveFiles([{ path: "transcripts/a.jsonl", content: "1\n3\n" }], "Save again");

    expect(await project.readText("transcripts/a.jsonl")).toBe("1\n3\n");
    expect(await git(dir, "log", "--format=%s")).toBe(
      "Save again\nSave transcripts\nCreate pk-harness Project",
    );
    expect(await git(dir, "show", "--name-only", "--format=", "HEAD~1")).toBe(
      "transcripts/a.jsonl\ntranscripts/b.jsonl",
    );
    expect(await git(dir, "status", "--porcelain")).toBe("");
    expect(await project.listFiles("transcripts")).toEqual(["a.jsonl", "b.jsonl"]);
    expect(await project.listFiles("nothing-here")).toEqual([]);
  });

  test("refuses anything outside the folders kept for them, writing nothing", async () => {
    const project = await initProject(dir);
    for (const path of [
      "dataset/data.csv",
      "runs/0001/run.json",
      "notes.txt",
      "../x.jsonl",
      "Transcripts/x.jsonl",
    ]) {
      await expect(
        project.saveFiles(
          [
            { path: "transcripts/ok.jsonl", content: "" },
            { path, content: "" },
          ],
          "Save",
        ),
      ).rejects.toThrow(ProjectError);
    }
    expect(await project.exists("transcripts/ok.jsonl")).toBe(false);
    expect(await git(dir, "log", "--format=%s")).toBe("Create pk-harness Project");
  });

  test("puts the files back as they were when the commit fails", async () => {
    const project = await initProject(dir);
    await project.saveFiles([{ path: "transcripts/a.jsonl", content: "kept\n" }], "Save");
    // A hook-free way to make git commit fail: an index lock held by someone else.
    await writeFile(join(dir, ".git", "index.lock"), "");
    await expect(
      project.saveFiles(
        [
          { path: "transcripts/a.jsonl", content: "changed\n" },
          { path: "transcripts/new.jsonl", content: "new\n" },
        ],
        "Save again",
      ),
    ).rejects.toThrow();
    await rm(join(dir, ".git", "index.lock"));
    expect(await readFile(join(dir, "transcripts", "a.jsonl"), "utf8")).toBe("kept\n");
    expect(await project.exists("transcripts/new.jsonl")).toBe(false);
  });
});
