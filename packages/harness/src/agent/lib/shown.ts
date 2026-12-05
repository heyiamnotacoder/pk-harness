// What the Agent was shown or wrote down itself: what its answers may quote (D20).
import type { Message } from "../../providers/index.ts";
import { RUN_SHELL } from "./shell.ts";

/**
 * The texts an answer's numbers may trace to: the system prompt, the user's
 * messages, the arguments of the Agent's own tool calls and the results sent
 * back to it (for a Tool, its Run's summary and `agentView`; a Playbook's
 * text). Never the Agent's own text, or it could quote its own invention, and
 * never a shell command or its output: only Tools produce numbers (ADR-0001).
 */
export function shownToAgent(system: string, messages: readonly Message[]): string[] {
  const shellCalls = new Set(
    messages.flatMap((message) =>
      message.role === "assistant"
        ? message.toolCalls.filter((call) => call.name === RUN_SHELL).map((call) => call.id)
        : [],
    ),
  );
  return [
    system,
    ...messages.flatMap((message) => {
      switch (message.role) {
        case "user":
          return [message.text];
        case "assistant":
          return message.toolCalls
            .filter((call) => !shellCalls.has(call.id))
            .map((call) => call.arguments);
        case "tool_results":
          return message.results
            .filter((result) => !shellCalls.has(result.callId))
            .map((result) => result.content);
      }
    }),
  ];
}
