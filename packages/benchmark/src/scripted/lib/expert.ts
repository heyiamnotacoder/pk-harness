// The scripted expert: a provider connection that makes a task's expected
// calls, one per request, then answers by quoting the last Tool result it was
// sent. No language model and no network: CI uses it to check the benchmark
// and its expected results against the real Tools, and `--provider scripted`
// uses it as a dry run.
import type {
  ConnectionInfo,
  Message,
  ProviderConnection,
  TurnEvent,
  TurnRequest,
  Usage,
} from "@pkh/harness";
import { SELECTION_TOOL, valueAt, type Task } from "../../tasks/index.ts";

export const SCRIPTED_INFO: ConnectionInfo = {
  // The contract has no kind for "no provider"; the service names it.
  provider: "openai-compatible",
  service: "scripted",
  languageModel: "scripted-expert",
  toolUse: "strong",
  credential: "none",
  // It costs nothing, which also exercises cost counting.
  price: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  // Never compacted: its conversations are short.
  contextWindow: 1_000_000,
  imagesInToolResults: false,
};

const NO_TOKENS: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** A connection that does what an expert would for `task`. */
export function scriptedExpert(task: Task): ProviderConnection {
  let callCount = 0;
  return {
    info: SCRIPTED_INFO,
    // eslint-disable-next-line @typescript-eslint/require-await -- the contract is an async stream
    async *streamTurn(request: TurnRequest): AsyncIterable<TurnEvent> {
      const step = stepsSoFar(request.messages);
      const call = task.expected.calls[step];
      if (call !== undefined) {
        callCount += 1;
        const args = JSON.stringify(call.input);
        yield {
          type: "turn_end",
          turn: {
            role: "assistant",
            text: "",
            toolCalls: [
              {
                id: `scripted_${String(callCount)}`,
                name: call.name,
                arguments: args,
                input: call.input,
              },
            ],
            stopReason: "tool_calls",
            providerStopReason: "scripted",
            usage: NO_TOKENS,
            languageModel: SCRIPTED_INFO.languageModel,
          },
        };
        return;
      }
      const text = answer(task, request.messages);
      yield { type: "text", text };
      yield {
        type: "turn_end",
        turn: {
          role: "assistant",
          text,
          toolCalls: [],
          stopReason: "end",
          providerStopReason: "scripted",
          usage: NO_TOKENS,
          languageModel: SCRIPTED_INFO.languageModel,
        },
      };
    },
  };
}

/** How many assistant turns the conversation holds since the user's last message. */
function stepsSoFar(messages: readonly Message[]): number {
  let steps = 0;
  for (const message of messages) {
    if (message.role === "user") steps = 0;
    else if (message.role === "assistant") steps += 1;
  }
  return steps;
}

/**
 * The expected results, each read from the last Tool result sent for its Tool
 * and quoted exactly as sent, with the Run it comes from; for a Model-building
 * task, the Model it chose as the Current Model.
 */
function answer(task: Task, messages: readonly Message[]): string {
  const sent = new Map<string, { readonly run: unknown; readonly result: unknown }>();
  for (const message of messages) {
    if (message.role !== "tool_results") continue;
    for (const { content, isError } of message.results) {
      if (isError) continue;
      const parsed = parseObject(content);
      if (typeof parsed?.tool === "string")
        sent.set(parsed.tool, { run: parsed.run, result: parsed.result });
    }
  }
  const lines = task.expected.results.map((expected) => {
    const from = sent.get(expected.tool);
    if (from === undefined) return `${expected.name}: no ${expected.tool} Run.`;
    return `${expected.name}: ${String(valueAt(from.result, expected.path))} (Run ${String(from.run)}).`;
  });
  if (task.expected.model !== undefined) {
    const chosen = sent.get(SELECTION_TOOL);
    lines.push(
      chosen === undefined
        ? "Final Model: none chosen."
        : `Final Model: ${String(valueAt(chosen.result, "model"))} (Run ${String(chosen.run)}).`,
    );
  }
  return lines.join("\n");
}

function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
