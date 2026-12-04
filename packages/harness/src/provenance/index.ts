// The provenance module (D20): which numbers in an Agent answer trace to what
// the Agent was shown, and the one shape of misbehaviour events.
export { checkProvenance, type CheckedNumber, type ProvenanceReport } from "./lib/check.ts";
export { classifyShellCommand } from "./lib/shell.ts";
export type * from "./misbehaviour.ts";
