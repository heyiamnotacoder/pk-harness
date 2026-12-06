// Test agents: provider connections whose every turn a test writes, from the
// request the session sent.
import {
  ProviderError,
  type ConnectionInfo,
  type ProviderConnection,
  type TurnEvent,
  type TurnRequest,
} from "@pkh/harness";

export interface Step {
  readonly text?: string;
  readonly calls?: readonly { readonly name: string; readonly input: unknown }[];
  /** Throw this instead of answering. */
  readonly fail?: ProviderError;
  /** Stream nothing until the request is cancelled. */
  readonly hang?: boolean;
}

export const TEST_INFO: ConnectionInfo = {
  provider: "anthropic",
  service: "test",
  languageModel: "test-1",
  toolUse: "strong",
  credential: "api_key",
  // $0.002 for each request's 1000 input and 100 output tokens.
  price: { input: 1, output: 10, cacheRead: 0.1, cacheWrite: 1.25 },
  // Never compacted: its conversations are short.
  contextWindow: 1_000_000,
  imagesInToolResults: true,
};

/** A connection that answers request number `n` (from 0) with `script(request, n)`. */
export function testAgent(
  script: (request: TurnRequest, n: number) => Step,
): ProviderConnection & { readonly requests: TurnRequest[] } {
  const requests: TurnRequest[] = [];
  let calls = 0;
  return {
    info: TEST_INFO,
    requests,
    async *streamTurn(request, options = {}): AsyncIterable<TurnEvent> {
      requests.push(structuredClone(request));
      const step = script(request, requests.length - 1);
      if (step.fail !== undefined) throw step.fail;
      if (step.hang === true) {
        await new Promise<void>((resolve) => {
          options.signal?.addEventListener(
            "abort",
            () => {
              resolve();
            },
            { once: true },
          );
        });
        throw new ProviderError("cancelled", "Cancelled.");
      }
      const text = step.text ?? "";
      if (text !== "") yield { type: "text", text };
      const toolCalls = (step.calls ?? []).map((call) => {
        calls += 1;
        return {
          id: `call_${String(calls)}`,
          name: call.name,
          arguments: JSON.stringify(call.input),
          input: call.input,
        };
      });
      yield {
        type: "turn_end",
        turn: {
          role: "assistant",
          text,
          toolCalls,
          stopReason: toolCalls.length > 0 ? "tool_calls" : "end",
          providerStopReason: "test",
          usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 },
          languageModel: "test-1",
        },
      };
    },
  };
}
