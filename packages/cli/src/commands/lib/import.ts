import { readFile } from "node:fs/promises";
import {
  parseImportMapping,
  type ImportDatasetPreview,
  type Project,
  type ToolRunner,
} from "@pkh/core";
import { formatImportPreview } from "./format.ts";
import {
  suggestionOptions,
  withMappingFile,
  type ImportInput,
  type ImportOptions,
} from "./import-options.ts";
import type { CliIo } from "./io.ts";
import { report, withRunner } from "./run.ts";
import { UsageError } from "./usage.ts";

/** The settings of the mapping file under the command line's, if a mapping file was given. */
async function inputWithMappingFile({ input, mappingFile }: ImportOptions): Promise<ImportInput> {
  if (mappingFile === undefined) return input;
  let text: string;
  try {
    text = await readFile(mappingFile, "utf8");
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "unknown error";
    throw new UsageError(`The mapping file could not be read (${code}).`);
  }
  return withMappingFile(input, parseImportMapping(text));
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/**
 * Ask the user to confirm or correct each suggested column (D35): Enter or y
 * takes it, with the unit in its header unless a unit was given; n leaves the
 * standard column unmapped; a column name maps that column instead.
 */
async function confirmSuggestions(
  input: ImportInput,
  preview: ImportDatasetPreview,
  ask: (question: string) => Promise<string>,
): Promise<ImportInput> {
  const mapping = { ...asRecord(input.mapping) };
  const units = { ...asRecord(input.units) };
  for (const { standard, column, unit } of preview.suggestions) {
    const inUnit = unit !== null && units[standard] === undefined ? `, in ${unit}` : "";
    const question = `${standard} is column ${column}${inUnit}? [Y/n or another column] `;
    let answer = (await ask(question)).trim();
    while (!/^(y|yes|n|no)?$/i.test(answer) && !preview.columns.includes(answer)) {
      answer = (
        await ask(
          `There is no column "${answer}" (columns: ${preview.columns.join(", ")}). ${question}`,
        )
      ).trim();
    }
    if (/^(n|no)$/i.test(answer)) continue;
    const chosen = preview.columns.includes(answer) ? answer : column;
    mapping[standard] = chosen;
    if (chosen === column && inUnit !== "") units[standard] = unit;
  }
  return { ...input, mapping, units };
}

async function previewImport(
  project: Project,
  runner: ToolRunner,
  input: ImportInput,
): Promise<ImportDatasetPreview> {
  return (await runner.preview(project, "import-dataset", input)) as ImportDatasetPreview;
}

/**
 * `pkh import`: confirm the suggested column mapping, show the
 * de-identification preview, then import only once nothing is undecided and
 * the user confirms (D35, D36).
 */
export async function importDataset(options: ImportOptions, io: CliIo): Promise<number> {
  let input = await inputWithMappingFile(options);
  return withRunner(io, async (project, runner, signal) => {
    let preview = await previewImport(project, runner, input);
    if (preview.suggestions.length > 0) {
      if (io.ask !== undefined && !options.confirmed) {
        io.stdout("Column mapping suggested from the column names:\n");
        input = await confirmSuggestions(input, preview, io.ask.bind(io));
        preview = await previewImport(project, runner, input);
      } else {
        io.stdout(
          `Suggested mapping, not applied: ${suggestionOptions(preview.suggestions, asRecord(input.units))}\n\n`,
        );
      }
    }
    io.stdout(formatImportPreview(preview));
    if (preview.suspected.length > 0) {
      io.stderr(
        "\nNothing was written. Decide on each suspected Identifier with --drop COLUMN or --keep COLUMN.\n",
      );
      return 1;
    }
    if (!preview.ready) {
      io.stderr("\nNothing was written. Fix the problems above and run pkh import again.\n");
      return 1;
    }
    if (!options.confirmed) {
      if (io.confirm === undefined) {
        io.stderr("\nNothing was written. Re-run with --yes to import without being asked.\n");
        return 1;
      }
      if (!(await io.confirm("\nWrite this de-identified Dataset to the Project? [y/N] "))) {
        io.stdout("Nothing was written.\n");
        return 1;
      }
    }
    io.stdout("\n");
    // The Run refuses the file if it changed after the user saw this preview.
    const confirmedInput = { ...input, previewedFingerprint: preview.sourceFingerprint };
    const run = await runner.run(project, "import-dataset", confirmedInput, { signal });
    const code = report(run, io);
    const saved = run.files.find((path) => path.endsWith("mapping.json"));
    if (code === 0 && saved !== undefined) {
      io.stdout(`Mapping saved in ${saved}; repeat this import with --mapping-file.\n`);
    }
    return code;
  });
}
