// What a Playbook is, to the session and the system prompt.

/** What the system prompt lists of a Playbook, and what a transcript records of one read. */
export interface PlaybookEntry {
  /** The file name without `.md`: lowercase letters, digits and hyphens. */
  readonly name: string;
  /** One line saying which task it guides. */
  readonly description: string;
  /** major.minor.patch, bumped whenever its text changes. */
  readonly version: string;
}

/** A Playbook the Agent read, as the transcript records it (D33). */
export type PlaybookRead = Pick<PlaybookEntry, "name" | "version">;

export interface Playbook extends PlaybookEntry {
  /** The markdown after the front matter. */
  readonly text: string;
}

/** The Playbooks of a session, fixed when it opens so a version always names the text the Agent read. */
export interface Playbooks {
  /** Name, description and version of every Playbook, by name. */
  readonly catalogue: readonly PlaybookEntry[];
  /** A Playbook with its full text; `undefined` for an unknown name. */
  get(name: string): Playbook | undefined;
}
