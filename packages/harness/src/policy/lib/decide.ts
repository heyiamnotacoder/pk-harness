// What the Agent may do: one decision for every action it requests (D15, D30, D32).
import type { Confirmation, DatasetOrigin } from "@pkh/core";
import { permittedMode, type PermissionMode } from "./modes.ts";

/**
 * An action the Agent asked for: a Tool from core's registry (with why it
 * needs the user's confirmation, if it does), or one of the loop's own
 * harness actions, which are not Tools.
 */
export type RequestedAction =
  | {
      readonly kind: "tool";
      readonly name: string;
      readonly confirmation: Confirmation | null;
    }
  | { readonly kind: "harness_action"; readonly name: "read_playbook" }
  | { readonly kind: "harness_action"; readonly name: "run_shell"; readonly command: string };

/** What a decision depends on besides the action. */
export interface PolicyContext {
  /** The mode the session asked for; a patient-derived Dataset makes it Strict. */
  readonly mode: PermissionMode;
  /** The Origin of the Project's Dataset, `null` while it has none. */
  readonly datasetOrigin: DatasetOrigin | null;
}

/** `ask` means the user must approve the action before it runs. */
export type Decision =
  | { readonly outcome: "allow" }
  | { readonly outcome: "ask"; readonly reason: string }
  | { readonly outcome: "deny"; readonly reason: string };

const ALLOW: Decision = { outcome: "allow" };

/** A Tool runs unless it needs the user's confirmation, in every mode. */
function toolDecision(tool: string, confirmation: Confirmation | null): Decision {
  switch (confirmation) {
    case null:
      return ALLOW;
    case "destructive":
      return {
        outcome: "ask",
        reason: `The Tool "${tool}" can change or remove earlier work, so it runs only if you confirm.`,
      };
    case "approval":
      return {
        outcome: "ask",
        reason: `The Tool "${tool}" runs only once you approve what it would do.`,
      };
  }
}

/**
 * Decide whether an action may run:
 * - Tools run, except those that need the user's confirmation, which ask in
 *   every mode: destructive ones (D32) and those whose input the user
 *   approves, such as a covariate search's effects (D41).
 * - `read_playbook` runs in every mode.
 * - `run_shell` asks in Open mode, every command, and is denied in Strict mode
 *   and on a patient-derived Dataset (D15, D30).
 */
export function decide(action: RequestedAction, context: PolicyContext): Decision {
  switch (action.kind) {
    case "tool":
      return toolDecision(action.name, action.confirmation);
    case "harness_action":
      switch (action.name) {
        case "read_playbook":
          return ALLOW;
        case "run_shell": {
          const permitted = permittedMode(context.mode, context.datasetOrigin);
          if (permitted.locked) return { outcome: "deny", reason: permitted.reason };
          if (permitted.mode === "strict") {
            return {
              outcome: "deny",
              reason:
                "Shell commands run only in Open mode, and this session is in Strict mode: use the Tools, or ask the user to switch to Open mode.",
            };
          }
          return {
            outcome: "ask",
            reason:
              "The Agent wants to run this shell command in the Project folder. Its output goes back to the Agent.",
          };
        }
      }
  }
}
