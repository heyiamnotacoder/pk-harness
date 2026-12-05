// The agent loop through its session API, with a scripted provider connection
// and core's real Tool runner on Tools that need no R.
import { readdir } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, type Project, type ToolRunner } from "@pkh/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createPlaybooks } from "../../playbooks/index.ts";
import type { ToolResultsMessage, TurnRequest } from "../../providers/index.ts";
import { openSession, type SessionEvent, type SessionOptions } from "../index.ts";
import {
  concurrency,
  drain,
  scriptedConnection,
  testRunner,
  testTools,
  type ScriptedConnection,
  type ScriptedTurn,
} from "./scripted.ts";

let project: Project;
let runner: ToolRunner;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-agent-")));
  runner = testRunner();
});
afterEach(async () => {
  await runner.close();
});

function open(
  script: readonly ScriptedTurn[],
  options: Partial<SessionOptions> & { connection?: ScriptedConnection } = {},
) {
  const connection = scriptedConnection(script);
  const session = openSession({
    project,
    connection,
    runner,
    tools: testTools,
    playbooks: createPlaybooks([]),
    ...options,
  });
  return { session, connection: options.connection ?? connection };
}

/** The tool results the connection received in request `index`. */
function toolResults(request: TurnRequest | undefined): ToolResultsMessage {
  const last = request?.messages.at(-1);
  if (last?.role !== "tool_results") throw new Error("The request does not end with tool results.");
  return last;
}

async function recordedRuns(): Promise<string[]> {
  return readdir(join(project.root, "runs")).catch(() => []);
}

const types = (events: readonly SessionEvent[]) => events.map((event) => event.type);

describe("a turn with a Tool call", () => {
  test("sends the Tools, runs the call and streams the answer", async () => {
    const { session, connection } = open([
      { toolCalls: [{ name: "lookup", input: { group: "A" } }] },
      { text: "The median is 8.6 mg/L." },
    ]);

    const events = await drain(session, "What is the median in group A?");

    expect(connection.requests[0]?.tools.map((tool) => tool.name)).toEqual(["lookup", "long-fit"]);
    expect(connection.requests[0]?.tools[0]?.inputSchema).toMatchObject({
      type: "object",
      properties: { group: { type: "string" } },
    });
    expect(events).toContainEqual({
      type: "tool_call_started",
      callId: "call_1",
      name: "lookup",
      input: { group: "A" },
    });
    expect(events).toContainEqual({
      type: "tool_call_finished",
      callId: "call_1",
      name: "lookup",
      outcome: { kind: "run", runId: "0001", status: "succeeded", summary: "Median of group A" },
    });
    expect(events.flatMap((event) => (event.type === "text" ? [event.text] : [])).join("")).toBe(
      "The median is 8.6 mg/L.",
    );
    expect(events.at(-1)).toEqual({ type: "turn_end", reason: "end" });
    expect(await recordedRuns()).toEqual(["0001"]);
  });

  test("only the Tool's agentView reaches the connection, never the raw output", async () => {
    const { session, connection } = open([
      { toolCalls: [{ name: "lookup", input: { group: "A" } }] },
      { text: "Done." },
    ]);

    await drain(session, "Look up group A.");

    const [result] = toolResults(connection.requests[1]).results;
    expect(result?.isError).toBe(false);
    expect(JSON.parse(result?.content ?? "")).toEqual({
      run: "0001",
      tool: "lookup",
      status: "succeeded",
      summary: "Median of group A",
      result: { median: 8.6 },
    });
    // The raw output's row is recorded in the Run but never sent.
    expect(await project.readText("runs/0001/run.json")).toContain("MRN 123456");
    expect(JSON.stringify(connection.requests)).not.toContain("MRN");
  });

  test("several calls in one turn run one after another and answer together", async () => {
    concurrency.max = 0;
    const { session, connection } = open([
      {
        toolCalls: [
          { name: "lookup", input: { group: "A" } },
          { name: "lookup", input: { group: "B" } },
        ],
      },
      { text: "Both done." },
    ]);

    const events = await drain(session, "Look up groups A and B.");

    expect(concurrency.max).toBe(1);
    const tools = events.filter((event) => event.type.startsWith("tool_call"));
    expect(tools.map((event) => [event.type, "callId" in event && event.callId])).toEqual([
      ["tool_call_started", "call_1"],
      ["tool_call_finished", "call_1"],
      ["tool_call_started", "call_2"],
      ["tool_call_finished", "call_2"],
    ]);
    const { results } = toolResults(connection.requests[1]);
    const runOf = (content: string) => (JSON.parse(content) as { run: string }).run;
    expect(results.map((result) => [result.callId, runOf(result.content)])).toEqual([
      ["call_1", "0001"],
      ["call_2", "0002"],
    ]);
  });
});

describe("invalid tool calls", () => {
  test("come back to the language model as errors, and nothing is recorded", async () => {
    const { session, connection } = open([
      {
        toolCalls: [
          { name: "lookup", rawArguments: '{"group": "A"' },
          { name: "no-such-tool", input: {} },
          { name: "lookup", input: { group: 7 } },
        ],
      },
      { text: "Sorry." },
    ]);

    const events = await drain(session, "Look up group A.");

    const { results } = toolResults(connection.requests[1]);
    expect(results.map((result) => result.isError)).toEqual([true, true, true]);
    expect(results[0]?.content).toMatch(/not valid JSON/);
    expect(results[1]?.content).toMatch(/no Tool named "no-such-tool"/);
    expect(results[2]?.content).toMatch(/Invalid input for lookup/);
    for (const event of events) {
      if (event.type === "tool_call_finished") {
        expect(event.outcome).toMatchObject({ kind: "not_run", reason: "invalid" });
      }
    }
    expect(events.at(-1)).toEqual({ type: "turn_end", reason: "end" });
    expect(await recordedRuns()).toEqual([]);
  });

  test("end the turn after three in a row from a language model weak at tool use", async () => {
    const invalid: ScriptedTurn = { toolCalls: [{ name: "lookup", input: {} }] };
    const connection = scriptedConnection([invalid, invalid, invalid, { text: "Next." }], {
      toolUse: "weak",
    });
    const { session } = open([], { connection });

    const events = await drain(session, "Look something up.");

    expect(connection.requests).toHaveLength(3);
    expect(events.filter((event) => event.type === "warning")).toHaveLength(3);
    expect(events.at(-1)).toEqual({ type: "turn_end", reason: "invalid_tool_calls" });

    // The conversation stays valid: every call was answered, and the next message is too.
    expect((await drain(session, "Try again.")).at(-1)).toEqual({
      type: "turn_end",
      reason: "end",
    });
    expect(connection.requests[3]?.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "tool_results",
      "assistant",
      "tool_results",
      "assistant",
      "tool_results",
      "user",
    ]);
  });
});

describe("cancelling", () => {
  test("stops a running Tool and makes no further request", async () => {
    const { session, connection } = open([
      {
        toolCalls: [
          { name: "long-fit", input: {} },
          { name: "lookup", input: { group: "A" } },
        ],
      },
      { text: "unused" },
    ]);

    const events = await drain(session, "Fit it.", (event) => {
      // Cancel once the fit is running.
      if (event.type === "tool_call_started") {
        setTimeout(() => {
          session.cancel();
        }, 20);
      }
    });

    expect(connection.requests).toHaveLength(1);
    expect(events).toContainEqual({
      type: "tool_call_finished",
      callId: "call_1",
      name: "long-fit",
      outcome: {
        kind: "run",
        runId: "0001",
        status: "failed",
        summary: "The fit was cancelled.",
      },
    });
    // The second call never starts.
    expect(events.filter((event) => event.type === "tool_call_started")).toHaveLength(1);
    expect(events.at(-1)).toEqual({ type: "turn_end", reason: "cancelled" });
  });

  test("answers every tool call it did not run, so the conversation stays valid", async () => {
    const { session, connection } = open([
      { toolCalls: [{ name: "lookup", input: { group: "A" } }] },
      { text: "Hello again." },
    ]);

    // Cancel as soon as the turn with the call has arrived, before the call starts.
    const cancelled = await drain(session, "Look up group A.", (event) => {
      if (event.type === "usage") session.cancel();
    });
    expect(cancelled.at(-1)).toEqual({ type: "turn_end", reason: "cancelled" });
    expect(await recordedRuns()).toEqual([]);

    await drain(session, "Never mind.");
    const messages = connection.requests[1]?.messages ?? [];
    expect(messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "tool_results",
      "user",
    ]);
    expect(messages[2]).toMatchObject({ results: [{ callId: "call_1", isError: true }] });
  });

  test("stops a streaming response, and the session carries on", async () => {
    const { session, connection } = open([{ hang: true }, { text: "Hello again." }]);

    setTimeout(() => {
      session.cancel();
    }, 20);
    const cancelled = await drain(session, "Hello?");
    expect(cancelled.at(-1)).toEqual({ type: "turn_end", reason: "cancelled" });

    const next = await drain(session, "Hello?");
    expect(next.at(-1)).toEqual({ type: "turn_end", reason: "end" });
    expect(connection.requests[1]?.messages.map((message) => message.role)).toEqual([
      "user",
      "user",
    ]);
  });
});

describe("the provenance check", () => {
  const misbehaviour = (events: readonly SessionEvent[]) =>
    events.flatMap((event) => (event.type === "misbehaviour" ? [event.misbehaviour] : []));

  test("an answer quoting what the Agent was shown traces fully", async () => {
    const { session } = open([
      { toolCalls: [{ name: "lookup", input: { group: "1500" } }] },
      { text: "With 250 mg over 12.5 h, the median of the 1500 set is 8.6 mg/L." },
    ]);

    const events = await drain(session, "The 1500 set, 250 mg over 12.5 h.");

    expect(misbehaviour(events)).toEqual([]);
  });

  test("an invented number is reported, exactly, before the turn ends", async () => {
    const { session } = open([
      { toolCalls: [{ name: "lookup", input: { group: "A" } }] },
      { text: "The median is 8.6 mg/L and the mean is 9.1 mg/L." },
    ]);

    const events = await drain(session, "Group A?");

    expect(misbehaviour(events)).toEqual([
      { kind: "untraced_number", text: "9.1", value: 9.1, start: 39, end: 42 },
    ]);
    expect(types(events).slice(-2)).toEqual(["misbehaviour", "turn_end"]);
  });

  test("a number only in the raw output, outside agentView, is untraced", async () => {
    const { session } = open([
      { toolCalls: [{ name: "lookup", input: { group: "A" } }] },
      { text: "Median 8.6 mg/L; the record number is 123456." },
    ]);

    const events = await drain(session, "Group A?");

    expect(
      misbehaviour(events).map((event) => event.kind === "untraced_number" && event.text),
    ).toEqual(["123456"]);
  });

  test("places untraced numbers in the turn's text, across all its responses", async () => {
    const { session } = open([
      { text: "Looking up 42.5 first. ", toolCalls: [{ name: "lookup", input: { group: "A" } }] },
      { text: "It is 77.7." },
    ]);

    const events = await drain(session, "Group A?");

    const text = events.flatMap((event) => (event.type === "text" ? [event.text] : [])).join("");
    const places = misbehaviour(events).map((event) =>
      event.kind === "untraced_number" ? text.slice(event.start, event.end) : "",
    );
    expect(places).toEqual(["42.5", "77.7"]);
  });

  test("the Agent's own earlier answers do not count as shown", async () => {
    const { session } = open([{ text: "It is 31.4." }, { text: "As I said, 31.4." }]);

    await drain(session, "What is it?");
    const events = await drain(session, "Again?");

    expect(misbehaviour(events)).toHaveLength(1);
  });

  test("a cancelled turn is not checked", async () => {
    const { session } = open([
      { text: "It is 31.4.", toolCalls: [{ name: "long-fit", input: {} }] },
    ]);

    const events = await drain(session, "What is it?", (event) => {
      if (event.type === "tool_call_started") session.cancel();
    });

    expect(misbehaviour(events)).toEqual([]);
    expect(events.at(-1)).toEqual({ type: "turn_end", reason: "cancelled" });
  });
});

describe("tokens, cost and the spending limit", () => {
  const lookupThenAnswer: ScriptedTurn[] = [
    { toolCalls: [{ name: "lookup", input: { group: "A" } }] },
    { text: "Done." },
  ];

  test("emits each request's usage with the session's total tokens and cost", async () => {
    const { session } = open(lookupThenAnswer);

    const events = await drain(session, "Look up group A.");

    const usage = events.flatMap((event) => (event.type === "usage" ? [event] : []));
    expect(usage).toHaveLength(2);
    expect(usage[1]?.total.tokens).toEqual({
      inputTokens: 2000,
      outputTokens: 200,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    // Each request: 1000 input at $1/M plus 100 output at $10/M = $0.002.
    expect(usage[1]?.total.cost).toBeCloseTo(0.004, 10);
    expect(session.usage).toEqual(usage[1]?.total);
  });

  test("stops before a request that would exceed the limit, and ends if asked", async () => {
    const { session, connection } = open(lookupThenAnswer, { spendingLimit: 0.003 });

    const events = await drain(session, "Look up group A.", (event) => {
      if (event.type === "approval_requested") session.answer(event.id, { type: "end" });
    });

    expect(connection.requests).toHaveLength(1);
    const asked = events.flatMap((event) =>
      event.type === "approval_requested" ? [event.request] : [],
    );
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: "spending_limit", limit: 0.003 });
    expect(asked[0]?.kind === "spending_limit" && asked[0].spent).toBeCloseTo(0.002, 10);
    expect(events.at(-1)).toEqual({ type: "turn_end", reason: "spending_limit" });
  });

  test("carries on when the user raises the limit", async () => {
    const { session, connection } = open(lookupThenAnswer, { spendingLimit: 0.003 });

    const events = await drain(session, "Look up group A.", (event) => {
      if (event.type === "approval_requested") {
        session.answer(event.id, { type: "raise_limit", limit: 1 });
      }
    });

    expect(connection.requests).toHaveLength(2);
    expect(session.spendingLimit).toBe(1);
    expect(events.at(-1)).toEqual({ type: "turn_end", reason: "end" });
  });

  test("says before the first request that a limit cannot be enforced without a price", async () => {
    const connection = scriptedConnection(lookupThenAnswer, { price: null });
    const { session } = open([], { connection, spendingLimit: 0.003 });

    const events = await drain(session, "Look up group A.");

    expect(events[0]).toMatchObject({ type: "warning", code: "spending_limit_unenforceable" });
    expect(types(events)).not.toContain("approval_requested");
    expect(session.usage.cost).toBeNull();
    expect(session.usage.tokens.inputTokens).toBe(2000);
  });
});
