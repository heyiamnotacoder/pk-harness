// The read_playbook harness action (D24): a Playbook's full text on demand.
// Not a Tool: it produces no Run. Allowed in every Permission Mode.
import type { Playbooks } from "../../playbooks/index.ts";
import type { ToolDefinition } from "../../providers/index.ts";
import type { ToolCallOutcome } from "../events.ts";

export const READ_PLAYBOOK = "read_playbook";

/** How the Agent sees read_playbook in its tool list: the catalogue's names as an enum. */
export function readPlaybookDefinition(playbooks: Playbooks): ToolDefinition {
  return {
    name: READ_PLAYBOOK,
    description:
      "Read a Playbook: the workflow and decision rules for one kind of task. Read the Playbook for a task before you start it.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          enum: playbooks.catalogue.map((entry) => entry.name),
          description: "The Playbook's name.",
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
  };
}

export interface PlaybookCallResult {
  /** What the Agent is sent. */
  readonly content: string;
  readonly outcome: Extract<ToolCallOutcome, { kind: "playbook" | "not_run" }>;
}

/** Answer a read_playbook call: the Playbook's text and version, or an `invalid` error. */
export function readPlaybook(playbooks: Playbooks, input: unknown): PlaybookCallResult {
  const names = playbooks.catalogue.map((entry) => entry.name);
  const invalid = (message: string): PlaybookCallResult => ({
    content: message,
    outcome: { kind: "not_run", reason: "invalid", message },
  });
  const name = nameOf(input);
  if (name === undefined) {
    return invalid(
      `Call ${READ_PLAYBOOK} with a JSON object such as {"name": "${names[0] ?? ""}"}.`,
    );
  }
  const playbook = playbooks.get(name);
  if (playbook === undefined) {
    return invalid(`There is no Playbook named "${name}". The Playbooks are ${names.join(", ")}.`);
  }
  return {
    content: `Playbook ${playbook.name}, version ${playbook.version}\n\n${playbook.text}`,
    outcome: { kind: "playbook", name: playbook.name, version: playbook.version },
  };
}

function nameOf(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null || !("name" in input)) return undefined;
  return typeof input.name === "string" ? input.name : undefined;
}
