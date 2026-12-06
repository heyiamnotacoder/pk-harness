// The conversation every provider test replays: one Tool, one question, one Tool result.
import type { CredentialStore } from "../credentials.ts";
import type {
  AssistantTurn,
  Message,
  ToolDefinition,
  ToolImage,
  TurnEvent,
  TurnRequest,
} from "../index.ts";

export const SYSTEM = "You are a pharmacometrics assistant. Every number comes from a Tool.";
export const QUESTION: Message = { role: "user", text: "Run an NCA on the theophylline dataset." };
export const NCA_RESULT = '{"subjects":12,"cmax":{"median":8.6,"unit":"mg/L"}}';
/** A one-pixel PNG, standing in for a diagnostic plot. */
export const PLOT: ToolImage = {
  path: "runs/0003/vpc.png",
  mediaType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
};

export const NCA_TOOL: ToolDefinition = {
  name: "nca",
  description: "Non-compartmental analysis: Cmax, Tmax and AUClast per subject.",
  inputSchema: {
    type: "object",
    properties: { dataset: { type: "string", description: "Dataset name" } },
    required: ["dataset"],
    additionalProperties: false,
  },
};

export function ask(messages: readonly Message[], extra: Partial<TurnRequest> = {}): TurnRequest {
  return { system: SYSTEM, messages, tools: [NCA_TOOL], ...extra };
}

/** Drains a turn: its text deltas, and the finished turn. */
export async function collect(
  events: AsyncIterable<TurnEvent>,
): Promise<{ deltas: string[]; turn: AssistantTurn }> {
  const deltas: string[] = [];
  let turn: AssistantTurn | undefined;
  for await (const event of events) {
    if (event.type === "text") deltas.push(event.text);
    else turn = event.turn;
  }
  if (turn === undefined) throw new Error("The stream ended without a turn_end event.");
  return { deltas, turn };
}

/** A credential store with nothing in it, so tests never read the user's real file. */
export const noSavedCredentials: CredentialStore = {
  read: () => Promise.resolve(undefined),
  write: () => Promise.reject(new Error("read-only")),
  remove: () => Promise.reject(new Error("read-only")),
  update: () => Promise.reject(new Error("read-only")),
};

/** The live key when recording, a placeholder when replaying. */
export function apiKeyEnv(name: string): Record<string, string> {
  return { [name]: process.env[name] ?? "test-key" };
}
