// The session's system prompt and the read_playbook harness action (D24, D33).
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, type Project, type ToolRunner } from "@pkh/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { SYSTEM_PROMPT_VERSION } from "../../conversation/index.ts";
import { createPlaybooks, type Playbooks } from "../../playbooks/index.ts";
import type { TurnRequest } from "../../providers/index.ts";
import { openSession } from "../index.ts";
import { drain, scriptedConnection, testRunner, testTools, type ScriptedTurn } from "./scripted.ts";

const NCA_TEXT = "# NCA\n\nCheck the Dataset Profile first.\n";

const playbooks = createPlaybooks([
  { name: "nca", description: "Non-compartmental analysis.", version: "1.2.0", text: NCA_TEXT },
  {
    name: "simulation",
    description: "Simulate a regimen.",
    version: "0.1.0",
    text: "# Simulation\n",
  },
]);

let project: Project;
let runner: ToolRunner;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-agent-playbooks-")));
  runner = testRunner();
});
afterEach(async () => {
  await runner.close();
});

function open(script: readonly ScriptedTurn[], library: Playbooks = playbooks) {
  const connection = scriptedConnection(script);
  const session = openSession({
    project,
    connection,
    runner,
    tools: testTools,
    playbooks: library,
  });
  return { session, connection };
}

function lastToolResult(request: TurnRequest | undefined) {
  const last = request?.messages.at(-1);
  if (last?.role !== "tool_results") throw new Error("The request does not end with tool results.");
  return last.results[0];
}

describe("the system prompt", () => {
  test("is the versioned prompt, listing the Playbooks but not their text", async () => {
    const { session, connection } = open([{ text: "Hello." }]);

    await drain(session, "Hi");

    const system = connection.requests[0]?.system ?? "";
    expect(system).toContain("- nca: Non-compartmental analysis.");
    expect(system).toContain("Permission Mode is Strict");
    expect(system).not.toContain("Check the Dataset Profile first.");
    expect(session.systemPromptVersion).toBe(SYSTEM_PROMPT_VERSION);
  });
});

describe("read_playbook", () => {
  test("is offered with the Playbook names after the Tools", async () => {
    const { session, connection } = open([{ text: "Hello." }]);

    await drain(session, "Hi");

    const tools = connection.requests[0]?.tools ?? [];
    expect(tools.map((tool) => tool.name)).toEqual(["lookup", "long-fit", "read_playbook"]);
    expect(tools.at(-1)?.inputSchema).toMatchObject({
      properties: { name: { enum: ["nca", "simulation"] } },
      required: ["name"],
    });
  });

  test("is not offered when the session has no Playbooks", async () => {
    const { session, connection } = open([{ text: "Hello." }], createPlaybooks([]));

    await drain(session, "Hi");

    expect(connection.requests[0]?.tools.map((tool) => tool.name)).toEqual(["lookup", "long-fit"]);
  });

  test("returns the Playbook's full text and records its name and version", async () => {
    const { session, connection } = open([
      { toolCalls: [{ name: "read_playbook", input: { name: "nca" } }] },
      { toolCalls: [{ name: "read_playbook", input: { name: "nca" } }] },
      { text: "I will follow the NCA Playbook." },
    ]);

    const events = await drain(session, "Run an NCA.");

    const result = lastToolResult(connection.requests[1]);
    expect(result?.isError).toBe(false);
    expect(result?.content).toContain(NCA_TEXT);
    expect(result?.content).toContain("version 1.2.0");
    expect(events).toContainEqual({
      type: "tool_call_finished",
      callId: "call_1",
      name: "read_playbook",
      outcome: { kind: "playbook", name: "nca", version: "1.2.0" },
    });
    // Read twice, recorded once: the transcript lists each Playbook read (D33).
    expect(session.playbooksRead).toEqual([{ name: "nca", version: "1.2.0" }]);
    // A Playbook read is not a Run.
    expect(await readdir(join(project.root, "runs")).catch(() => [])).toEqual([]);
  });

  test("answers an unknown name with an error result naming the Playbooks", async () => {
    const { session, connection } = open([
      { toolCalls: [{ name: "read_playbook", input: { name: "pop-pk" } }] },
      { text: "There is no such Playbook." },
    ]);

    const events = await drain(session, "Fit a Model.");

    const result = lastToolResult(connection.requests[1]);
    expect(result?.isError).toBe(true);
    expect(result?.content).toMatch(/no Playbook named "pop-pk".*nca, simulation/);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "tool_call_finished",
        outcome: expect.objectContaining({ kind: "not_run", reason: "invalid" }) as unknown,
      }),
    );
    expect(session.playbooksRead).toEqual([]);
  });

  test("answers arguments without a name with an error result", async () => {
    const { session, connection } = open([
      { toolCalls: [{ name: "read_playbook", input: { playbook: "nca" } }] },
      { text: "Sorry." },
    ]);

    await drain(session, "Run an NCA.");

    const result = lastToolResult(connection.requests[1]);
    expect(result?.isError).toBe(true);
    expect(result?.content).toMatch(/"name"/);
  });
});
