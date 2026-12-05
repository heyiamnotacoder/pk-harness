import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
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
    expect(await project.readRun("0002")).toEqual(second);
    await expect(project.readRun("0003")).rejects.toThrow(/no Run 0003/);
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
