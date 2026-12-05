// Transcripts (D33) and compaction from Project records (D31), through the session API.
import { execFile } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { initProject, type Project, type ToolRunner } from "@pkh/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  listTranscripts,
  readTranscript,
  SYSTEM_PROMPT_VERSION,
  type RecordedEvent,
  type TranscriptRecord,
} from "../../conversation/index.ts";
import { createPlaybooks } from "../../playbooks/index.ts";
import type { NativeContent } from "../../providers/index.ts";
import { openSession, type SessionOptions } from "../index.ts";
import {
  answering,
  drain,
  REQUEST_USAGE,
  scriptedConnection,
  testRunner,
  testTools,
  type ScriptedTurn,
} from "./scripted.ts";

const git = async (cwd: string, ...args: string[]) =>
  (await promisify(execFile)("git", args, { cwd })).stdout.trim();

const playbooks = createPlaybooks([
  { name: "nca", description: "Non-compartmental analysis.", version: "1.3.0", text: "# NCA\n" },
]);

let project: Project;
let runner: ToolRunner;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-transcripts-")));
  runner = testRunner();
});
afterEach(async () => {
  await runner.close();
});

function open(
  script: readonly ScriptedTurn[],
  options: Partial<Omit<SessionOptions, "connection">> & {
    contextWindow?: number | null;
  } = {},
) {
  const { contextWindow, ...rest } = options;
  const connection = scriptedConnection(
    script,
    contextWindow === undefined ? {} : { contextWindow },
  );
  const session = openSession({
    project,
    connection,
    runner,
    tools: testTools,
    playbooks,
    ...rest,
  });
  return { session, connection };
}

/** The records of a transcript file, parsed. */
async function records(id: string): Promise<TranscriptRecord[]> {
  const text = await project.readText(`transcripts/${id}.jsonl`);
  return text
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as TranscriptRecord);
}

function eventsOf(saved: readonly TranscriptRecord[]): RecordedEvent[] {
  return saved.flatMap((record) => (record.type === "event" ? [record.event] : []));
}

const lookupThenAnswer: ScriptedTurn[] = [
  { toolCalls: [{ name: "read_playbook", input: { name: "nca" } }] },
  { toolCalls: [{ name: "lookup", input: { group: "A" } }] },
  { text: "The median is 8.6 mg/L." },
];

describe("a session's transcript", () => {
  test("is committed at each turn's end, with the language model, prompt and Playbook versions", async () => {
    const { session } = open(lookupThenAnswer);
    await drain(session, "What is the median in group A?");

    expect(await listTranscripts(project)).toEqual([session.transcriptId]);
    expect(await git(project.root, "status", "--porcelain")).toBe("");
    expect(await git(project.root, "log", "-1", "--format=%s")).toContain(session.transcriptId);

    await session.close();
    const saved = await records(session.transcriptId);
    expect(saved[0]).toMatchObject({
      type: "header",
      format: 1,
      provider: "anthropic",
      service: "scripted",
      languageModel: "scripted-1",
      systemPromptVersion: SYSTEM_PROMPT_VERSION,
      permissionMode: "strict",
      resumedFrom: null,
    });
    expect(saved).toContainEqual({
      type: "message",
      message: { role: "user", text: "What is the median in group A?" },
    });
    const assistant = saved.find(
      (record) =>
        record.type === "message" &&
        record.message.role === "assistant" &&
        record.message.text === "The median is 8.6 mg/L.",
    );
    expect(assistant).toMatchObject({ languageModel: "scripted-1" });
    const events = eventsOf(saved);
    expect(events.filter((event) => event.type === "tool_call_finished")).toMatchObject([
      { outcome: { kind: "playbook", name: "nca", version: "1.3.0" } },
      { outcome: { kind: "run", runId: "0001" } },
    ]);
    expect(events).toContainEqual({ type: "turn_end", reason: "end" });
    // The streamed text is in the assistant message, not delta by delta.
    expect(events.map((event) => event.type)).not.toContain("text");
    expect(saved.at(-1)).toMatchObject({
      type: "closing",
      playbooksRead: [{ name: "nca", version: "1.3.0" }],
      usage: { tokens: { inputTokens: 3 * REQUEST_USAGE.inputTokens } },
    });
    expect(await git(project.root, "status", "--porcelain")).toBe("");
  });

  test("records mode changes and the user's answers to approvals", async () => {
    const { session } = open([
      { toolCalls: [{ name: "run_shell", input: { command: "echo hello" } }] },
      { text: "Done." },
    ]);
    await session.setMode("open");
    const events = await drain(session, "Say hello.", answering(session, "allow"));
    const request = events.find((event) => event.type === "approval_requested");
    await session.close();

    const saved = await records(session.transcriptId);
    expect(eventsOf(saved)).toContainEqual({ type: "mode_changed", mode: "open", cause: "user" });
    expect(eventsOf(saved)).toContainEqual({
      type: "approval_answered",
      id: request?.id,
      answer: { type: "allow" },
    });
  });

  test("holds only what the Agent was shown, so no Identifier from the data reaches it", async () => {
    const { session } = open(lookupThenAnswer);
    await drain(session, "What is the median in group A?");
    await session.close();

    // The lookup Tool's output holds a name and record number that its agentView leaves out.
    const text = await project.readText(`transcripts/${session.transcriptId}.jsonl`);
    expect(text).toContain("8.6");
    expect(text).not.toContain("Jane Doe");
    expect(text).not.toContain("123456");
  });

  test("is not saved for a session without a turn", async () => {
    const { session } = open([]);
    await session.setMode("open");
    await session.close();
    expect(await listTranscripts(project)).toEqual([]);
  });
});

describe("resuming a session from its transcript", () => {
  test("replays the conversation, with the provider's native content unchanged", async () => {
    const native: NativeContent = {
      format: "anthropic-messages",
      data: [
        { type: "thinking", thinking: "", signature: "c2lnbmF0dXJl/+=" },
        { type: "text", text: "The median is 8.6 mg/L." },
      ],
    };
    const first = open([{ text: "The median is 8.6 mg/L.", native }]);
    await drain(first.session, "What is the median?");
    await first.session.close();

    const transcript = await readTranscript(project, first.session.transcriptId);
    const second = open([{ text: "Yes." }], { resume: transcript });
    await drain(second.session, "Are you sure?");

    expect(second.connection.requests[0]?.messages).toEqual([
      { role: "user", text: "What is the median?" },
      { role: "assistant", text: "The median is 8.6 mg/L.", toolCalls: [], native },
      { role: "user", text: "Are you sure?" },
    ]);
    await second.session.close();
    expect(second.session.transcriptId).not.toBe(first.session.transcriptId);
    expect((await records(second.session.transcriptId))[0]).toMatchObject({
      type: "header",
      resumedFrom: first.session.transcriptId,
    });
    // The new transcript stands on its own: resuming it again gives the whole conversation.
    expect((await readTranscript(project, second.session.transcriptId)).messages).toHaveLength(4);
  });
});

describe("compaction", () => {
  /** Two requests near the window: the second turn's last request reports 9,000 input tokens. */
  const nearTheWindow = { ...REQUEST_USAGE, inputTokens: 9_000 };

  test("replaces earlier turns with a Project State summary built from the Project's records", async () => {
    const { session, connection } = open(
      [
        ...lookupThenAnswer,
        { text: "Anything else?", usage: nearTheWindow },
        { text: "Here is what we have." },
      ],
      { contextWindow: 10_000 },
    );
    await drain(session, "What is the median in group A?");
    await drain(session, "Thanks.");
    const events = await drain(session, "Where are we?");

    expect(events.find((event) => event.type === "compacted")).toMatchObject({
      replacedMessages: 8,
      contextWindow: 10_000,
    });
    const [summary, question, ...rest] = connection.requests.at(-1)?.messages ?? [];
    expect(rest).toEqual([]);
    expect(question).toEqual({ role: "user", text: "Where are we?" });
    expect(summary?.role).toBe("user");
    const text = summary?.role === "user" ? summary.text : "";
    // From the records: the Run with its summary and its agentView, and the Playbooks read.
    expect(text).toContain("Run 0001 lookup");
    expect(text).toContain("Median of group A");
    expect(text).toContain('"median":8.6');
    expect(text).toContain("nca 1.3.0");
    // Not from the earlier turns.
    expect(text).not.toContain("What is the median in group A?");
    expect(text).not.toContain("Anything else?");
    expect(text).not.toContain("Jane Doe");

    await session.close();
    // The full transcript stays on disk, with the compaction recorded where it happened.
    const saved = await records(session.transcriptId);
    expect(saved).toContainEqual({ type: "message", message: { role: "user", text: "Thanks." } });
    expect(saved.find((record) => record.type === "compaction")).toMatchObject({ summary: text });
    // Resuming continues from the summary, not from the replaced turns.
    const resumed = await readTranscript(project, session.transcriptId);
    expect(resumed.messages[0]).toEqual({ role: "user", text });
    expect(resumed.messages).toHaveLength(3);
    expect(resumed.summarized).toBe(true);

    // A transcript of a resumed session keeps the summary as a summary.
    const next = open([{ text: "Still here." }], { resume: resumed });
    await drain(next.session, "And now?");
    await next.session.close();
    const again = await readTranscript(project, next.session.transcriptId);
    expect(again.summarized).toBe(true);
    expect(again.messages[0]).toEqual({ role: "user", text });

    // A resumed conversation is measured before its first request, and compacted if it must be.
    const small = open([{ text: "Compacted." }], { resume: again, contextWindow: 10 });
    const smallEvents = await drain(small.session, "And after that?");
    expect(smallEvents.map((event) => event.type)).toContain("compacted");
    expect(small.connection.requests[0]?.messages).toHaveLength(2);
    await small.session.close();
  });

  test("leaves the conversation alone below the window, or when the window is unknown", async () => {
    for (const contextWindow of [100_000, null]) {
      const { session, connection } = open(
        [{ text: "One.", usage: nearTheWindow }, { text: "Two." }],
        { contextWindow },
      );
      await drain(session, "First.");
      const events = await drain(session, "Second.");
      expect(events.map((event) => event.type)).not.toContain("compacted");
      expect(connection.requests.at(-1)?.messages).toHaveLength(3);
    }
  });
});
