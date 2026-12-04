// What the Agent was shown or wrote down itself: what its answers may quote (D20).
import type { Message } from "../../providers/index.ts";

/**
 * The texts an answer's numbers may trace to: the system prompt, the user's
 * messages, the arguments of the Agent's own tool calls and every result sent
 * back to it (for a Tool, its Run's summary and `agentView`). Never the
 * Agent's own text, or it could quote its own invention.
 */
export function shownToAgent(system: string, messages: readonly Message[]): string[] {
  return [
    system,
    ...messages.flatMap((message) => {
      switch (message.role) {
        case "user":
          return [message.text];
        case "assistant":
          return message.toolCalls.map((call) => call.arguments);
        case "tool_results":
          return message.results.map((result) => result.content);
      }
    }),
  ];
}
