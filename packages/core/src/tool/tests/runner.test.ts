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

let project: Project;
let runner: ToolRunner;
let sessionsStarted: number;

function fakeSession(): RSession {
  sessionsStarted++;
  return {
    versions: () => Promise.resolve({ version: "4.4.1", packages: { PKNCA: "0.12.1" } }),
    call: (_method, params) => Promise.resolve(Number(params) * 2),
    close: () => Promise.resolve(),
  };
}

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-runner-")));
  sessionsStarted = 0;
  runner = createToolRunner({
    tools: createToolRegistry([double, broken]),
    pkhVersion: "9.9.9",
    rSession: fakeSession,
  });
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

  test("names the Tools it knows when asked for one it does not", async () => {
    await expect(runner.run(project, "triple", {})).rejects.toThrow(UnknownToolError);
    await expect(runner.run(project, "triple", {})).rejects.toThrow(/Tools: double, broken/);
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

  test("is not destructive unless it says so", () => {
    expect(double.destructive).toBe(false);
    const forget = defineTool({
      name: "forget",
      description: "Removes earlier work.",
      version: "1.0.0",
      input: z.object({}),
      output: z.object({}),
      destructive: true,
      execute: () => Promise.resolve({ output: {}, summary: "Forgot" }),
      agentView: (output) => output,
    });
    expect(forget.destructive).toBe(true);
  });

  test("registry refuses two Tools with one name", () => {
    expect(() => createToolRegistry([double, double])).toThrow(/Two Tools are named "double"/);
  });
});
