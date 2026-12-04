// The playbooks module: reading Playbooks from a folder, their catalogue for
// the system prompt and their full text on demand (D24).
export { createPlaybooks, loadPlaybooks, PlaybookError } from "./lib/playbooks.ts";
export type { Playbook, PlaybookEntry, PlaybookRead, Playbooks } from "./lib/types.ts";
