// Test fixtures for the agent loop: a provider connection that plays pre-written
// turns and keeps every request it received, and small Tools that need no R.
import {
  createToolRegistry,
  createToolRunner,
  defineTool,
  type ToolRegistry,
  type ToolRunner,
} from "@pkh/core";
import { z } from "zod";
import {
  ProviderError,
  type AssistantTurn,
  type NativeContent,
  type ConnectionInfo,
  type ProviderConnection,
  type StopReason,
  type ToolCall,
  type TurnEvent,
  type TurnRequest,
  type Usage,
} from "../../providers/index.ts";
import type { Session, SessionEvent } from "../index.ts";

export interface ScriptedTurn {
  readonly text?: string;
  /** Each call's input, or its raw arguments when they must not be valid JSON. */
  readonly toolCalls?: readonly (
    | { readonly name: string; readonly input: unknown }
    | { readonly name: string; readonly rawArguments: string }
  )[];
  readonly stopReason?: StopReason;
  readonly usage?: Usage | null;
  /** Stream nothing until the request is cancelled. */
  readonly hang?: boolean;
  /** The provider's own record of the turn, which must be replayed unchanged. */
  readonly native?: NativeContent;
}

/** 1000 input and 100 output tokens: $0.002 at the scripted price. */
export const REQUEST_USAGE: Usage = {
  inputTokens: 1000,
  outputTokens: 100,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

export const SCRIPTED_INFO: ConnectionInfo = {
  provider: "anthropic",
  service: "scripted",
  languageModel: "scripted-1",
  toolUse: "strong",
  credential: "api_key",
  price: { input: 1, output: 10, cacheRead: 0.1, cacheWrite: 1.25 },
  contextWindow: 1_000_000,
  imagesInToolResults: true,
};

export interface ScriptedConnection extends ProviderConnection {
  /** Every request received, deep-copied when it arrived. */
  readonly requests: TurnRequest[];
}

export function scriptedConnection(
  script: readonly ScriptedTurn[],
  info: Partial<ConnectionInfo> = {},
): ScriptedConnection {
  const requests: TurnRequest[] = [];
  let callCount = 0;
  return {
    info: { ...SCRIPTED_INFO, ...info },
    requests,
    async *streamTurn(request, options = {}): AsyncIterable<TurnEvent> {
      requests.push(structuredClone(request));
      const step = script[requests.length - 1];
      if (step === undefined) throw new Error(`The script has no turn ${String(requests.length)}.`);
      const { signal } = options;
      if (step.hang === true) {
        await new Promise<void>((resolve) => {
          if (signal?.aborted === true) resolve();
          signal?.addEventListener(
            "abort",
            () => {
              resolve();
            },
            { once: true },
          );
        });
      }
      if (signal?.aborted === true) throw new ProviderError("cancelled", "Cancelled.");

      const text = step.text ?? "";
      if (text !== "") {
        const half = Math.ceil(text.length / 2);
        yield { type: "text", text: text.slice(0, half) };
        if (text.length > half) yield { type: "text", text: text.slice(half) };
      }
      const toolCalls = (step.toolCalls ?? []).map((call): ToolCall => {
        callCount += 1;
        const args = "rawArguments" in call ? call.rawArguments : JSON.stringify(call.input);
        return {
          id: `call_${String(callCount)}`,
          name: call.name,
          arguments: args,
          input: parse(args),
        };
      });
      const turn: AssistantTurn = {
        role: "assistant",
        text,
        toolCalls,
        stopReason: step.stopReason ?? (toolCalls.length > 0 ? "tool_calls" : "end"),
        providerStopReason: "scripted",
        usage: step.usage === undefined ? REQUEST_USAGE : step.usage,
        languageModel: "scripted-1",
        ...(step.native === undefined ? {} : { native: step.native }),
      };
      yield { type: "turn_end", turn };
    },
  };
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** How many `lookup` Tools were running at once, at most. */
export const concurrency = { running: 0, max: 0 };

/** Holds a value the Agent must never see: only the median passes `agentView`. */
const lookup = defineTool({
  name: "lookup",
  description: "Looks up the median concentration of a named group.",
  version: "1.0.0",
  input: z.object({ group: z.string() }).strict(),
  output: z.object({ median: z.number(), rows: z.array(z.string()) }),
  async execute({ group }) {
    concurrency.running += 1;
    concurrency.max = Math.max(concurrency.max, concurrency.running);
    await new Promise((resolve) => setTimeout(resolve, 20));
    concurrency.running -= 1;
    return {
      output: { median: 8.6, rows: ["Jane Doe, MRN 123456"] },
      summary: `Median of group ${group}`,
    };
  },
  agentView: ({ median }) => ({ median }),
});

/** Runs until cancelled, like a long fit. */
const longFit = defineTool({
  name: "long-fit",
  description: "A fit that takes a long time.",
  version: "1.0.0",
  input: z.object({}).strict(),
  output: z.object({}),
  execute: (_input, { signal }) =>
    new Promise((_resolve, reject) => {
      const cancelled = () => {
        reject(new Error("The fit was cancelled."));
      };
      if (signal?.aborted === true) cancelled();
      signal?.addEventListener("abort", cancelled, { once: true });
    }),
  agentView: (output) => output,
});

export const testTools: ToolRegistry = createToolRegistry([lookup, longFit]);

export function testRunner(): ToolRunner {
  return createToolRunner({
    tools: testTools,
    pkhVersion: "0.0.0-test",
    rSession: () => {
      throw new Error("These Tools do not use R.");
    },
  });
}

/**
 * Sends a message and collects the turn's events. `react` sees each event as it
 * arrives, to answer approvals or cancel.
 */
export async function drain(
  session: Session,
  text: string,
  react: (event: SessionEvent) => void = () => undefined,
): Promise<SessionEvent[]> {
  const events: SessionEvent[] = [];
  for await (const event of session.send(text)) {
    events.push(event);
    react(event);
  }
  return events;
}

/** For `drain`: answers every approval request with `answer`, as a user would. */
export function answering(
  session: Session,
  answer: "allow" | "deny",
): (event: SessionEvent) => void {
  return (event) => {
    if (event.type === "approval_requested") session.answer(event.id, { type: answer });
  };
}
