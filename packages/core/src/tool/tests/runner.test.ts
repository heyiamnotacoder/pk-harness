import { execFile } from "node:child_process";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { initProject, type Project } from "../../project/index.ts";
import type { RSession } from "../../rbridge/index.ts";
import {
  createToolRegistry,
  createToolRunner,
  defineTool,
  RerunError,
  ToolInputError,
  ToolPreviewError,
  UnknownToolError,
  type ToolRunner,
} from "../index.ts";

const git = async (cwd: string, ...args: string[]) =>
  (await promisify(execFile)("git", args, { cwd })).stdout.trim();

/** Doubles a number in "R"; fails when asked to. */
const double = defineTool({
  name: "double",
  description: "Doubles a number in R.",
  version: "1.0.0",
  input: z.object({ x: z.number(), fail: z.boolean().optional() }).strict(),
  output: z.object({ doubled: z.number() }),
  async execute(input, { r }) {
    const doubled = z.number().parse(await r.call("double", input.x));
    if (input.fail === true) throw new Error("Something went wrong\nwith details");
    return {
      output: { doubled },
      summary: `Doubled ${String(input.x)}`,
      files: [{ path: "results/doubled.txt", content: `${String(doubled)}\n` }],
    };
  },
  // Says what it would do, without R; fails, or breaks its own preview schema, when asked to.
  preview: {
    output: z.object({ wouldDouble: z.number() }),
    build: (input) =>
      input.fail === true
        ? Promise.reject(new Error("Cannot preview this"))
        : Promise.resolve({ wouldDouble: input.x === 13 ? Number.NaN : input.x }),
  },
  agentView: (output) => ({ doubled: output.doubled }),
});

/** Never calls R, and returns output that breaks its own schema. */
const broken = defineTool({
  name: "broken",
  description: "Returns invalid output.",
  version: "1.0.0",
  input: z.object({}),
  output: z.object({ count: z.number() }),
  execute: () =>
    Promise.resolve({
      output: { count: "many" } as unknown as { count: number },
      summary: "never",
    }),
  agentView: (output) => output,
});

/** Writes a note into the Project, without R. */
const writeNote = defineTool({
  name: "write-note",
  description: "Writes notes.txt.",
  version: "1.0.0",
  input: z.object({ text: z.string() }),
  output: z.object({}),
  execute: (input) =>
    Promise.resolve({
      output: {},
      summary: "Wrote a note",
      files: [{ path: "notes.txt", content: input.text }],
    }),
  agentView: (output) => output,
});

/** Keeps a copy of a note in its Run's own folder, without R. */
const keepNote = defineTool({
  name: "keep-note",
  description: "Keeps a note with its Run.",
  version: "1.0.0",
  input: z.object({ text: z.string(), fail: z.boolean().optional() }),
  output: z.object({}),
  execute: (input) =>
    input.fail === true
      ? Promise.reject(new Error("Could not keep it"))
      : Promise.resolve({
          output: {},
          summary: "Kept a note",
          runFiles: [
            { name: "note.txt", content: `${input.text} ${String(factor)}` },
            // A file in a folder of its own, with the same file name.
            { name: "copy/note.txt", content: `copy ${String(factor)}` },
          ],
        }),
  agentView: (output) => output,
});

/** Keeps a small binary file in its Run's own folder, without R. */
const keepBytes = defineTool({
  name: "keep-bytes",
  description: "Keeps bytes with its Run.",
  version: "1.0.0",
  input: z.object({}),
  output: z.object({}),
  execute: () =>
    Promise.resolve({
      output: {},
      summary: "Kept bytes",
      runFiles: [{ name: "plot.png", content: Uint8Array.from([0, 255, factor]) }],
    }),
  agentView: (output) => output,
});

/** Reads the note back, without R. */
const readNote = defineTool({
  name: "read-note",
  description: "Reads notes.txt.",
  version: "1.0.0",
  input: z.object({}),
  output: z.object({ text: z.string() }),
  execute: async (_input, { project }) => ({
    output: { text: await project.readText("notes.txt") },
    summary: "Read a note",
  }),
  agentView: (output) => output,
});

/** Records less than its input, as import-dataset leaves out the original file's path. */
const secretive = defineTool({
  name: "secretive",
  description: "Keeps part of its input out of the Run.",
  version: "1.0.0",
  input: z.object({ path: z.string() }),
  output: z.object({}),
  recordedInput: () => ({}),
  execute: () => Promise.resolve({ output: {}, summary: "Done" }),
  agentView: (output) => output,
});

let project: Project;
let runner: ToolRunner;
let sessionsStarted: number;
/** What the fake engine multiplies by, and its R version: changed to make a rerun differ. */
let factor: number;
let rVersion: string;
/** The params of every request for a standalone script. */
let scriptRequests: unknown[];
let scriptFails: boolean;
let rFails: boolean;

function fakeSession(): RSession {
  sessionsStarted++;
  return {
    versions: () => Promise.resolve({ version: rVersion, packages: { PKNCA: "0.12.1" } }),
    call: (method, params) => {
      if (rFails) return Promise.reject(new Error("R crashed"));
      if (method !== "script") return Promise.resolve(Number(params) * factor);
      scriptRequests.push(params);
      return scriptFails
        ? Promise.reject(new Error("The engine cannot write scripts"))
        : Promise.resolve("# reproduces the Run\n");
    },
    close: () => Promise.resolve(),
  };
}

function newRunner(): ToolRunner {
  return createToolRunner({
    tools: createToolRegistry([
      double,
      broken,
      writeNote,
      keepNote,
      keepBytes,
      readNote,
      secretive,
    ]),
    pkhVersion: "9.9.9",
    rSession: fakeSession,
  });
}

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-runner-")));
  sessionsStarted = 0;
  factor = 2;
  rVersion = "4.4.1";
  scriptRequests = [];
  scriptFails = false;
  rFails = false;
  runner = newRunner();
});

describe("the Tool runner", () => {
  test("records a successful Run with its input, output, versions and files", async () => {
    const run = await runner.run(project, "double", { x: 21 });
    expect(run).toMatchObject({
      id: "0001",
      tool: { name: "double", version: "1.0.0" },
      status: "succeeded",
      input: { x: 21 },
      output: { doubled: 42 },
      versions: { pkh: "9.9.9", r: { version: "4.4.1", packages: { PKNCA: "0.12.1" } } },
      files: ["results/doubled.txt"],
    });
    expect(await project.readText("results/doubled.txt")).toBe("42\n");
    expect(await git(project.root, "log", "-1", "--format=%s")).toBe("Run 0001 double: Doubled 21");
  });

  test("validates input before anything runs, and records nothing for invalid input", async () => {
    await expect(runner.run(project, "double", { x: "21" })).rejects.toThrow(ToolInputError);
    await expect(runner.run(project, "double", { x: 1, extra: true })).rejects.toThrow(/extra/);
    expect(sessionsStarted).toBe(0);
    expect(await readdir(project.root)).not.toContain("runs");
  });

  test("records a failed Tool as a failed Run and writes none of its files", async () => {
    const run = await runner.run(project, "double", { x: 1, fail: true });
    expect(run.status).toBe("failed");
    expect(run.error).toEqual({ message: "Something went wrong\nwith details" });
    expect(run.files).toEqual([]);
    expect(await project.exists("results/doubled.txt")).toBe(false);
    expect(await git(project.root, "log", "-1", "--format=%s")).toBe(
      "Run 0001 double (failed): Something went wrong",
    );
    expect(await git(project.root, "status", "--porcelain")).toBe("");
  });

  test("treats output that breaks the Tool's schema as a failure, and records no R versions when R was not used", async () => {
    const run = await runner.run(project, "broken", {});
    expect(run.status).toBe("failed");
    expect(run.error?.message).toMatch(/broken produced invalid output/);
    expect(run.versions.r).toBeNull();
  });

  test("starts R at most once per runner", async () => {
    await runner.run(project, "double", { x: 1 });
    await runner.run(project, "double", { x: 2 });
    expect(sessionsStarted).toBe(1);
  });

  test("creates the R session with the runner when asked to start R now, and closes it", async () => {
    let closed = 0;
    const now = createToolRunner({
      tools: createToolRegistry([double]),
      pkhVersion: "9.9.9",
      rSession: () => ({
        ...fakeSession(),
        close: () => {
          closed++;
          return Promise.resolve();
        },
      }),
      startR: "now",
    });
    expect(sessionsStarted).toBe(1);
    await now.run(project, "double", { x: 1 });
    expect(sessionsStarted).toBe(1);
    await now.close();
    expect(closed).toBe(1);
  });

  test("names the Tools it knows when asked for one it does not", async () => {
    await expect(runner.run(project, "triple", {})).rejects.toThrow(UnknownToolError);
    await expect(runner.run(project, "triple", {})).rejects.toThrow(/Tools: double, broken/);
  });
});

describe("a Run's standalone R script", () => {
  test("is requested from R with the Tool's R calls and saved with the Run", async () => {
    const run = await runner.run(project, "double", { x: 21 });
    expect(run.script).toBe("runs/0001/reproduce.R");
    expect(await project.readText("runs/0001/reproduce.R")).toBe("# reproduces the Run\n");
    expect(scriptRequests).toEqual([
      {
        calls: [{ method: "double", params: "21" }],
        header: [expect.stringMatching(/the double Tool 1\.0\.0.*pk-harness 9\.9\.9/) as string],
      },
    ]);
  });

  test("is not written for a Run that did not use R, or that failed", async () => {
    expect((await runner.run(project, "write-note", { text: "a" })).script).toBeNull();
    expect((await runner.run(project, "double", { x: 1, fail: true })).script).toBeNull();
    expect(scriptRequests).toEqual([]);
  });

  test("that cannot be written makes the Run fail, with none of its files", async () => {
    scriptFails = true;
    const run = await runner.run(project, "double", { x: 21 });
    expect(run).toMatchObject({ status: "failed", script: null, files: [] });
    expect(run.error?.message).toMatch(/standalone R script.*The engine cannot write scripts/s);
    expect(await project.exists("results/doubled.txt")).toBe(false);
  });
});

describe("a Run's own files", () => {
  test("are kept in the Run's folder when the Tool succeeds, and never when it fails", async () => {
    const kept = await runner.run(project, "keep-note", { text: "hello" });
    expect(kept.runFiles).toEqual(["runs/0001/note.txt", "runs/0001/copy/note.txt"]);
    expect(await project.readText("runs/0001/note.txt")).toBe("hello 2");
    const failed = await runner.run(project, "keep-note", { text: "hello", fail: true });
    expect(failed.runFiles).toEqual([]);
    expect(await project.exists("runs/0002/note.txt")).toBe(false);
  });

  test("are compared when the Run is rerun", async () => {
    await runner.run(project, "keep-note", { text: "hello" });
    expect((await runner.rerun(project, "1")).matches).toBe(true);
    factor = 3;
    expect((await runner.rerun(project, "1")).differences).toEqual([
      { path: 'runFiles["note.txt"]', recorded: "hello 2", rerun: "hello 3" },
      { path: 'runFiles["copy/note.txt"]', recorded: "copy 2", rerun: "copy 3" },
    ]);
  });
  test("that are binary are compared by their SHA-256 digests", async () => {
    await runner.run(project, "keep-bytes", {});
    expect(await project.readBytes("runs/0001/plot.png")).toEqual(Uint8Array.from([0, 255, 2]));
    expect((await runner.rerun(project, "1")).matches).toBe(true);
    factor = 3;
    const { differences } = await runner.rerun(project, "1");
    expect(differences).toEqual([
      {
        path: 'runFiles["plot.png"]',
        recorded: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) as unknown,
        rerun: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) as unknown,
      },
    ]);
  });
});

describe("rerunning a Run", () => {
  test("reports an exact match and changes nothing in the Project", async () => {
    const run = await runner.run(project, "double", { x: 21 });
    const history = await git(project.root, "log", "--format=%H");
    expect(await runner.rerun(project, "1")).toEqual({
      run,
      matches: true,
      differences: [],
      versionChanges: [],
    });
    expect(await git(project.root, "log", "--format=%H")).toBe(history);
    expect(await git(project.root, "status", "--porcelain")).toBe("");
  });

  test("reports each output and file that differs, and the software that changed", async () => {
    await runner.run(project, "double", { x: 21 });
    factor = 3;
    rVersion = "4.5.0";
    const report = await newRunner().rerun(project, "0001");
    expect(report.matches).toBe(false);
    expect(report.differences).toEqual([
      { path: "output.doubled", recorded: 42, rerun: 63 },
      { path: 'files["results/doubled.txt"]', recorded: "42\n", rerun: "63\n" },
    ]);
    expect(report.versionChanges).toEqual([{ software: "R", recorded: "4.4.1", now: "4.5.0" }]);
  });

  test("reads the Project as it was when the Run ran", async () => {
    await runner.run(project, "write-note", { text: "first" });
    await runner.run(project, "read-note", {});
    await runner.run(project, "write-note", { text: "second" });
    expect(await runner.rerun(project, "2")).toMatchObject({ matches: true });
  });

  test("compares a failed Run's error, and a change of status", async () => {
    await runner.run(project, "read-note", {});
    await runner.run(project, "write-note", { text: "now there is one" });
    expect(await runner.rerun(project, "1")).toMatchObject({ matches: true });

    await runner.run(project, "double", { x: 21 });
    rFails = true;
    const report = await runner.rerun(project, "3");
    expect(report.differences).toContainEqual({
      path: "status",
      recorded: "succeeded",
      rerun: "failed",
    });
    expect(report.differences).toContainEqual({
      path: "error",
      recorded: undefined,
      rerun: { message: "R crashed" },
    });
  });

  test("refuses a Run whose record leaves out part of its input", async () => {
    await runner.run(project, "secretive", { path: "/home/someone/original.csv" });
    await expect(runner.rerun(project, "1")).rejects.toThrow(RerunError);
    await expect(runner.rerun(project, "1")).rejects.toThrow(/secretive Runs cannot be rerun/);
  });
});

describe("previewing a Tool", () => {
  test("shows what the Tool would do, without R and without recording anything", async () => {
    expect(await runner.preview(project, "double", { x: 21 })).toEqual({ wouldDouble: 21 });
    expect(sessionsStarted).toBe(0);
    expect(await readdir(project.root)).not.toContain("runs");
    expect(await git(project.root, "log", "--format=%s")).toBe("Create pk-harness Project");
  });

  test("validates input first, like a Run", async () => {
    await expect(runner.preview(project, "double", { x: "21" })).rejects.toThrow(ToolInputError);
  });

  test("reports a preview that fails, or a Tool without one, as a ToolPreviewError", async () => {
    await expect(runner.preview(project, "double", { x: 1, fail: true })).rejects.toThrow(
      new ToolPreviewError("Cannot preview this"),
    );
    await expect(runner.preview(project, "double", { x: 13 })).rejects.toThrow(
      /double produced an invalid preview/,
    );
    await expect(runner.preview(project, "broken", {})).rejects.toThrow(
      new ToolPreviewError("broken has no preview: run it directly."),
    );
    expect(await readdir(project.root)).not.toContain("runs");
  });
});

describe("a Tool definition", () => {
  test("exposes JSON Schemas for its input and output", () => {
    expect(double.jsonSchema.input).toMatchObject({
      type: "object",
      properties: { x: { type: "number" }, fail: { type: "boolean" } },
      required: ["x"],
      additionalProperties: false,
    });
  });

  test("shows the Agent only its agentView of validated output", () => {
    expect(double.agentView({ doubled: 4 })).toEqual({ doubled: 4 });
    expect(() => double.agentView({ doubled: "4" })).toThrow(/invalid output/);
  });

  test("asks for no confirmation unless it says why", () => {
    expect(double.confirmation).toBeNull();
    const forget = defineTool({
      name: "forget",
      description: "Removes earlier work.",
      version: "1.0.0",
      input: z.object({}),
      output: z.object({}),
      confirmation: "destructive",
      execute: () => Promise.resolve({ output: {}, summary: "Forgot" }),
      agentView: (output) => output,
    });
    expect(forget.confirmation).toBe("destructive");
  });

  test("registry refuses two Tools with one name", () => {
    expect(() => createToolRegistry([double, double])).toThrow(/Two Tools are named "double"/);
  });
});
