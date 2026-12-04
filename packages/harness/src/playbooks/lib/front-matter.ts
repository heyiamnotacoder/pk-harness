// A Playbook file's front matter: a block between two `---` lines of
// `key: value` lines, giving exactly a name, a description and a version. Not
// YAML: one line per value, optionally quoted, so a malformed file can be
// reported by line in plain words.
import type { Playbook } from "./types.ts";

type Parsed =
  | { readonly ok: true; readonly playbook: Playbook }
  | { readonly ok: false; readonly problems: readonly string[] };

const KEYS = ["name", "description", "version"] as const;
type Key = (typeof KEYS)[number];

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const DELIMITER = "---";

/** Parse `content`, the text of the file `file` (its name in the folder). */
export function parsePlaybook(file: string, content: string): Parsed {
  const fileName = file.slice(0, -".md".length);
  if (!NAME.test(fileName)) {
    return failed(
      `${file}: a Playbook's file name is its name, which takes lowercase letters, digits and hyphens only, such as nca.md.`,
    );
  }

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (lines[0]?.trim() !== DELIMITER) {
    return failed(
      `${file}: a Playbook must start with front matter: a "---" line, then name, description and version, then another "---" line.`,
    );
  }
  const close = lines.findIndex((line, index) => index > 0 && line.trim() === DELIMITER);
  if (close === -1) {
    return failed(`${file}: the front matter opened on line 1 is never closed with a "---" line.`);
  }

  const problems: string[] = [];
  const values = new Map<Key, string>();
  for (let index = 1; index < close; index += 1) {
    const line = lines[index] ?? "";
    if (line.trim() === "") continue;
    const at = `${file}, line ${String(index + 1)}`;
    const colon = line.indexOf(":");
    if (colon === -1) {
      problems.push(`${at}: write each front matter entry as "key: value".`);
      continue;
    }
    const key = line.slice(0, colon).trim();
    const value = unquote(line.slice(colon + 1).trim());
    if (!isKey(key)) {
      problems.push(
        `${at}: unknown key "${key}"; a Playbook's front matter has ${KEYS.join(", ")}.`,
      );
    } else if (values.has(key)) {
      problems.push(`${at}: "${key}" is given twice.`);
    } else if (value === "") {
      problems.push(`${at}: "${key}" is empty.`);
      values.set(key, value);
    } else {
      const problem = checkValue(key, value, fileName);
      if (problem !== undefined) problems.push(`${at}: ${problem}`);
      values.set(key, value);
    }
  }
  for (const key of KEYS) {
    if (!values.has(key)) problems.push(`${file}: the front matter has no ${key}.`);
  }

  // Blank lines around the text go; indentation on its first line stays.
  const text = `${lines
    .slice(close + 1)
    .join("\n")
    .replace(/^(?:[ \t]*\n)+/, "")
    .trimEnd()}\n`;
  if (text.trim() === "")
    problems.push(`${file}: the Playbook has no text after its front matter.`);

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    playbook: {
      name: values.get("name") ?? "",
      description: values.get("description") ?? "",
      version: values.get("version") ?? "",
      text,
    },
  };
}

function checkValue(key: Key, value: string, fileName: string): string | undefined {
  switch (key) {
    case "name":
      return value === fileName
        ? undefined
        : `the name "${value}" differs from the file name; name the file ${value}.md or the Playbook ${fileName}.`;
    case "version":
      return VERSION.test(value)
        ? undefined
        : `the version "${value}" is not major.minor.patch, such as 1.0.0.`;
    case "description":
      return undefined;
  }
}

function isKey(key: string): key is Key {
  return (KEYS as readonly string[]).includes(key);
}

/** A value may be wrapped in matching single or double quotes, which are dropped. */
function unquote(value: string): string {
  const first = value[0];
  if (value.length >= 2 && (first === '"' || first === "'") && value.endsWith(first)) {
    return value.slice(1, -1).trim();
  }
  return value;
}

function failed(problem: string): Parsed {
  return { ok: false, problems: [problem] };
}
