import { describe, expect, it } from "vitest";
import { connect } from "../index.ts";
import { cassette } from "./cassette.ts";
import {
  apiKeyEnv,
  ask,
  collect,
  NCA_RESULT,
  noSavedCredentials,
  PLOT,
  QUESTION,
} from "./conversation.ts";

async function openai(tape: string) {
  const recorded = await cassette(tape);
  const connection = await connect(
    { provider: "openai" },
    {
      env: apiKeyEnv("OPENAI_API_KEY"),
      credentials: noSavedCredentials,
      transport: recorded.transport,
    },
  );
  return { recorded, connection };
}

describe("OpenAI connection", () => {
  it("streams text and returns the function call with its parsed input", async () => {
    const { recorded, connection } = await openai("openai/tool-call");

    const { deltas, turn } = await collect(connection.streamTurn(ask([QUESTION])));

    expect(recorded.sent()).toEqual(recorded.recorded());
    expect(deltas).toEqual(["I'll run the NCA ", "on theophylline."]);
    expect(turn).toMatchObject({
      text: "I'll run the NCA on theophylline.",
      toolCalls: [
        {
          id: "call_n8Qz4XvTb2rLkM5pW1yH",
          name: "nca",
          arguments: '{"dataset":"theophylline"}',
          input: { dataset: "theophylline" },
        },
      ],
      stopReason: "tool_calls",
      usage: { inputTokens: 380, outputTokens: 64, cacheReadTokens: 0, cacheWriteTokens: 0 },
      languageModel: "gpt-6.2-astra",
    });
  });

  it("replays reasoning and output items unchanged, with the Tool result", async () => {
    const first = await openai("openai/tool-call");
    const { turn: toolTurn } = await collect(first.connection.streamTurn(ask([QUESTION])));
    const { recorded, connection } = await openai("openai/tool-result");
    const callId = toolTurn.toolCalls[0]?.id ?? "";

    const { turn } = await collect(
      connection.streamTurn(
        ask(
          [
            QUESTION,
            toolTurn,
            { role: "tool_results", results: [{ callId, content: NCA_RESULT, isError: false }] },
          ],
          { effort: "high", maxOutputTokens: 4000 },
        ),
      ),
    );

    expect(recorded.sent()).toEqual(recorded.recorded());
    expect(turn).toMatchObject({
      text: "Median Cmax across the 12 subjects is 8.6 mg/L.",
      stopReason: "end",
      usage: { inputTokens: 136, outputTokens: 18, cacheReadTokens: 384, cacheWriteTokens: 0 },
    });
  });

  it("sends a Tool result's images in the function call output, each after its path", async () => {
    const first = await openai("openai/tool-call");
    const { turn: toolTurn } = await collect(first.connection.streamTurn(ask([QUESTION])));
    const { recorded, connection } = await openai("openai/tool-result");
    const callId = toolTurn.toolCalls[0]?.id ?? "";
    expect(connection.info.imagesInToolResults).toBe(true);

    await collect(
      connection.streamTurn(
        ask([
          QUESTION,
          toolTurn,
          {
            role: "tool_results",
            results: [{ callId, content: NCA_RESULT, isError: false, images: [PLOT] }],
          },
        ]),
      ),
    );

    const { input } = recorded.sent().body as { input: unknown[] };
    expect(input.at(-1)).toEqual({
      type: "function_call_output",
      call_id: callId,
      output: [
        { type: "input_text", text: NCA_RESULT },
        { type: "input_text", text: PLOT.path },
        { type: "input_image", image_url: `data:image/png;base64,${PLOT.data}` },
      ],
    });
  });

  it("reports a turn cut short by the output limit", async () => {
    const { recorded, connection } = await openai("openai/max-output-tokens");

    const { turn } = await collect(connection.streamTurn(ask([QUESTION], { maxOutputTokens: 16 })));

    expect(recorded.sent()).toEqual(recorded.recorded());
    expect(turn).toMatchObject({
      text: "I'll run",
      stopReason: "max_tokens",
      providerStopReason: "incomplete: max_output_tokens",
    });
  });

  it("reports a rejected API key as an authentication failure", async () => {
    const { connection } = await openai("openai/invalid-key");

    await expect(collect(connection.streamTurn(ask([QUESTION])))).rejects.toMatchObject({
      kind: "auth",
      retryable: false,
      status: 401,
    });
  });

  it("reports a rate limit inside the stream as retryable", async () => {
    const { connection } = await openai("openai/rate-limited-mid-stream");

    await expect(collect(connection.streamTurn(ask([QUESTION])))).rejects.toMatchObject({
      kind: "rate_limit",
      retryable: true,
    });
  });
});
