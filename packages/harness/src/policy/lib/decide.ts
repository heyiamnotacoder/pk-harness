// What the Agent may do: one decision for every action it requests.

/**
 * An action the Agent asked for: a Tool from core's registry, or one of the
 * loop's own harness actions (`read_playbook`, `run_shell`), which are not Tools.
 */
export type RequestedAction =
  | { readonly kind: "tool"; readonly name: string }
  | { readonly kind: "harness_action"; readonly name: string };

/** `ask` means the user must approve the action before it runs. */
export type Decision =
  | { readonly outcome: "allow" }
  | { readonly outcome: "ask"; readonly reason: string }
  | { readonly outcome: "deny"; readonly reason: string };

/**
 * Decide whether an action may run. For now every Tool is allowed and nothing
 * else is (D15's Strict mode); Permission Modes (M2-4) add the mode, the
 * Dataset Origin and destructive Tools to this decision.
 */
export function decide(action: RequestedAction): Decision {
  switch (action.kind) {
    case "tool":
      return { outcome: "allow" };
    case "harness_action":
      return {
        outcome: "deny",
        reason: `The action "${action.name}" is not available: only Tools may run in this session.`,
      };
  }
}
