// The harness actions: the loop's own entries in the Agent's tool list, which
// produce no numbers and are not Tools. Their names use underscores so they
// never collide with kebab-case Tool names. `read_playbook` is the first;
// `run_shell` (Open mode, M2-4) joins it.
import type { Playbooks } from "../../playbooks/index.ts";
import type { ToolDefinition } from "../../providers/index.ts";
import type { ToolCallOutcome } from "../events.ts";

export interface HarnessAction {
  readonly definition: ToolDefinition;
  /** Carry out a call with its parsed arguments: what the Agent is sent, and what the UI is told. */
  run(input: unknown): Promise<HarnessActionResult>;
}

export interface HarnessActionResult {
  readonly content: string;
  /** A harness action never makes a Run. */
  readonly outcome: Exclude<ToolCallOutcome, { kind: "run" }>;
}

/** The session's harness actions by name; `read_playbook` only when there are Playbooks to read. */
export function harnessActions(playbooks: Playbooks): ReadonlyMap<string, HarnessAction> {
  const actions = new Map<string, HarnessAction>();
  if (playbooks.catalogue.length > 0) actions.set(READ_PLAYBOOK, readPlaybook(playbooks));
  return actions;
}

const READ_PLAYBOOK = "read_playbook";

function readPlaybook(playbooks: Playbooks): HarnessAction {
  const names = playbooks.catalogue.map((entry) => entry.name);
  const invalid = (message: string): HarnessActionResult => ({
    content: message,
    outcome: { kind: "not_run", reason: "invalid", message },
  });
  return {
    definition: {
      name: READ_PLAYBOOK,
      description:
        "Read a Playbook: the workflow and decision rules for one kind of task. Read the Playbook for a task before you start it.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", enum: names, description: "The Playbook's name." },
        },
        required: ["name"],
        additionalProperties: false,
      },
    },
    run(input) {
      const name = nameOf(input);
      if (name === undefined) {
        return Promise.resolve(
          invalid(`Call read_playbook with a JSON object such as {"name": "${names[0] ?? ""}"}.`),
        );
      }
      const playbook = playbooks.get(name);
      if (playbook === undefined) {
        return Promise.resolve(
          invalid(`There is no Playbook named "${name}". The Playbooks are ${names.join(", ")}.`),
        );
      }
      return Promise.resolve({
        content: `Playbook ${playbook.name}, version ${playbook.version}\n\n${playbook.text}`,
        outcome: { kind: "playbook", name: playbook.name, version: playbook.version },
      });
    },
  };
}

function nameOf(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null || !("name" in input)) return undefined;
  return typeof input.name === "string" ? input.name : undefined;
}
