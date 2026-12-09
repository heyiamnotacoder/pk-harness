// Running the cases through core's Tool runner, as `pkh dose` would: each
// case gets a Project of its own and runs individualize-dose with its input,
// and the output is judged against the case's checks on the drug's dose grid
// from the library. A case whose Run fails is recorded as failed, with the
// error, and the others still run.
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import {
  initProject,
  type IndividualizeDoseOutput,
  type Library,
  type REngineVersions,
  type ToolRunner,
} from "@pkh/core";
import type { DosingCase, DosingCases } from "./cases.ts";
import { judgeCase } from "./judge.ts";
import type { DosingCaseResult } from "./results.ts";

export interface DosingOptions {
  readonly cases: DosingCases;
  /** Case ids to run; default every case. */
  readonly only?: readonly string[];
  /** The library the runner reads, for each drug's dose grid. */
  readonly library: Library;
  /** Where the cases' Projects are created, one subfolder each. */
  readonly workspace: string;
  readonly runner: ToolRunner;
  /** Milliseconds from a fixed point; default `performance.now`. */
  readonly now?: () => number;
  /** Called after each case, for progress. */
  readonly onCase?: (result: DosingCaseResult) => void;
}

export interface DosingValidated {
  readonly results: DosingCaseResult[];
  /** R and package versions, from the last Run. */
  readonly r: REngineVersions | null;
}

export async function runDosingValidation(options: DosingOptions): Promise<DosingValidated> {
  const now = options.now ?? (() => performance.now());
  const selected = options.cases.cases.filter((c) => options.only?.includes(c.id) ?? true);
  const results: DosingCaseResult[] = [];
  let r: REngineVersions | null = null;
  for (const c of selected) {
    const result = await runCase(c);
    results.push(result);
    options.onCase?.(result);
  }
  return { results, r };

  async function runCase(c: DosingCase): Promise<DosingCaseResult> {
    const base = {
      id: c.id,
      description: c.description,
      drug: c.input.drug,
      model: c.input.models.join(", "),
    };
    const failed = (error: string, seconds: number | null): DosingCaseResult => ({
      ...base,
      status: "failed",
      error,
      seconds,
      patient: null,
      comparisons: [],
    });
    const drug = options.library.drug(c.input.drug);
    if (drug === undefined) return failed(`The library has no drug "${c.input.drug}".`, null);

    const project = await initProject(await mkdtemp(join(options.workspace, `${c.id}-`)));
    const started = now();
    let run;
    try {
      run = await options.runner.run(project, "individualize-dose", c.input);
    } catch (error) {
      // The runner refuses an input the Tool's schema rejects before any Run starts.
      return failed(error instanceof Error ? error.message : String(error), null);
    }
    const seconds = (now() - started) / 1000;
    if (run.status !== "succeeded")
      return failed(`individualize-dose failed: ${run.error?.message ?? run.summary}`, seconds);
    r = run.versions.r;
    // The Runner checked the output against individualize-dose's output schema.
    const output = run.output as IndividualizeDoseOutput;
    const [model] = output.models;
    if (model === undefined) return failed("individualize-dose returned no Model.", seconds);
    const { regimens } = drug;
    return {
      ...base,
      status: "succeeded",
      error: null,
      seconds,
      patient: {
        approach: model.approach,
        covariates: model.covariates.map(({ name, value, unit }) => ({ name, value, unit })),
        parameters: model.parameters.map(({ name, unit, typical }) => ({ name, unit, typical })),
        warnings: [...model.extrapolation, ...model.warnings],
      },
      comparisons: judgeCase(c, options.cases.tolerances, model, {
        minimum: regimens.minimumDose,
        maximum: regimens.maximumDose,
        step: regimens.doseStep,
      }),
    };
  }
}
