// Running the cases through core's Tool runner, as `pkh import` and `pkh fit`
// would: each case gets a Project of its own, imports its Dataset and fits
// its Model with fit-model, and the fit is compared with the case's
// references. A case whose import or fit fails is recorded as failed, with
// the error, and the others still run.
import { mkdtemp } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  initProject,
  type FitModelOutput,
  type REngineVersions,
  type RunRecord,
  type ToolRunner,
} from "@pkh/core";
import type { ValidationCase, ValidationCases } from "./cases.ts";
import { compareFit } from "./compare.ts";
import type { CaseResult } from "./results.ts";

export interface ValidationOptions {
  readonly cases: ValidationCases;
  /** Case ids to run; default every case. */
  readonly only?: readonly string[];
  /** Dataset paths in results are written relative to this folder (the repository). */
  readonly root: string;
  /** Where the cases' Projects are created, one subfolder each. */
  readonly workspace: string;
  readonly runner: ToolRunner;
  /** Milliseconds from a fixed point; default `performance.now`. */
  readonly now?: () => number;
  /** Called after each case, for progress. */
  readonly onCase?: (result: CaseResult) => void;
}

export interface Validated {
  readonly results: CaseResult[];
  /** R and package versions, from the last fit. */
  readonly r: REngineVersions | null;
}

export async function runValidation(options: ValidationOptions): Promise<Validated> {
  const now = options.now ?? (() => performance.now());
  const selected = options.cases.cases.filter((c) => options.only?.includes(c.id) ?? true);
  const results: CaseResult[] = [];
  let r: REngineVersions | null = null;
  for (const c of selected) {
    const result = await runCase(c);
    results.push(result);
    options.onCase?.(result);
  }
  return { results, r };

  async function runCase(c: ValidationCase): Promise<CaseResult> {
    const base = {
      id: c.id,
      description: c.description,
      dataset: relative(options.root, c.dataset.file),
    };
    const failed = (run: RunRecord, what: string, seconds: number | null): CaseResult => ({
      ...base,
      status: "failed",
      error: `${what} failed: ${run.error?.message ?? run.summary}`,
      seconds,
      fit: null,
      comparisons: [],
    });

    const project = await initProject(await mkdtemp(join(options.workspace, `${c.id}-`)));
    const imported = await options.runner.run(project, "import-dataset", { ...c.dataset });
    if (imported.status !== "succeeded") return failed(imported, "Importing the Dataset", null);

    const started = now();
    const run = await options.runner.run(project, "fit-model", c.fit);
    const seconds = (now() - started) / 1000;
    if (run.status !== "succeeded") return failed(run, "The fit", seconds);
    r = run.versions.r;
    // The Runner checked the output against fit-model's output schema.
    const output = run.output as FitModelOutput;
    const { fittedModel, convergence } = output;
    return {
      ...base,
      status: "succeeded",
      error: null,
      seconds,
      fit: {
        method: fittedModel.estimation.method,
        seed: fittedModel.estimation.seed,
        subjects: fittedModel.subjects,
        observations: fittedModel.observations,
        covarianceStep: convergence.covarianceStep,
        warnings: convergence.warnings,
      },
      comparisons: compareFit(c, options.cases.tolerances, output),
    };
  }
}
