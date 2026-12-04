// A folder of Playbooks, read once: every `<name>.md` file but README.md, each
// with front matter giving its name, one-line description and version.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parsePlaybook } from "./front-matter.ts";
import type { Playbook, Playbooks } from "./types.ts";

/** One or more Playbooks could not be read; `problems` names the file and line of each. */
export class PlaybookError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(
      problems.length === 1
        ? `A Playbook is malformed: ${problems[0] ?? ""}`
        : `Playbooks are malformed:\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
    );
    this.name = "PlaybookError";
    this.problems = problems;
  }
}

/** The folder's README describes the Playbooks; it is not one. */
const NOT_A_PLAYBOOK = "readme.md";

/**
 * Read every Playbook in `folder`. Fails with a `PlaybookError` listing every
 * malformed file, so one run of `pkh` shows all that needs fixing.
 */
export async function loadPlaybooks(folder: string): Promise<Playbooks> {
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (error) {
    if (isMissing(error)) {
      throw new Error(`The Playbook folder ${folder} does not exist.`, { cause: error });
    }
    throw error;
  }
  const files = names
    .filter((name) => name.endsWith(".md") && name.toLowerCase() !== NOT_A_PLAYBOOK)
    .sort();

  const playbooks: Playbook[] = [];
  const problems: string[] = [];
  for (const file of files) {
    const parsed = parsePlaybook(file, await readFile(join(folder, file), "utf8"));
    if (parsed.ok) playbooks.push(parsed.playbook);
    else problems.push(...parsed.problems);
  }
  if (problems.length > 0) throw new PlaybookError(problems);
  return createPlaybooks(playbooks);
}

/** Playbooks held in memory, such as a folder's once read. Names must be unique. */
export function createPlaybooks(playbooks: readonly Playbook[]): Playbooks {
  const byName = new Map<string, Playbook>();
  for (const playbook of playbooks) {
    if (byName.has(playbook.name)) {
      throw new PlaybookError([`two Playbooks are named "${playbook.name}".`]);
    }
    byName.set(playbook.name, playbook);
  }
  const catalogue = [...byName.values()]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(({ name, description, version }) => ({ name, description, version }));
  return {
    catalogue,
    get: (name) => byName.get(name),
  };
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
