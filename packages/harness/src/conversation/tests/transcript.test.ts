// Reading transcripts back: what a resumed session starts from.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, type Project } from "@pkh/core";
import { beforeEach, describe, expect, test } from "vitest";
import {
  listTranscripts,
  readTranscript,
  TranscriptError,
  type TranscriptRecord,
} from "../index.ts";

let project: Project;
beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-transcript-")));
});

const header: TranscriptRecord = {
  type: "header",
  format: 1,
  id: "20261205-110000-abcd",
  startedAt: "2026-12-05T11:00:00.000Z",
  provider: "anthropic",
  service: "anthropic",
  languageModel: "claude-opus-5-5",
  credential: "api_key",
  systemPromptVersion: "1.0.0",
  permissionMode: "strict",
  resumedFrom: null,
};

async function save(id: string, lines: readonly (TranscriptRecord | string)[]): Promise<void> {
  const content = lines
    .map((line) => (typeof line === "string" ? line : JSON.stringify(line)))
    .join("\n");
  await project.saveFiles([{ path: `transcripts/${id}.jsonl`, content: `${content}\n` }], "Save");
}

describe("reading a transcript", () => {
  test("answers the tool calls of a session that stopped in the middle of a turn", async () => {
    await save("20261205-110000-abcd", [
      header,
      { type: "message", message: { role: "user", text: "Run NCA." } },
      {
        type: "message",
        languageModel: "claude-opus-5-5",
        message: {
          role: "assistant",
          text: "",
          toolCalls: [{ id: "call_1", name: "nca", arguments: "{}", input: {} }],
        },
      },
    ]);

    const transcript = await readTranscript(project, "20261205-110000-abcd");
    expect(transcript.header.languageModel).toBe("claude-opus-5-5");
    expect(transcript.messages.at(-1)).toEqual({
      role: "tool_results",
      results: [{ callId: "call_1", content: "Not run: the session ended first.", isError: true }],
    });
  });

  test("lists transcripts oldest first and refuses what is not one", async () => {
    await save("20261205-120000-0001", [header, "{not json"]);
    await save("20261205-110000-0002", [
      { type: "message", message: { role: "user", text: "Hi" } },
    ]);
    expect(await listTranscripts(project)).toEqual([
      "20261205-110000-0002",
      "20261205-120000-0001",
    ]);

    await expect(readTranscript(project, "20261205-120000-0001")).rejects.toThrow(
      /line 2 is not valid JSON/,
    );
    await expect(readTranscript(project, "20261205-110000-0002")).rejects.toThrow(
      /does not start with exactly one header/,
    );
    await expect(readTranscript(project, "missing")).rejects.toThrow(TranscriptError);
    await expect(readTranscript(project, "../runs/0001/run")).rejects.toThrow(
      /not a transcript id/,
    );
  });
});
