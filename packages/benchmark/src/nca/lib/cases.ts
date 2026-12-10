// Validation arm 1's case file (benchmarks/nca/cases.json): each case a
// public or simulated Dataset analysed with the nca Tool as another program
// analysed it, and that program's published per-subject results, with one
// relative tolerance and its reason.
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { missingColumns } from "./compare.ts";

const kebab = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use a kebab-case name.");

const ncaCase = z
  .object({
    id: kebab,
    description: z.string().min(1),
    /** The import-dataset input; the file is relative to the case file. */
    dataset: z
      .object({
        file: z.string().min(1),
        origin: z.enum(["public", "simulated"]),
        units: z.record(z.string(), z.string()),
        route: z.string().optional(),
      })
      .strict(),
    /** The nca input, as the Tool takes it; the Tool checks it. Single dose only: no reference has steady-state results. */
    nca: z.record(z.string(), z.unknown()).refine((input) => !Object.hasOwn(input, "tau"), {
      error: "No reference has steady-state results: leave out tau.",
    }),
    reference: z
      .object({
        /** A table with a Subject column, relative to the case file. */
        file: z.string().min(1),
        /** A key of `sources`. */
        source: z.string().min(1),
        /** The dose the reference computed CL and Vz for; null when it used each subject's own. */
        dose: z.number().positive().nullable(),
      })
      .strict(),
  })
  .strict();

const source = z.object({ citation: z.string().min(1), where: z.string().min(1) }).strict();

const caseFile = z
  .object({
    /** Bumped whenever a case, reference or the tolerance changes. */
    version: z.string().regex(/^\d+\.\d+\.\d+$/, "Use a version such as 1.0.0."),
    sources: z.record(z.string(), source),
    tolerance: z.object({ relative: z.number().positive(), reason: z.string().min(1) }).strict(),
    cases: z.array(ncaCase).min(1),
  })
  .strict();

/** One case, its Dataset and reference files absolute paths. */
export type NcaCase = z.output<typeof ncaCase>;

export interface NcaCases {
  readonly version: string;
  /** The case file it was read from. */
  readonly file: string;
  readonly sources: Readonly<Record<string, z.output<typeof source>>>;
  readonly tolerance: z.output<typeof caseFile>["tolerance"];
  readonly cases: readonly NcaCase[];
}

/** A case file that cannot be used, with every problem found. */
export class NcaCasesError extends Error {
  override readonly name = "NcaCasesError";
  readonly problems: readonly string[];

  constructor(file: string, problems: readonly string[]) {
    super(`${file} has problems:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    this.problems = problems;
  }
}

/** Reads and checks a case file. Fails with an `NcaCasesError` listing every problem. */
export async function loadNcaCases(file: string): Promise<NcaCases> {
  const path = resolve(file);
  let json: unknown;
  try {
    json = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new NcaCasesError(path, [`The file is not valid JSON: ${error.message}`]);
    }
    throw error;
  }
  const parsed = caseFile.safeParse(json);
  if (!parsed.success) {
    throw new NcaCasesError(
      path,
      parsed.error.issues.map((issue) => `${issue.path.join(".") || "(file)"}: ${issue.message}`),
    );
  }
  const folder = dirname(path);
  const cases = parsed.data.cases.map((c) => ({
    ...c,
    dataset: { ...c.dataset, file: resolve(folder, c.dataset.file) },
    reference: { ...c.reference, file: resolve(folder, c.reference.file) },
  }));

  const problems: string[] = [];
  const seen = new Set<string>();
  for (const c of cases) {
    if (seen.has(c.id)) problems.push(`The case "${c.id}" is listed twice.`);
    seen.add(c.id);
    if (!Object.hasOwn(parsed.data.sources, c.reference.source)) {
      problems.push(`${c.id}: unknown source "${c.reference.source}".`);
    }
    const header = await firstLine(c.reference.file);
    if (header === null) {
      problems.push(`${c.id}: the reference file ${c.reference.file} does not exist.`);
    } else {
      const missing = missingColumns(header.split(","));
      if (missing.length > 0) {
        problems.push(`${c.id}: the reference table has no column for ${missing.join(", ")}.`);
      }
    }
    if ((await firstLine(c.dataset.file)) === null) {
      problems.push(`${c.id}: the Dataset file ${c.dataset.file} does not exist.`);
    }
  }
  if (problems.length > 0) throw new NcaCasesError(path, problems);
  return {
    version: parsed.data.version,
    file: path,
    sources: parsed.data.sources,
    tolerance: parsed.data.tolerance,
    cases,
  };
}

/** A file's first line; null when it cannot be read. */
async function firstLine(file: string): Promise<string | null> {
  try {
    return (await readFile(file, "utf8")).split(/\r?\n/, 1)[0] ?? "";
  } catch {
    return null;
  }
}
