// Running the cases through core's Tool runner, as `pkh import` and `pkh nca`
// would: each case gets a Project of its own, imports its Dataset and runs
// nca, and every reference subject is compared with the Tool's. A case whose
// import or NCA fails is recorded as failed, with the error, and the others
// still run.
import { mkdtemp, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  initProject,
  type NcaOutput,
  type REngineVersions,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";
import type { NcaCase, NcaCases } from "./cases.ts";
import { compareNca, dosesOf, parseTable } from "./compare.ts";
import type { NcaCaseResult } from "./results.ts";

export interface NcaOptions {
  readonly cases: NcaCases;
  /** Case ids to run; default every case. */
  readonly only?: readonly string[];
  /** File paths in results are written relative to this folder (the repository). */
  readonly root: string;
  /** Where the cases' Projects are created, one subfolder each. */
  readonly workspace: string;
  readonly runner: ToolRunner;
  /** Milliseconds from a fixed point; default `performance.now`. */
  readonly now?: () => number;
  /** Called after each case, for progress. */
  readonly onCase?: (result: NcaCaseResult) => void;
}

export interface NcaValidated {
  readonly results: NcaCaseResult[];
  /** R and package versions, from the last NCA. */
  readonly r: REngineVersions | null;
}

export async function runNcaValidation(options: NcaOptions): Promise<NcaValidated> {
  const now = options.now ?? (() => performance.now());
  const selected = options.cases.cases.filter((c) => options.only?.includes(c.id) ?? true);
  const results: NcaCaseResult[] = [];
  let r: REngineVersions | null = null;
  for (const c of selected) {
    const result = await runCase(c);
    results.push(result);
    options.onCase?.(result);
  }
  return { results, r };

  async function runCase(c: NcaCase): Promise<NcaCaseResult> {
    const base = {
      id: c.id,
      description: c.description,
      dataset: relative(options.root, c.dataset.file),
      reference: relative(options.root, c.reference.file),
      source: c.reference.source,
    };
    const failed = (error: string, seconds: number | null): NcaCaseResult => ({
      ...base,
      status: "failed",
      error,
      seconds,
      summary: null,
      comparisons: [],
    });
    const why = (run: RunRecord) => run.error?.message ?? run.summary;

    const project = await initProject(await mkdtemp(join(options.workspace, `${c.id}-`)));
    const imported = await options.runner.run(project, "import-dataset", { ...c.dataset });
    if (imported.status !== "succeeded") {
      return failed(`Importing the Dataset failed: ${why(imported)}`, null);
    }

    const started = now();
    const run = await options.runner.run(project, "nca", c.nca);
    const seconds = (now() - started) / 1000;
    if (run.status !== "succeeded") return failed(`The NCA failed: ${why(run)}`, seconds);
    r = run.versions.r;
    // The Runner checked the output against nca's output schema.
    const output = run.output as NcaOutput;
    if (output.regimen !== "single-dose") {
      // loadNcaCases refuses tau, so only a Dataset with several doses per subject gets here.
      return failed(
        "The NCA was at steady state, and no reference has steady-state results.",
        seconds,
      );
    }
    const reference = parseTable(await readFile(c.reference.file, "utf8"));
    const doses = dosesOf(parseTable(await readFile(c.dataset.file, "utf8")));
    return {
      ...base,
      status: "succeeded",
      error: null,
      seconds,
      summary: run.summary,
      comparisons: compareNca(
        output.subjects,
        reference,
        doses,
        c.reference.dose,
        options.cases.tolerance,
      ),
    };
  }
}
