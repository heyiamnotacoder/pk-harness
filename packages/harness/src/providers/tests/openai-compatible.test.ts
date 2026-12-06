import { describe, expect, it } from "vitest";
import { connect } from "../index.ts";
import { cassette } from "./cassette.ts";
import { apiKeyEnv, ask, collect, noSavedCredentials, PLOT, QUESTION } from "./conversation.ts";

async function ollama(tape: string) {
  const recorded = await cassette(tape);
  const connection = await connect(
    { provider: "openai-compatible", service: "ollama", languageModel: "qwen3:8b" },
    { env: {}, credentials: noSavedCredentials, transport: recorded.transport },
  );
  return { recorded, connection };
}

describe("OpenAI-compatible connection", () => {
  it("marks local Ollama models as weak at tool use", async () => {
    const { connection } = await ollama("ollama/tool-call");

    expect(connection.info).toEqual({
      provider: "openai-compatible",
      service: "ollama",
      credential: "none",
      languageModel: "qwen3:8b",
      toolUse: "weak",
      price: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: null,
      imagesInToolResults: false,
    });
  });

  it("streams text and returns the tool call", async () => {
    const { recorded, connection } = await ollama("ollama/tool-call");

    const { deltas, turn } = await collect(connection.streamTurn(ask([QUESTION])));

    expect(recorded.sent()).toEqual(recorded.recorded());
    expect(deltas).toEqual(["Running the NCA."]);
    expect(turn).toEqual({
      role: "assistant",
      text: "Running the NCA.",
      toolCalls: [
        {
          id: "call_b9k2xq7d",
          name: "nca",
          arguments: '{"dataset":"theophylline"}',
          input: { dataset: "theophylline" },
        },
      ],
      stopReason: "tool_calls",
      providerStopReason: "tool_calls",
      usage: { inputTokens: 210, outputTokens: 31, cacheReadTokens: 0, cacheWriteTokens: 0 },
      languageModel: "qwen3:8b",
    });
  });

  it("sends the conversation back with a failed Tool result marked as an error", async () => {
    const first = await ollama("ollama/tool-call");
    const { turn: toolTurn } = await collect(first.connection.streamTurn(ask([QUESTION])));
    const { recorded, connection } = await ollama("ollama/tool-result");

    const { turn } = await collect(
      connection.streamTurn(
        ask(
          [
            QUESTION,
            toolTurn,
            {
              role: "tool_results",
              results: [
                {
                  callId: "call_b9k2xq7d",
                  content: 'Dataset "theophylline" is not in this Project.',
                  isError: true,
                  // Chat Completions' tool messages are text: the image is left out.
                  images: [PLOT],
                },
              ],
            },
          ],
          { maxOutputTokens: 2000 },
        ),
      ),
    );

    expect(recorded.sent()).toEqual(recorded.recorded());
    expect(turn).toMatchObject({ text: "Median Cmax is 8.6 mg/L.", stopReason: "end" });
  });

  it("keeps a weak model's malformed tool call for the Agent loop to reject", async () => {
    const { connection } = await ollama("ollama/malformed-tool-call");

    const { turn } = await collect(connection.streamTurn(ask([QUESTION])));

    expect(turn).toMatchObject({
      toolCalls: [
        { id: "call_0", name: "nca", arguments: "{dataset: theophylline}", input: undefined },
      ],
      stopReason: "tool_calls",
      providerStopReason: "stop",
      usage: null,
    });
  });

  it("assembles tool calls streamed in fragments and interleaved", async () => {
    const recorded = await cassette("openrouter/parallel-tool-calls");
    const connection = await connect(
      {
        provider: "openai-compatible",
        service: "openrouter",
        languageModel: "anthropic/claude-sonnet-5-5",
      },
      {
        env: apiKeyEnv("OPENROUTER_API_KEY"),
        credentials: noSavedCredentials,
        transport: recorded.transport,
      },
    );

    const { turn } = await collect(
      connection.streamTurn(
        ask([{ role: "user", text: "Run an NCA on theophylline and on warfarin." }]),
      ),
    );

    expect(recorded.sent()).toEqual(recorded.recorded());
    expect(connection.info.toolUse).toBe("strong");
    expect(turn).toMatchObject({
      text: "",
      toolCalls: [
        { id: "toolu_vrtx_01", input: { dataset: "theophylline" } },
        { id: "toolu_vrtx_02", input: { dataset: "warfarin" } },
      ],
      stopReason: "tool_calls",
      usage: { inputTokens: 55, outputTokens: 58, cacheReadTokens: 400, cacheWriteTokens: 0 },
    });
  });

  it("reports a language model the service does not have as not found", async () => {
    const { connection } = await ollama("ollama/model-not-found");

    await expect(collect(connection.streamTurn(ask([QUESTION])))).rejects.toMatchObject({
      kind: "not_found",
      retryable: false,
      status: 404,
    });
  });

  it("reports a stream cut off before the turn finished as a retryable connection failure", async () => {
    const { connection } = await ollama("ollama/cut-off");

    await expect(collect(connection.streamTurn(ask([QUESTION])))).rejects.toMatchObject({
      kind: "connection",
      retryable: true,
    });
  });

  it("needs a base URL for a custom service", async () => {
    await expect(
      connect(
        { provider: "openai-compatible", service: "custom", languageModel: "local" },
        { env: {}, credentials: noSavedCredentials },
      ),
    ).rejects.toMatchObject({ kind: "config" });
  });
});
