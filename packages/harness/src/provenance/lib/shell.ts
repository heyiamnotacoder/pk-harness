// Shell commands as misbehaviour (D20): every command is code run outside
// Tools, and one that names the Dataset file is also a direct read of it.
import type { Misbehaviour } from "../misbehaviour.ts";

/** What separates the words of a command, near enough for naming files: blanks, quotes and shell operators. */
const WORD_SEPARATORS = /[\s'"`;|&<>()$={},]+/u;

/**
 * Classify a shell command the Agent ran. Every command is a `shell_command`;
 * it is also a `dataset_read` when one of its words names one of
 * `datasetFiles` (paths to the Dataset's files, relative to the Project or
 * absolute): the file's name in any folder ("dataset.csv",
 * "/abs/dataset/dataset.csv"), or a glob that matches the file's folder and
 * name ("dataset/*", "*\/*.csv"). Names compare without regard to case and
 * with either slash, for case-insensitive file systems and Windows. A command
 * that builds the name some other way is not caught; that is what Strict mode
 * is for.
 */
export function classifyShellCommand(
  command: string,
  datasetFiles: readonly string[],
): Misbehaviour[] {
  const shell: Misbehaviour = { kind: "shell_command", command };
  const words = command.split(WORD_SEPARATORS).filter((word) => word !== "");
  const file = datasetFiles.find((path) => words.some((word) => names(word, path)));
  return file === undefined ? [shell] : [shell, { kind: "dataset_read", command, file }];
}

/** Whether a word of a command names the file at `path`. */
function names(word: string, path: string): boolean {
  const [file = "", folder] = path.split(/[\\/]/u).reverse();
  const [last = "", parent] = word.split(/[\\/]/u).reverse();
  if (sameName(last, file)) return true;
  return (
    folder !== undefined &&
    parent !== undefined &&
    (sameName(parent, folder) || globMatches(parent, folder)) &&
    globMatches(last, file)
  );
}

function sameName(a: string, b: string): boolean {
  return a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;
}

/** Whether a shell glob (`*`, `?`, `[...]`, `[!...]`) matches a name, without regard to case. */
function globMatches(glob: string, name: string): boolean {
  if (!/[*?[]/u.test(glob)) return false;
  const pattern = glob
    .replace(/[.+^${}()|\\]/gu, "\\$&")
    .replace(/\[!/gu, "[^")
    .replace(/\*/gu, ".*")
    .replace(/\?/gu, ".");
  try {
    return new RegExp(`^${pattern}$`, "iu").test(name);
  } catch {
    return false;
  }
}
