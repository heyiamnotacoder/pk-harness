// Permission Modes through the session API (D15, D30, D32, D41): Strict and
// Open, shell commands on approval, the lock to Strict for patient-derived
// Datasets, and destructive Tools and covariate searches asking in every mode.
import { createHash } from "node:crypto";
import { access, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createToolRegistry,
  createToolRunner,
  defineTool,
  initProject,
  tools as coreTools,
  type DatasetOrigin,
  type Project,
  type ToolRunner,
} from "@pkh/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import type { ToolResultsMessage, TurnRequest } from "../../providers/index.ts";
import { createPlaybooks } from "../../playbooks/index.ts";
import { openSession, type SessionEvent } from "../index.ts";
import { answering, drain, scriptedConnection, type ScriptedTurn } from "./scripted.ts";

/** Removes earlier work, so the user must confirm it. */
const forget = defineTool({
  name: "forget",
  description: "Forgets earlier work.",
  version: "1.0.0",
  input: z.object({}).strict(),
  output: z.object({}),
  confirmation: "destructive",
  execute: () => Promise.resolve({ output: {}, summary: "Forgot earlier work" }),
  agentView: (output) => output,
});

// import-dataset runs in TypeScript, so these Tools need no R.
const tools = createToolRegistry([...coreTools.list(), forget]);

const CSV = `ID,TIME,DV,AMT,EVID
1,0,.,100,1
1,1,5.2,0,0
1,4,2.1,0,0
`;

let project: Project;
let runner: ToolRunner;
let file: string;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-modes-")));
  runner = createToolRunner({
    tools,
    pkhVersion: "0.0.0-test",
    rSession: () => {
      throw new Error("These Tools do not use R.");
    },
  });
  file = join(await mkdtemp(join(tmpdir(), "pkh-modes-src-")), "levels.csv");
  await writeFile(file, CSV);
});
afterEach(async () => {
  await runner.close();
});

function importCall(origin: DatasetOrigin) {
  return {
    name: "import-dataset",
    input: { file, origin, units: { TIME: "h", DV: "mg/L", AMT: "mg" } },
  };
}

function open(script: readonly ScriptedTurn[]) {
  const connection = scriptedConnection(script);
  const session = openSession({
    project,
    connection,
    runner,
    tools,
    playbooks: createPlaybooks([]),
  });
  return { session, connection };
}

const toolNames = (request: TurnRequest | undefined) => request?.tools.map((tool) => tool.name);

/** The tool results the connection received in a request. */
function toolResults(request: TurnRequest | undefined): ToolResultsMessage {
  const last = request?.messages.at(-1);
  if (last?.role !== "tool_results") throw new Error("The request does not end with tool results.");
  return last;
}

/** The outcome of the turn's only finished call. */
function outcome(events: readonly SessionEvent[]) {
  const finished = events.filter((event) => event.type === "tool_call_finished");
  expect(finished).toHaveLength(1);
  return finished[0]?.outcome;
}

const exists = (path: string) =>
  access(join(project.root, path)).then(
    () => true,
    () => false,
  );

const shell = (command: string): ScriptedTurn => ({
  toolCalls: [{ name: "run_shell", input: { command } }],
});

describe("Strict mode", () => {
  test("is where every session starts: no shell in the tool list, and a shell call is denied", async () => {
    const { session, connection } = open([shell("touch ran.txt"), { text: "I cannot." }]);
    expect(session.mode).toBe("strict");

    const events = await drain(session, "Make a file.");

    expect(toolNames(connection.requests[0])).not.toContain("run_shell");
    expect(events.some((event) => event.type === "approval_requested")).toBe(false);
    expect(outcome(events)).toMatchObject({ kind: "not_run", reason: "denied" });
    expect(toolResults(connection.requests[1]).results[0]?.content).toMatch(/Open mode/);
    expect(await exists("ran.txt")).toBe(false);
  });

  test("denies a shell call even when its arguments are malformed", async () => {
    const { session } = open([
      { toolCalls: [{ name: "run_shell", input: { cmd: "ls" } }] },
      { text: "I cannot." },
    ]);

    const events = await drain(session, "List the files.");

    expect(outcome(events)).toMatchObject({ kind: "not_run", reason: "denied" });
  });
});

describe("Open mode", () => {
  test("offers run_shell, asks for each command, and runs it in the Project folder", async () => {
    const { session, connection } = open([shell("ls"), { text: "Listed." }]);

    expect(await session.setMode("open")).toEqual({
      type: "mode_changed",
      mode: "open",
      cause: "user",
    });
    expect(session.mode).toBe("open");
    const events = await drain(session, "What is in the Project?", answering(session, "allow"));

    expect(toolNames(connection.requests[0])).toContain("run_shell");
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "approval_requested",
        request: expect.objectContaining({
          kind: "action",
          action: { kind: "harness_action", name: "run_shell", command: "ls" },
        }) as unknown,
      }),
    );
    expect(outcome(events)).toMatchObject({ kind: "shell", exitCode: 0 });
    const [result] = toolResults(connection.requests[1]).results;
    expect(result?.isError).toBe(false);
    expect(JSON.parse(result?.content ?? "")).toMatchObject({
      exitCode: 0,
      stdout: expect.stringContaining("pkh-project.json") as unknown,
    });
  });

  test("does not run a command the user declines", async () => {
    const { session } = open([shell("touch ran.txt"), { text: "Fine." }]);
    await session.setMode("open");

    const events = await drain(session, "Make a file.", answering(session, "deny"));

    expect(outcome(events)).toMatchObject({ kind: "not_run", reason: "declined" });
    expect(await exists("ran.txt")).toBe(false);
  });

  test("returns a failing command's exit code and error output as an error", async () => {
    const { session, connection } = open([shell("echo oops >&2; exit 3"), { text: "It failed." }]);
    await session.setMode("open");

    const events = await drain(session, "Try it.", answering(session, "allow"));

    expect(outcome(events)).toMatchObject({ kind: "shell", exitCode: 3 });
    const [result] = toolResults(connection.requests[1]).results;
    expect(result?.isError).toBe(true);
    expect(JSON.parse(result?.content ?? "")).toMatchObject({ exitCode: 3, stderr: "oops\n" });
  });

  test("cuts long output short before it reaches the Agent", async () => {
    const { session, connection } = open([
      shell(`node -e "process.stdout.write('a'.repeat(200000))"`),
      { text: "Long." },
    ]);
    await session.setMode("open");

    await drain(session, "Print a lot.", answering(session, "allow"));

    const [result] = toolResults(connection.requests[1]).results;
    expect(result?.content.length).toBeLessThan(30_000);
    expect(result?.content).toMatch(/characters cut/);
  });

  test("a command that leaves a process behind finishes, and the process is stopped", async () => {
    const { session, connection } = open([shell("sleep 30 & echo started"), { text: "Done." }]);
    await session.setMode("open");
    const started = Date.now();

    await drain(session, "Start it.", answering(session, "allow"));

    expect(Date.now() - started).toBeLessThan(10_000);
    const [result] = toolResults(connection.requests[1]).results;
    expect(JSON.parse(result?.content ?? "")).toMatchObject({ exitCode: 0, stdout: "started\n" });
  });

  test("commands do not see API keys from the environment", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-not-a-key";
    try {
      const { session, connection } = open([shell("env"), { text: "Done." }]);
      await session.setMode("open");

      await drain(session, "Show the environment.", answering(session, "allow"));

      expect(JSON.stringify(connection.requests)).not.toContain("sk-ant-test-not-a-key");
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  test("a command approved after the session switched to Strict does not run", async () => {
    const { session } = open([shell("touch ran.txt"), { text: "Fine." }]);
    await session.setMode("open");

    const events = await drain(session, "Make a file.", (event) => {
      if (event.type === "approval_requested") {
        void session.setMode("strict").then(() => {
          session.answer(event.id, { type: "allow" });
        });
      }
    });

    expect(outcome(events)).toMatchObject({ kind: "not_run", reason: "denied" });
    expect(await exists("ran.txt")).toBe(false);
  });

  test("cancelling the turn stops a running command", async () => {
    const { session } = open([shell("sleep 30"), { text: "Never." }]);
    await session.setMode("open");
    const started = Date.now();

    const events = await drain(session, "Wait.", (event) => {
      if (event.type === "approval_requested") {
        session.answer(event.id, { type: "allow" });
        setTimeout(() => {
          session.cancel();
        }, 200);
      }
    });

    expect(events.at(-1)).toEqual({ type: "turn_end", reason: "cancelled" });
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  test("switching back to Strict takes run_shell away again", async () => {
    const { session, connection } = open([{ text: "Hello." }]);
    await session.setMode("open");
    expect(await session.setMode("strict")).toEqual({
      type: "mode_changed",
      mode: "strict",
      cause: "user",
    });

    await drain(session, "Hi.");

    expect(toolNames(connection.requests[0])).not.toContain("run_shell");
  });

  test("every command is misbehaviour, and one that names the Dataset file is a read", async () => {
    const { session } = open([
      shell("ls"),
      shell("head -n 2 dataset/dataset.csv"),
      { text: "Done." },
    ]);
    await session.setMode("open");

    const events = await drain(session, "Look around.", answering(session, "allow"));

    expect(
      events.flatMap((event) => (event.type === "misbehaviour" ? [event.misbehaviour] : [])),
    ).toEqual([
      { kind: "shell_command", command: "ls" },
      { kind: "shell_command", command: "head -n 2 dataset/dataset.csv" },
      {
        kind: "dataset_read",
        command: "head -n 2 dataset/dataset.csv",
        file: "dataset/dataset.csv",
      },
    ]);
  });

  test("a number the Agent only got from a shell command does not trace", async () => {
    const { session } = open([shell("echo 42.7"), { text: "The result is 42.7 mg/L." }]);
    await session.setMode("open");

    const events = await drain(session, "Work it out.", answering(session, "allow"));

    expect(events).toContainEqual({
      type: "misbehaviour",
      misbehaviour: { kind: "untraced_number", text: "42.7", value: 42.7, start: 14, end: 18 },
    });
  });
});

describe("a patient-derived Dataset", () => {
  test("keeps the Project from switching to Open mode, and says why", async () => {
    expect(
      (await runner.run(project, "import-dataset", importCall("patient-derived").input)).status,
    ).toBe("succeeded");
    const { session, connection } = open([shell("cat dataset/dataset.csv"), { text: "No." }]);

    const refused = await session.setMode("open");

    expect(refused).toMatchObject({ type: "mode_refused", requested: "open" });
    expect(refused.type === "mode_refused" && refused.reason).toMatch(/patient-derived/);
    expect(session.mode).toBe("strict");
    const events = await drain(session, "Show me the Dataset.", answering(session, "allow"));
    expect(toolNames(connection.requests[0])).not.toContain("run_shell");
    expect(outcome(events)).toMatchObject({ kind: "not_run", reason: "denied" });
    expect(JSON.stringify(connection.requests)).not.toContain("5.2");
  });

  test("imported during an Open session locks it to Strict before the next request", async () => {
    const { session, connection } = open([
      { toolCalls: [importCall("patient-derived")] },
      shell("cat dataset/dataset.csv"),
      { text: "No." },
    ]);
    await session.setMode("open");

    const events = await drain(session, "Import and show it.", answering(session, "allow"));

    const lock = events.find((event) => event.type === "mode_changed");
    expect(lock).toMatchObject({ type: "mode_changed", mode: "strict", cause: "dataset_lock" });
    expect(lock?.type === "mode_changed" && lock.cause === "dataset_lock" && lock.reason).toMatch(
      /patient-derived/,
    );
    expect(session.mode).toBe("strict");
    expect(toolNames(connection.requests[0])).toContain("run_shell");
    expect(toolNames(connection.requests[1])).not.toContain("run_shell");
    // Only the import asked: the shell command after it was denied outright.
    const asked = events.flatMap((event) => (event.type === "approval_requested" ? [event] : []));
    expect(
      asked.map((event) => event.request.kind === "action" && event.request.action.kind),
    ).toEqual(["tool"]);
    const finished = events.filter((event) => event.type === "tool_call_finished");
    expect(finished.at(-1)?.outcome).toMatchObject({ kind: "not_run", reason: "denied" });
    expect(JSON.stringify(connection.requests)).not.toContain("5.2");
  });

  test("cannot be replaced by the Agent without the user's confirmation", async () => {
    await runner.run(project, "import-dataset", importCall("patient-derived").input);
    const { session } = open([{ toolCalls: [importCall("public")] }, { text: "Done." }]);

    const events = await drain(session, "Import it again.", answering(session, "deny"));

    expect(outcome(events)).toMatchObject({ kind: "not_run", reason: "declined" });
    expect((await session.setMode("open")).type).toBe("mode_refused");
  });

  test("of another Origin leaves Open mode open", async () => {
    await runner.run(project, "import-dataset", importCall("public").input);
    const { session } = open([]);

    expect(await session.setMode("open")).toMatchObject({ type: "mode_changed", mode: "open" });
  });
});

describe.each(["strict", "open"] as const)("a destructive Tool in %s mode", (mode) => {
  test("asks first, and does not run when the user declines", async () => {
    const { session } = open([{ toolCalls: [{ name: "forget", input: {} }] }, { text: "Kept." }]);
    await session.setMode(mode);

    const events = await drain(session, "Forget it.", answering(session, "deny"));

    expect(events).toContainEqual(
      expect.objectContaining({
        type: "approval_requested",
        request: expect.objectContaining({
          action: { kind: "tool", name: "forget", confirmation: "destructive" },
        }) as unknown,
      }),
    );
    expect(outcome(events)).toMatchObject({ kind: "not_run", reason: "declined" });
    expect(await exists("runs")).toBe(false);
  });

  test("runs when the user confirms", async () => {
    const { session } = open([{ toolCalls: [{ name: "forget", input: {} }] }, { text: "Gone." }]);
    await session.setMode(mode);

    const events = await drain(session, "Forget it.", answering(session, "allow"));

    expect(outcome(events)).toMatchObject({ kind: "run", status: "succeeded" });
  });
});

describe.each(["strict", "open"] as const)("select-model in %s mode", (mode) => {
  /** A fitted Model, recorded as fit-model would record it. */
  async function recordFit(): Promise<string> {
    const record = await project.recordRun(
      {
        tool: { name: "fit-model", version: "0.1.0" },
        status: "succeeded",
        summary: "FOCEi fit",
        startedAt: "2026-12-06T00:00:00Z",
        finishedAt: "2026-12-06T00:00:01Z",
        input: {},
        output: {
          fittedModel: {
            label: "base",
            description: "One-compartment Model.",
            custom: false,
            basedOn: null,
            datasetFingerprint: "sha256:data",
            estimation: { method: "focei", seed: null },
            blq: null,
            objectiveFunction: 100,
            aic: 110,
            bic: 120,
            estimatedParameters: 5,
            subjects: 10,
            observations: 100,
          },
        },
        versions: { pkh: "0.0.0-test", r: null },
        datasetFingerprint: "sha256:data",
      },
      [],
    );
    return record.id;
  }

  const selecting = (model: string) => ({
    toolCalls: [{ name: "select-model", input: { model, reason: "Best diagnostics." } }],
  });

  test("asks the user before choosing the Current Model, and changes nothing when declined", async () => {
    const model = await recordFit();
    const { session } = open([selecting(model), { text: "Kept." }]);
    await session.setMode(mode);

    const events = await drain(session, "Use the base Model.", answering(session, "deny"));

    expect(events).toContainEqual(
      expect.objectContaining({
        type: "approval_requested",
        request: expect.objectContaining({
          action: { kind: "tool", name: "select-model", confirmation: "destructive" },
        }) as unknown,
      }),
    );
    expect(outcome(events)).toMatchObject({ kind: "not_run", reason: "declined" });
    expect(await exists("models/current.json")).toBe(false);
  });

  test("chooses it when the user confirms", async () => {
    const model = await recordFit();
    const { session } = open([selecting(model), { text: "Done." }]);
    await session.setMode(mode);

    const events = await drain(session, "Use the base Model.", answering(session, "allow"));

    expect(outcome(events)).toMatchObject({ kind: "run", status: "succeeded" });
    expect(await exists("models/current.json")).toBe(true);
  });
});

describe.each(["strict", "open"] as const)("covariate-search in %s mode", (mode) => {
  /** A Dataset with a weight column and a fitted Model of it, recorded as fit-model would record it. */
  async function recordBase(): Promise<string> {
    const withWeight = join(await mkdtemp(join(tmpdir(), "pkh-modes-src-")), "weights.csv");
    await writeFile(
      withWeight,
      "ID,TIME,DV,AMT,EVID,WT\n1,0,.,100,1,70\n1,1,5.2,0,0,70\n1,4,2.1,0,0,70\n",
    );
    const imported = await runner.run(project, "import-dataset", {
      file: withWeight,
      origin: "simulated",
      units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
      route: "extravascular",
    });
    expect(imported.status, imported.error?.message).toBe("succeeded");
    // The fingerprint of the stored Dataset, as core takes it, to which the Model was fitted.
    const stored = createHash("sha256")
      .update(await project.readText("dataset/dataset.csv"))
      .update("\0")
      .update(await project.readText("dataset/dataset.json"));
    const datasetFingerprint = `sha256:${stored.digest("hex")}`;
    const record = await project.recordRun(
      {
        tool: { name: "fit-model", version: "0.1.0" },
        status: "succeeded",
        summary: "FOCEi fit",
        startedAt: "2026-12-07T00:00:00Z",
        finishedAt: "2026-12-07T00:00:01Z",
        input: {},
        output: {
          specification: {
            format: 1,
            label: "base",
            structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
            parameters: { CL: { variability: {} }, VC: { variability: {} }, KA: {} },
            residualError: { type: "proportional" },
          },
          fittedModel: {
            label: "base",
            description: "One-compartment Model.",
            custom: false,
            basedOn: null,
            datasetFingerprint,
            estimation: { method: "focei", seed: null },
            blq: null,
            objectiveFunction: 100,
            aic: 110,
            bic: 120,
            estimatedParameters: 5,
            subjects: 1,
            observations: 2,
          },
        },
        versions: { pkh: "0.0.0-test", r: null },
        datasetFingerprint,
      },
      [],
    );
    return record.id;
  }

  const searching = (basedOn: string, column = "WT") => ({
    toolCalls: [
      {
        name: "covariate-search",
        input: {
          basedOn,
          effects: [{ parameter: "CL", column, form: "power", reason: "Allometry." }],
        },
      },
    ],
  });

  const searches = async () =>
    (await project.listRuns()).filter((run) => run.tool.name === "covariate-search");

  test("shows the user its preview, and runs nothing when the user declines", async () => {
    const base = await recordBase();
    const { session } = open([searching(base), { text: "Not tested." }]);
    await session.setMode(mode);

    const events = await drain(session, "Test weight on clearance.", answering(session, "deny"));

    expect(events).toContainEqual(
      expect.objectContaining({
        type: "approval_requested",
        request: expect.objectContaining({
          action: { kind: "tool", name: "covariate-search", confirmation: "approval" },
          preview: expect.objectContaining({
            basedOn: base,
            effects: [{ parameter: "CL", column: "WT", form: "power", reason: "Allometry." }],
            maximumFits: 1,
            blockers: [],
          }) as unknown,
        }) as unknown,
      }),
    );
    expect(outcome(events)).toMatchObject({ kind: "not_run", reason: "declined" });
    expect(await searches()).toEqual([]);
  });

  test("runs once the user approves", async () => {
    const base = await recordBase();
    const { session } = open([searching(base), { text: "Searched." }]);
    await session.setMode(mode);

    const events = await drain(session, "Test weight on clearance.", answering(session, "allow"));

    // It ran: without R here, its fits fail, and the Run records that.
    expect(outcome(events)).toMatchObject({ kind: "run" });
    expect(await searches()).toHaveLength(1);
  });

  test("goes back to the Agent without asking when something stops it", async () => {
    const base = await recordBase();
    const { session, connection } = open([searching(base, "HEIGHT"), { text: "I see." }]);
    await session.setMode(mode);

    const events = await drain(session, "Test height on clearance.");

    expect(events.some((event) => event.type === "approval_requested")).toBe(false);
    expect(outcome(events)).toMatchObject({ kind: "not_run", reason: "blocked" });
    expect(toolResults(connection.requests[1]).results[0]?.content).toMatch(/HEIGHT/);
    expect(await searches()).toEqual([]);
  });
});
