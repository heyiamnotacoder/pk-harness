// One JSON file per benchmark run, named by when it started and what it ran
// on, so runs never overwrite each other; read back against the benchmark's
// own schema, refusing files it does not understand.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { z } from "zod";

/**
 * Writes `value` into `folder` as `<startedAt>-<parts>.json` and returns the
 * file's path. Characters other than letters, digits, `.` and `-` in the
 * parts become `_`.
 */
export async function writeResultsFile(
  folder: string,
  startedAt: string,
  parts: readonly string[],
  value: unknown,
): Promise<string> {
  await mkdir(folder, { recursive: true });
  const started = startedAt.replace(/\.\d+Z$/, "Z").replaceAll(":", "-");
  const name = [started, ...parts].map((part) => part.replaceAll(/[^\w.-]+/g, "_")).join("-");
  const file = join(folder, `${name}.json`);
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
}

/**
 * Every `*.json` file in `folder`, oldest first, parsed with `schema`. Fails
 * naming the first file that is not valid JSON or not `what`.
 */
export async function readResultsFiles<T>(
  folder: string,
  schema: z.ZodType<T>,
  what: string,
): Promise<T[]> {
  const names = (await readdir(folder)).filter((name) => name.endsWith(".json")).sort();
  const files: T[] = [];
  for (const name of names) {
    const path = join(folder, name);
    let json: unknown;
    try {
      json = JSON.parse(await readFile(path, "utf8"));
    } catch (error) {
      throw new Error(`${path} is not valid JSON.`, { cause: error });
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new Error(
        `${path} is not ${what}: ${parsed.error.issues
          .slice(0, 3)
          .map((issue) => `${issue.path.join(".") || "(file)"}: ${issue.message}`)
          .join("; ")}`,
      );
    }
    files.push(parsed.data);
  }
  return files;
}
