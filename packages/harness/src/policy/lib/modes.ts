// Permission Modes (D15) and the lock to Strict for patient-derived Datasets (D30).
import type { DatasetOrigin } from "@pkh/core";

export const PERMISSION_MODES = ["strict", "open"] as const;

/**
 * What the Agent may do. Strict: Tools and `read_playbook` only. Open: also
 * shell commands, each approved by the user.
 */
export type PermissionMode = (typeof PERMISSION_MODES)[number];

/** The mode a session may be in, and whether the Project's Dataset locked it. */
export type PermittedMode =
  | { readonly mode: PermissionMode; readonly locked: false }
  | { readonly mode: "strict"; readonly locked: true; readonly reason: string };

const LOCK_REASON =
  "This Project's Dataset is patient-derived, so the session stays in Strict mode: in Open mode a shell command could read the Dataset and send it to the language model's provider (ADR-0002, D30).";

/**
 * The mode a session that asks for `requested` may be in: Strict whenever the
 * Project's Dataset is patient-derived, whatever the user asks (D30).
 * `datasetOrigin` is `null` while the Project has no Dataset.
 */
export function permittedMode(
  requested: PermissionMode,
  datasetOrigin: DatasetOrigin | null,
): PermittedMode {
  if (requested === "open" && datasetOrigin === "patient-derived") {
    return { mode: "strict", locked: true, reason: LOCK_REASON };
  }
  return { mode: requested, locked: false };
}
