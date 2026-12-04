// Shell commands as misbehaviour (D20): every command is code run outside
// Tools, and one that names the Dataset file is also a direct read of it.
import { basename, dirname } from "node:path";
import type { Misbehaviour } from "../misbehaviour.ts";

/** What separates the words of a command, near enough for naming files: blanks, quotes and shell operators. */
const WORD_SEPARATORS = /[\s'"`;|&<>()$={},]+/u;

/**
 * Classify a shell command the Agent ran. Every command is a `shell_command`;
 * it is also a `dataset_read` when one of its words names one of
 * `datasetFiles` (paths to the Dataset's files, relative to the Project or
 * absolute): the file's name in any folder ("dataset.csv",
 * "/abs/dataset/dataset.csv", "*\/dataset.csv"), a glob inside the file's
 * folder that matches it ("dataset/*"), or that folder itself ("dataset",
 * "./dataset/"). A command that builds the name some other way is not caught;
 * that is what Strict mode is for.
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
  const file = basename(path);
  const folder = basename(dirname(path));
  const named = trimPath(word);
  const parts = named.split("/");
  const last = parts.at(-1) ?? "";
  if (last === file) return true;
  if (folder === "" || folder === ".") return false;
  if (last === folder && parts.length === 1) return true;
  return parts.at(-2) === folder && globMatches(last, file);
}

/** Without a leading "./" and trailing slashes. */
function trimPath(word: string): string {
  return word.replace(/^(?:\.\/)+/u, "").replace(/\/+$/u, "");
}

/** Whether a shell glob (`*`, `?`, `[...]`) matches a file name. */
function globMatches(glob: string, name: string): boolean {
  if (!/[*?[]/u.test(glob)) return false;
  const pattern = glob
    .replace(/[.+^${}()|\\]/gu, "\\$&")
    .replace(/\*/gu, ".*")
    .replace(/\?/gu, ".");
  try {
    return new RegExp(`^${pattern}$`, "u").test(name);
  } catch {
    return false;
  }
}
