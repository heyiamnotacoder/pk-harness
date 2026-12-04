// What the Agent may do: one decision for every action it requests.

/**
 * What the Agent may do in a session (D15): Strict, Tools and Playbooks only;
 * Open, also shell commands the user approves one by one.
 */
export type PermissionMode = "strict" | "open";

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

/** Harness actions the Agent may take in every Permission Mode. */
const ALWAYS_ALLOWED: readonly string[] = ["read_playbook"];

/**
 * Decide whether an action may run. For now every Tool and reading a Playbook
 * are allowed and nothing else is (D15's Strict mode); Permission Modes (M2-4)
 * add the mode, the Dataset Origin and destructive Tools to this decision.
 */
export function decide(action: RequestedAction): Decision {
  switch (action.kind) {
    case "tool":
      return { outcome: "allow" };
    case "harness_action":
      if (ALWAYS_ALLOWED.includes(action.name)) return { outcome: "allow" };
      return {
        outcome: "deny",
        reason: `The action "${action.name}" is not available: only Tools and read_playbook may run in this session.`,
      };
  }
}
