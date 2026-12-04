// Permission Modes through the session API (D15, D30, D32): Strict and Open,
// shell commands on approval, the lock to Strict for patient-derived Datasets,
// and destructive Tools asking in every mode.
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
import { openSession, type Session, type SessionEvent } from "../index.ts";
import { drain, scriptedConnection, type ScriptedTurn } from "./scripted.ts";

/** Removes earlier work, so the user must confirm it. */
const forget = defineTool({
  name: "forget",
  description: "Forgets earlier work.",
  version: "1.0.0",
  input: z.object({}).strict(),
  output: z.object({}),
  destructive: true,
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
  const session = openSession({ project, connection, runner, tools, system: "Use the Tools." });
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

/** Answers every approval request with `answer`. */
const answering =
  (session: Session, answer: "allow" | "deny") =>
  (event: SessionEvent): void => {
    if (event.type === "approval_requested") session.answer(event.id, { type: answer });
  };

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
    expect(events.some((event) => event.type === "approval_requested")).toBe(false);
    expect(JSON.stringify(connection.requests)).not.toContain("5.2");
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
          action: { kind: "tool", name: "forget", destructive: true },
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
