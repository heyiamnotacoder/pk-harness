import { describe, expect, it } from "vitest";
import { connect, ProviderError } from "../index.ts";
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

async function anthropic(tape: string) {
  const recorded = await cassette(tape);
  const connection = await connect(
    { provider: "anthropic" },
    {
      env: apiKeyEnv("ANTHROPIC_API_KEY"),
      credentials: noSavedCredentials,
      transport: recorded.transport,
    },
  );
  return { recorded, connection };
}

describe("Anthropic connection", () => {
  it("streams text and returns the tool call with its parsed input", async () => {
    const { recorded, connection } = await anthropic("anthropic/tool-call");

    const { deltas, turn } = await collect(connection.streamTurn(ask([QUESTION])));

    expect(recorded.sent()).toEqual(recorded.recorded());
    expect(deltas).toEqual(["I'll run the NCA ", "on theophylline."]);
    expect(turn).toMatchObject({
      role: "assistant",
      text: "I'll run the NCA on theophylline.",
      toolCalls: [
        {
          id: "toolu_01A09q90qw90lq917835lq9",
          name: "nca",
          arguments: '{"dataset":"theophylline"}',
          input: { dataset: "theophylline" },
        },
      ],
      stopReason: "tool_calls",
      providerStopReason: "tool_use",
      usage: { inputTokens: 412, outputTokens: 87, cacheReadTokens: 0, cacheWriteTokens: 1830 },
      languageModel: "claude-opus-5-5",
    });
  });

  it("replays the previous turn unchanged, thinking block included, with the Tool result", async () => {
    const first = await anthropic("anthropic/tool-call");
    const { turn: toolTurn } = await collect(first.connection.streamTurn(ask([QUESTION])));
    const { recorded, connection } = await anthropic("anthropic/tool-result");
    const callId = toolTurn.toolCalls[0]?.id ?? "";

    const { turn } = await collect(
      connection.streamTurn(
        ask(
          [
            QUESTION,
            toolTurn,
            { role: "tool_results", results: [{ callId, content: NCA_RESULT, isError: false }] },
          ],
          { effort: "high" },
        ),
      ),
    );

    expect(recorded.sent()).toEqual(recorded.recorded());
    expect(turn).toMatchObject({
      text: "Median Cmax across the 12 subjects is 8.6 mg/L.",
      toolCalls: [],
      stopReason: "end",
      usage: { inputTokens: 96, outputTokens: 19, cacheReadTokens: 2242, cacheWriteTokens: 0 },
    });
  });

  it("sends a Tool result's images as image blocks, each after its path", async () => {
    const first = await anthropic("anthropic/tool-call");
    const { turn: toolTurn } = await collect(first.connection.streamTurn(ask([QUESTION])));
    const { recorded, connection } = await anthropic("anthropic/tool-result");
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

    const { messages } = recorded.sent().body as { messages: { content: unknown }[] };
    expect(messages.at(-1)?.content).toEqual([
      {
        type: "tool_result",
        tool_use_id: callId,
        content: [
          { type: "text", text: NCA_RESULT },
          { type: "text", text: PLOT.path },
          { type: "image", source: { type: "base64", media_type: "image/png", data: PLOT.data } },
        ],
        is_error: false,
      },
    ]);
  });

  it("reports a rate limit as a retryable ProviderError", async () => {
    const { connection } = await anthropic("anthropic/rate-limited");

    const failure = collect(connection.streamTurn(ask([QUESTION])));

    await expect(failure).rejects.toThrow(ProviderError);
    await expect(failure).rejects.toMatchObject({
      kind: "rate_limit",
      retryable: true,
      status: 429,
    });
  });

  it("reports an overload inside the stream as retryable", async () => {
    const { connection } = await anthropic("anthropic/overloaded-mid-stream");

    await expect(collect(connection.streamTurn(ask([QUESTION])))).rejects.toMatchObject({
      kind: "overloaded",
      retryable: true,
    });
  });

  it("stops mid-stream when the request is cancelled", async () => {
    const { connection } = await anthropic("anthropic/tool-call");
    const controller = new AbortController();
    let finished = false;

    const consume = async () => {
      for await (const event of connection.streamTurn(ask([QUESTION]), {
        signal: controller.signal,
      })) {
        if (event.type === "text") controller.abort();
        else finished = true;
      }
    };

    await expect(consume()).rejects.toMatchObject({ kind: "cancelled" });
    expect(finished).toBe(false);
  });

  it("does not start when the request is already cancelled", async () => {
    const { connection } = await anthropic("anthropic/tool-call");
    const controller = new AbortController();
    controller.abort();

    await expect(
      collect(connection.streamTurn(ask([QUESTION]), { signal: controller.signal })),
    ).rejects.toMatchObject({ kind: "cancelled", retryable: false });
  });
});
