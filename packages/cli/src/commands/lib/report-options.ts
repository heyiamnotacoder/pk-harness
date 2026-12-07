import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { defined, UsageError } from "./usage.ts";

/**
 * Turn `pkh report <run>` or `pkh report --model <model> [--diagnosis <run>]
 * [--selection <run>]`, each with an optional `--narrative FILE.json`, into
 * the report Tool's input. The Tool validates it.
 */
export async function parseReportOptions(args: readonly string[], cwd: string): Promise<unknown> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      model: { type: "string" },
      diagnosis: { type: "string" },
      selection: { type: "string" },
      narrative: { type: "string" },
    },
  });
  const [run, ...extra] = positionals;
  if ((run === undefined && values.model === undefined) || extra.length > 0) {
    throw new UsageError(
      "pkh report takes the id of an nca or simulate-regimen Run, such as `pkh report 0002`, or a fitted Model with --model, such as `pkh report --model 0007 --diagnosis 0008`.",
    );
  }
  return defined({
    run,
    model: values.model,
    diagnosis: values.diagnosis,
    selection: values.selection,
    narrative:
      values.narrative === undefined ? undefined : await readNarrative(values.narrative, cwd),
  });
}

async function readNarrative(file: string, cwd: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(resolve(cwd, file), "utf8");
  } catch {
    throw new UsageError(
      `Cannot read ${file}: give a JSON file of narrative by section, such as {"summary": "..."}.`,
    );
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new UsageError(`${file} is not valid JSON.`);
  }
}
