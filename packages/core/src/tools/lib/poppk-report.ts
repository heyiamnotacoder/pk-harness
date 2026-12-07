/**
 * The Population PK report (M3-6, D21, D38): a fitted Model in words, its
 * Specification's structure or its Custom Model text (flagged), estimates,
 * variability, covariate effects and residual error, the Diagnostic Summary
 * and plots of a diagnosis of it, the Model History path to it and the
 * selection that chose it, with the Agent's narrative. Every number is a
 * reference into the record of the Run it came from; the plots are the
 * diagnosis Run's own files, so nothing is computed or drawn here.
 */
import { z } from "zod";
import {
  findFittedModel,
  formatModelReference,
  modelSelection,
  parseModelReference,
  type ModelHistoryNode,
  type ModelReference,
} from "../../model/index.ts";
import { PROJECT_LAYOUT, type ProjectReader, type RunRecord } from "../../project/index.ts";
import type { ToolContext } from "../../tool/index.ts";
import {
  line,
  ref,
  type Inline,
  type PathStep,
  type ReportTemplate,
  type TemplateBlock,
} from "../../report/index.ts";
import { diagnoseModelOutput, type DiagnoseModelOutput } from "./diagnose-model.ts";
import { fitCustomModelOutput, type FitCustomModelOutput } from "./fit-custom-model.ts";
import { fitOutput, type FitOutput } from "./fit-result.ts";
import { DIAGNOSIS_TOOL, modelHistoryOf, SELECTION_TOOL } from "./models.ts";
import { article, joined, narrativeSlot, software, type ReportBuild } from "./report-parts.ts";

/** What a Population PK report is asked for: the Model, and optionally its diagnosis and selection. */
export interface PopulationReportRequest {
  readonly model: string;
  readonly diagnosis?: string | undefined;
  readonly selection?: string | undefined;
}

/** A Model's output, by the Run record and path it is read from. */
type ModelOutput =
  | { readonly custom: false; readonly output: FitOutput }
  | { readonly custom: true; readonly output: FitCustomModelOutput };

/** A fitted Model in its Run's record: where its output is, for references. */
interface Located {
  readonly record: RunRecord;
  readonly reference: ModelReference;
  /** Path to the Model's output in the record: ["output"], or a Candidate Model's. */
  readonly at: readonly PathStep[];
}

interface Diagnosis {
  readonly record: RunRecord;
  readonly output: DiagnoseModelOutput;
  /** Project-relative paths of its plots' SVG files, in the order of its output's plots. */
  readonly plots: readonly string[];
}

/** Everything the template shows, read and checked. */
export interface PopulationReportData {
  readonly model: Located & ModelOutput;
  readonly diagnosis: Diagnosis | null;
  readonly selection: RunRecord | null;
  /** The Model History path to the Model, its first Model first and the Model last. */
  readonly path: readonly (Located & { readonly node: ModelHistoryNode })[];
  /** Every Run the report refers to, oldest first. */
  readonly runs: readonly RunRecord[];
}

/** Where a fitted Model's output is in its Run's record. */
function locate(record: RunRecord, reference: ModelReference): Located {
  if (reference.candidate === null) return { record, reference, at: ["output"] };
  const names = z
    .object({ candidates: z.array(z.object({ name: z.string() })) })
    .parse(record.output)
    .candidates.map((candidate) => candidate.name);
  return { record, reference, at: ["output", "candidates", names.indexOf(reference.candidate)] };
}

/** The value at a path in a Run record. */
function valueAt(record: RunRecord, path: readonly PathStep[]): unknown {
  return path.reduce<unknown>(
    (value, step) => (value as Record<PathStep, unknown> | undefined)?.[step],
    record,
  );
}

/** A Run the report reads beside the Model's, checked to be the Tool's and succeeded. */
async function runOf(project: ProjectReader, id: string, tool: string): Promise<RunRecord> {
  const record = await project.readRun(id);
  if (record.tool.name !== tool) {
    throw new Error(
      `Run ${record.id} is ${article(record.tool.name)} ${record.tool.name} Run, not ${article(tool)} ${tool} Run.`,
    );
  }
  if (record.status !== "succeeded") {
    throw new Error(`Run ${record.id} failed, so the report cannot use it.`);
  }
  return record;
}

/** Read and check everything a Population PK report of `request.model` shows. */
async function readReportData(
  project: ProjectReader,
  request: PopulationReportRequest,
): Promise<PopulationReportData> {
  const parsed = parseModelReference(request.model);
  const found = findFittedModel(await project.readRun(parsed.run), parsed);
  const reference = formatModelReference(found.reference);
  const runs = await project.listRuns();
  const recordOf = (id: string) => {
    const record = runs.find((run) => run.id === id);
    if (record === undefined) throw new Error(`The Project has no Run ${id}.`);
    return record;
  };
  const located = locate(recordOf(found.reference.run), found.reference);
  const raw = valueAt(located.record, located.at);
  const output = found.fittedModel.custom
    ? fitCustomModelOutput.safeParse(raw)
    : fitOutput.safeParse(raw);
  if (!output.success) {
    const { name, version } = located.record.tool;
    throw new Error(
      `Model ${reference} was fitted by ${name} ${version}, whose results this version of pk-harness cannot read; fit it again and report the new Model.`,
    );
  }
  const model = {
    ...located,
    ...(found.fittedModel.custom
      ? { custom: true as const, output: output.data as FitCustomModelOutput }
      : { custom: false as const, output: output.data as FitOutput }),
  };

  let diagnosis: Diagnosis | null = null;
  if (request.diagnosis !== undefined) {
    const record = await runOf(project, request.diagnosis, DIAGNOSIS_TOOL);
    const diagnosed = diagnoseModelOutput.safeParse(record.output);
    if (!diagnosed.success) {
      throw new Error(
        `Run ${record.id} was made by ${DIAGNOSIS_TOOL} ${record.tool.version}, whose results this version of pk-harness cannot read; diagnose the Model again.`,
      );
    }
    if (diagnosed.data.model !== reference) {
      throw new Error(
        `Run ${record.id} diagnosed Model ${diagnosed.data.model}, not Model ${reference}.`,
      );
    }
    diagnosis = {
      record,
      output: diagnosed.data,
      plots: diagnosed.data.plots.map((plot) => `${PROJECT_LAYOUT.runs}/${record.id}/${plot.svg}`),
    };
  }

  let selection: RunRecord | null = null;
  if (request.selection !== undefined) {
    selection = await runOf(project, request.selection, SELECTION_TOOL);
    const chosen = modelSelection.parse(selection.output).model;
    if (chosen !== reference) {
      throw new Error(`Run ${selection.id} chose Model ${chosen}, not Model ${reference}.`);
    }
  }

  // The path from the Model's first ancestor to it. Each parent is an earlier
  // Run's fitted Model, so later Runs never change it.
  const history = modelHistoryOf(runs);
  const parents = new Map(history.lines.map((entry) => [entry.node.reference, entry]));
  const path: PopulationReportData["path"][number][] = [];
  for (let at = parents.get(reference); at !== undefined;) {
    const node = at.node;
    const nodeReference = parseModelReference(node.reference);
    path.unshift({ ...locate(recordOf(node.run), nodeReference), node });
    at = at.parent === null ? undefined : parents.get(at.parent);
  }
  const used = new Map<string, RunRecord>();
  for (const record of [...path.map((step) => step.record), model.record]) {
    used.set(record.id, record);
  }
  if (diagnosis !== null) used.set(diagnosis.record.id, diagnosis.record);
  if (selection !== null) used.set(selection.id, selection);
  const referred = [...used.values()].sort((a, b) => Number(a.id) - Number(b.id));
  return { model, diagnosis, selection, path, runs: referred };
}

/**
 * What the Population PK report of a fitted Model is built from: the Model's
 * Run, the Runs of the Models on its Model History path, and the diagnosis
 * and selection Runs named, each checked to be of that Model.
 */
export async function populationReport(
  request: PopulationReportRequest,
  { project }: Pick<ToolContext, "project">,
): Promise<ReportBuild> {
  const data = await readReportData(project, request);
  const reference = formatModelReference(data.model.reference);
  const { diagnosis } = data;
  return {
    source: data.model.record,
    template: populationReportTemplate(data),
    runs: data.runs,
    base: `${PROJECT_LAYOUT.reports}/poppk-${reference.replace("/", "-")}`,
    name: `Population PK report of Model ${reference}`,
    datasetFingerprint: data.model.output.fittedModel.datasetFingerprint,
    async figures() {
      const svg = new Map<string, string>();
      for (const path of diagnosis?.plots ?? []) {
        if (!diagnosis?.record.runFiles.includes(path)) {
          throw new Error(`The diagnosis Run did not keep its plot ${path}.`);
        }
        svg.set(path, await project.readText(path));
      }
      return { svg, files: [] };
    },
  };
}

/** The Population PK report's template. Every number is a reference into a Run record. */
export function populationReportTemplate(data: PopulationReportData): ReportTemplate {
  const { model } = data;
  const run = model.record;
  const of = (...path: PathStep[]) => ref(run.id, ...model.at, ...path);
  const fitted = model.output.fittedModel;
  const time = of("units", "time");

  /** A Model's reference as people write it: 0007, or 0012/two-cmt. */
  const referenceOf = (located: Located): Inline[] =>
    located.reference.candidate === null
      ? [ref(located.record.id, "id")]
      : line`${ref(located.record.id, "id")}/${ref(located.record.id, ...located.at, "name")}`;

  const source: Inline[] =
    model.reference.candidate === null
      ? line`Model ${ref(run.id, "id")}`
      : line`Candidate Model ${ref(run.id, ...model.at, "name")} of Run ${ref(run.id, "id")}`;

  const title: Inline[] = [
    model.custom ? "Population PK report of a Custom Model" : "Population PK report",
    ...(fitted.label === null ? [] : line`: ${of("fittedModel", "label")}`),
  ];

  const blocks: TemplateBlock[] = [
    {
      kind: "paragraph",
      content: line`${source}, fitted by ${ref(run.id, "tool", "name")} version ${ref(run.id, "tool", "version")}, finished at ${ref(run.id, "finishedAt")}. Dataset fingerprint: ${of("fittedModel", "datasetFingerprint")}.`,
    },
    narrativeSlot("summary"),
    ...(model.custom ? customModelBlocks(model.output, of) : []),
    { kind: "heading", content: ["The Model"] },
    { kind: "paragraph", content: [of("fittedModel", "description")] },
    {
      kind: "list",
      items: [
        ...(model.custom ? customStructure(model.output, of) : structure(model.output, of)),
        line`Units: time in ${time}, concentrations in ${of("units", "concentration")}, amounts in ${of("units", "amount")}`,
      ],
    },
    { kind: "heading", content: ["Estimation"] },
    { kind: "list", items: estimation(model.output, of) },
    ...(model.custom ? customEstimates(model.output, of) : estimates(model.output, of)),
    { kind: "heading", content: ["Diagnostics"] },
    ...(data.diagnosis === null
      ? [
          {
            kind: "paragraph" as const,
            content: [
              model.custom
                ? "pk-harness cannot diagnose Custom Models yet, so this report holds no diagnostics."
                : "This report includes no diagnosis of the Model: diagnose it with diagnose-model and build the report again with that Run.",
            ],
          },
        ]
      : diagnostics(data.diagnosis)),
    narrativeSlot("diagnostics"),
    { kind: "heading", content: ["Model History"] },
    {
      kind: "paragraph",
      content: [
        "The path through the Model History to this Model, each Model under the one it was derived from; OFV is the objective function (minus twice the log-likelihood).",
      ],
    },
    {
      kind: "list",
      items: data.path.map((step, index) => {
        const at = (...path: PathStep[]) => ref(step.record.id, ...step.at, "fittedModel", ...path);
        const name = step.node.fittedModel?.label === null ? at("description") : at("label");
        const parent = data.path[index - 1];
        const basis =
          parent !== undefined
            ? line`, derived from ${referenceOf(parent)}`
            : step.node.basedOn === null
              ? []
              : line`, recorded as derived from ${at("basedOn")}, which is not a fitted Model of this Project`;
        return line`${referenceOf(step)}: ${name}, OFV ${at("objectiveFunction")}, AIC ${at("aic")}${basis}`;
      }),
    },
    ...(data.selection === null ? [] : selectionBlocks(data.selection)),
    narrativeSlot("modelBuilding"),
    narrativeSlot("discussion"),
    { kind: "heading", content: ["Software"] },
    { kind: "list", items: software(run) },
    ...(data.diagnosis === null ||
    JSON.stringify(data.diagnosis.record.versions) === JSON.stringify(run.versions)
      ? []
      : [
          {
            kind: "paragraph" as const,
            content: ["The diagnosis ran with other software versions:"],
          },
          { kind: "list" as const, items: software(data.diagnosis.record) },
        ]),
    {
      kind: "paragraph",
      content: line`Every number in this report is filled in from the records of Runs ${joined(
        data.runs.map((record) => [ref(record.id, "id")]),
        ", ",
      )}, not typed by hand.`,
    },
  ];
  return { title, blocks };
}

type Of = (...path: PathStep[]) => Inline;

/** RSE and CI cells of an estimate, or "fixed" for one that was not estimated. */
const uncertainty = (fixed: boolean, at: Of): Inline[][] =>
  fixed ? [["fixed"], ["–"], ["–"]] : [[at("rse")], [at("ciLower")], [at("ciUpper")]];

/** A Model Specification's structure, as fitted. */
function structure(output: FitOutput, of: Of): Inline[][] {
  const spec = output.specification;
  const variability = output.parameters.flatMap((p, index) =>
    p.variability === null ? [] : [[of("parameters", index, "name")]],
  );
  return [
    line`Compartments: ${of("specification", "structure", "compartments")}`,
    spec.structure.absorption === undefined
      ? ["Absorption: none (intravenous doses)"]
      : line`Absorption: ${of("specification", "structure", "absorption")}${spec.structure.lag === true ? ", with a lag time" : ""}`,
    line`Elimination: ${of("specification", "structure", "elimination")}`,
    variability.length === 0
      ? ["Between-subject variability: none"]
      : line`Between-subject variability (exponential) on ${joined(variability, ", ")}`,
    line`Residual error: ${of("specification", "residualError", "type")}`,
  ];
}

/** What a Custom Model's fit reports of its structure. */
function customStructure(output: FitCustomModelOutput, of: Of): Inline[][] {
  return [
    output.doseCompartment === null
      ? ["Doses: the model defines no compartment of its own (it uses linCmt())"]
      : line`Doses enter the compartment ${of("doseCompartment")}`,
  ];
}

/** A Custom Model is flagged at the top, with its text as given. */
function customModelBlocks(output: FitCustomModelOutput, of: Of): TemplateBlock[] {
  return [
    { kind: "heading", content: ["Custom Model"] },
    {
      kind: "paragraph",
      content: [
        "This Model is a Custom Model, written in the fitting engine's own model language rather than as a Model Specification. pk-harness checked its text against an allow-list and never ran it as R code, but did not build it: the text below is what was fitted, and reading it is the only way to know what the Model assumes.",
      ],
    },
    ...(output.fittedModel.code === undefined
      ? []
      : [{ kind: "code" as const, content: [of("fittedModel", "code")] }]),
  ];
}

/** How the Model was fitted and how the fit went. */
function estimation(output: FitOutput | FitCustomModelOutput, of: Of): Inline[][] {
  const fitted = output.fittedModel;
  const warnings = output.convergence.warnings;
  return [
    fitted.estimation.method === "saem"
      ? line`Estimation: ${of("fittedModel", "estimation", "method")}, seed ${of("fittedModel", "estimation", "seed")}`
      : line`Estimation: ${of("fittedModel", "estimation", "method")}`,
    fitted.blq === null
      ? ["BLQ records: none in the Dataset"]
      : line`BLQ records: ${of("fittedModel", "blq")}, ${of("counts", "censored")} censored and ${of("counts", "dropped")} dropped`,
    line`Subjects: ${of("fittedModel", "subjects")}; observations: ${of("fittedModel", "observations")}`,
    line`OFV: ${of("fittedModel", "objectiveFunction")}; AIC: ${of("fittedModel", "aic")}; BIC: ${of("fittedModel", "bic")}; estimated parameters: ${of("fittedModel", "estimatedParameters")}`,
    line`Covariance step: ${of("convergence", "covarianceStep")}; condition number: ${of("convergence", "conditionNumber")}`,
    warnings.length === 0
      ? ["Warnings: none"]
      : line`Warnings: ${joined(
          warnings.map((_, index) => [of("convergence", "warnings", index)]),
          "; ",
        )}`,
  ];
}

const CI_NOTE =
  "Typical values back-transformed, with their relative standard error and confidence interval (ninety-five percent) as the fitting engine reports them. NC means not calculated.";

/** A Model Specification's estimates, variability, covariate effects and residual error. */
function estimates(output: FitOutput, of: Of): TemplateBlock[] {
  const withVariability = output.parameters.flatMap((p, index) =>
    p.variability === null ? [] : [index],
  );
  const blocks: TemplateBlock[] = [
    { kind: "heading", content: ["Initial values"] },
    {
      kind: "paragraph",
      content: [
        "What the fit started from, in the Model's units: given in the Specification, or derived from the Dataset in R as stated.",
      ],
    },
    {
      kind: "table",
      header: [["Parameter"], ["Initial value"], ["Unit"], ["Derived by"]],
      rows: output.initialValues.parameters.map((p, index) => {
        const at = (...path: PathStep[]) => of("initialValues", "parameters", index, ...path);
        return [
          [at("name")],
          [at("value")],
          [at("unit")],
          p.derivedBy === null ? ["given"] : [at("derivedBy")],
        ];
      }),
    },
    { kind: "heading", content: ["Parameter estimates"] },
    { kind: "paragraph", content: [CI_NOTE] },
    {
      kind: "table",
      header: [["Parameter"], ["Estimate"], ["Unit"], ["RSE (%)"], ["CI lower"], ["CI upper"]],
      rows: output.parameters.map((p, index) => {
        const at = (...path: PathStep[]) => of("parameters", index, ...path);
        return [[at("name")], [at("estimate")], [at("unit")], ...uncertainty(p.fixed, at)];
      }),
    },
    { kind: "heading", content: ["Between-subject variability"] },
    withVariability.length === 0
      ? { kind: "paragraph", content: ["No parameter varies between subjects."] }
      : {
          kind: "table",
          header: [["Parameter"], ["CV (%)"], ["Shrinkage (%)"]],
          rows: withVariability.map((index) => {
            const at = (...path: PathStep[]) => of("parameters", index, ...path);
            return [[at("name")], [at("variability", "cv")], [at("variability", "shrinkage")]];
          }),
        },
    ...correlations(
      output.correlations.map((_, index) => {
        const at = (...path: PathStep[]) => of("correlations", index, ...path);
        return line`${at("parameters", 0)} and ${at("parameters", 1)}: ${at("correlation")}`;
      }),
    ),
  ];
  if (output.covariateEffects.length > 0) {
    blocks.push(
      { kind: "heading", content: ["Covariate effects"] },
      {
        kind: "table",
        header: [
          ["Parameter"],
          ["Covariate"],
          ["Form"],
          ["Reference"],
          ["Category"],
          ["Estimate"],
          ["RSE (%)"],
          ["CI lower"],
          ["CI upper"],
        ],
        rows: output.covariateEffects.map((effect, index) => {
          const at = (...path: PathStep[]) => of("covariateEffects", index, ...path);
          return [
            [at("parameter")],
            [at("column")],
            [at("form")],
            [at("reference")],
            effect.level === null ? ["–"] : [at("level")],
            [at("estimate")],
            ...uncertainty(effect.fixed, at),
          ];
        }),
      },
    );
  }
  const { additive, proportional } = output.residualError;
  blocks.push(
    { kind: "heading", content: ["Residual error"] },
    {
      kind: "list",
      items: [
        ...(additive === undefined
          ? []
          : [
              line`Additive: ${of("residualError", "additive", "estimate")} ${of("residualError", "additive", "unit")} (SD; RSE ${of("residualError", "additive", "rse")}%)`,
            ]),
        ...(proportional === undefined
          ? []
          : [
              line`Proportional: ${of("residualError", "proportional", "estimate")} (SD as a fraction; RSE ${of("residualError", "proportional", "rse")}%)`,
            ]),
      ],
    },
  );
  return blocks;
}

/** A Custom Model's θ, random effects and their correlations. */
function customEstimates(output: FitCustomModelOutput, of: Of): TemplateBlock[] {
  return [
    { kind: "heading", content: ["Parameter estimates"] },
    {
      kind: "paragraph",
      content: [
        "Each θ by its name in the model's text, on the scale it is estimated on, and back-transformed as the fitting engine reports it (exponentiated for a θ in exp(θ + η)), with its relative standard error and confidence interval (ninety-five percent). NC means not calculated.",
      ],
    },
    {
      kind: "table",
      header: [
        ["Parameter"],
        ["Label"],
        ["Estimate"],
        ["Back-transformed"],
        ["RSE (%)"],
        ["CI lower"],
        ["CI upper"],
      ],
      rows: output.parameters.map((p, index) => {
        const at = (...path: PathStep[]) => of("parameters", index, ...path);
        return [
          [at("name")],
          p.label === null ? ["–"] : [at("label")],
          [at("estimate")],
          [at("backTransformed")],
          ...uncertainty(p.fixed, at),
        ];
      }),
    },
    { kind: "heading", content: ["Between-subject variability"] },
    output.randomEffects.length === 0
      ? { kind: "paragraph", content: ["The model has no random effects."] }
      : {
          kind: "table",
          header: [["Random effect"], ["Variance (ω²)"], ["Shrinkage (%)"]],
          rows: output.randomEffects.map((effect, index) => {
            const at = (...path: PathStep[]) => of("randomEffects", index, ...path);
            return [
              [at("name")],
              effect.fixed ? line`${at("variance")} (fixed)` : [at("variance")],
              [at("shrinkage")],
            ];
          }),
        },
    ...correlations(
      output.correlations.map((_, index) => {
        const at = (...path: PathStep[]) => of("correlations", index, ...path);
        return line`${at("randomEffects", 0)} and ${at("randomEffects", 1)}: ${at("correlation")}`;
      }),
    ),
  ];
}

function correlations(items: Inline[][]): TemplateBlock[] {
  return items.length === 0
    ? []
    : [
        { kind: "paragraph", content: ["Correlations between random effects:"] },
        { kind: "list", items },
      ];
}

/** The Diagnostic Summary of a diagnosis, and its plots. */
function diagnostics({ record, output, plots }: Diagnosis): TemplateBlock[] {
  const at = (...path: PathStep[]) => ref(record.id, "output", ...path);
  const summary = (...path: PathStep[]) => at("summary", ...path);
  const { residuals, npde, vpc } = output.summary;
  const time = at("units", "time");
  const concentration = at("units", "concentration");

  const residualBlocks: TemplateBlock[] =
    residuals === null
      ? [
          {
            kind: "paragraph",
            content: ["No residuals: the fit has no observation above the LLOQ."],
          },
        ]
      : [
          {
            kind: "list",
            items: [
              line`Observations: ${summary("residuals", "observations")}`,
              line`Mean: ${summary("residuals", "mean")}; SD: ${summary("residuals", "sd")}`,
              line`Share of |CWRES| above two: ${summary("residuals", "beyond2")}`,
              line`Against time: slope ${summary("residuals", "time", "slope")} per ${time} (p-value ${summary("residuals", "time", "slopePValue")}); across the time bins, p-value ${summary("residuals", "time", "binsPValue")}`,
              line`Against the population prediction: slope ${summary("residuals", "prediction", "slope")} per ${concentration} (p-value ${summary("residuals", "prediction", "slopePValue")}); across its bins, p-value ${summary("residuals", "prediction", "binsPValue")}`,
            ],
          },
          {
            kind: "paragraph",
            content: [
              "Slopes are of a straight line through the CWRES; the bins' p-values are of a one-way analysis of variance of the CWRES across the bins, which also finds trends that are not straight.",
            ],
          },
          {
            kind: "table",
            header: [line`From (${time})`, line`To (${time})`, ["Observations"], ["Mean CWRES"]],
            rows: residuals.time.bins.map((_, index) => {
              const bin = (...path: PathStep[]) =>
                summary("residuals", "time", "bins", index, ...path);
              return [[bin("lower")], [bin("upper")], [bin("observations")], [bin("mean")]];
            }),
          },
        ];

  const anyBelowLloq = vpc.bins.some((bin) => bin.belowLloq !== null);
  const percentiles = vpc.bins[0]?.percentiles ?? [];
  return [
    {
      kind: "paragraph",
      content: line`Diagnosis Run ${ref(record.id, "id")}, ${ref(record.id, "tool", "name")} version ${ref(record.id, "tool", "version")}: the Model evaluated at its final estimates on the Dataset it was fitted to, with CWRES and NPDE, and a visual predictive check simulated with a recorded seed.`,
    },
    {
      kind: "list",
      items: [
        line`Simulations: ${summary("vpc", "simulations")}`,
        line`Seed: ${summary("vpc", "seed")}`,
        line`Subjects: ${summary("counts", "subjects")}; observations above the LLOQ: ${summary("counts", "observations")}; censored at the LLOQ: ${summary("counts", "censored")}`,
      ],
    },
    { kind: "heading", level: 3, content: ["Conditional weighted residuals (CWRES)"] },
    ...residualBlocks,
    { kind: "heading", level: 3, content: ["Normalised prediction distribution errors (NPDE)"] },
    npde === null
      ? { kind: "paragraph", content: ["No NPDE: the fit has no observation above the LLOQ."] }
      : {
          kind: "list",
          items: [
            line`Observations: ${summary("npde", "observations")}`,
            line`Mean: ${summary("npde", "mean")} (t-test against zero, p-value ${summary("npde", "meanPValue")})`,
            line`Variance: ${summary("npde", "variance")} (test against one, p-value ${summary("npde", "variancePValue")})`,
            line`Normality: Shapiro–Wilk p-value ${summary("npde", "normalityPValue")}`,
            line`NPDE global p-value: ${summary("npde", "globalPValue")} (the three tests, Bonferroni-adjusted)`,
          ],
        },
    { kind: "heading", level: 3, content: ["Shrinkage"] },
    {
      kind: "list",
      items: [
        ...output.summary.shrinkage.eta.map(
          (_, index) =>
            line`η of ${summary("shrinkage", "eta", index, "parameter")}: ${summary("shrinkage", "eta", index, "shrinkage")}%`,
        ),
        line`ε: ${summary("shrinkage", "epsilon")}%`,
      ],
    },
    { kind: "heading", level: 3, content: ["Prediction errors"] },
    {
      kind: "paragraph",
      content: [
        "Of each prediction relative to its observation, in percent: the median (bias) and the median absolute value (precision).",
      ],
    },
    {
      kind: "table",
      header: [["Predictions"], ["Bias (%)"], ["Precision (%)"]],
      rows: (["population", "individual"] as const).map((kind) => {
        const error = output.summary.predictionError[kind];
        const name = kind === "population" ? "Population (PRED)" : "Individual (IPRED)";
        return error === null
          ? [[name], [summary("predictionError", kind)], [summary("predictionError", kind)]]
          : [
              [name],
              [summary("predictionError", kind, "bias")],
              [summary("predictionError", kind, "precision")],
            ];
      }),
    },
    { kind: "heading", level: 3, content: ["Visual predictive check"] },
    {
      kind: "list",
      items: [
        line`Prediction interval of the simulated observations: ${summary("vpc", "predictionInterval")}%; confidence interval of each simulated percentile: ${summary("vpc", "confidenceInterval")}%`,
        line`Share of observations outside their bin's prediction interval: ${summary("vpc", "outside")}`,
        [
          vpc.censoredAtLloq
            ? "Censored observations count at the LLOQ, and simulated observations below it are censored there too."
            : "No observation was censored.",
        ],
      ],
    },
    {
      kind: "table",
      header: [
        line`From (${time})`,
        line`To (${time})`,
        ["Observations"],
        ["Share outside"],
        ...(anyBelowLloq ? [["Below LLOQ, observed"], ["Below LLOQ, simulated"]] : []),
        ...percentiles.map(
          (_, k) =>
            line`${summary("vpc", "bins", 0, "percentiles", k, "percentile")}th percentile within its CI`,
        ),
      ],
      rows: vpc.bins.map((bin, index) => {
        const cell = (...path: PathStep[]) => summary("vpc", "bins", index, ...path);
        return [
          [cell("lower")],
          [cell("upper")],
          [cell("observations")],
          [cell("outside")],
          ...(anyBelowLloq
            ? bin.belowLloq === null
              ? [["–"], ["–"]]
              : [[cell("belowLloq", "observed")], [cell("belowLloq", "simulated")]]
            : []),
          ...bin.percentiles.map((_, k) => [cell("percentiles", k, "withinConfidenceInterval")]),
        ];
      }),
    },
    { kind: "heading", level: 3, content: ["Plots"] },
    ...plots.map((file, index): TemplateBlock => ({
      kind: "figure",
      file,
      caption: [at("plots", index, "title")],
    })),
  ];
}

/** Why the Model was chosen as the Current Model. */
function selectionBlocks(selection: RunRecord): TemplateBlock[] {
  const at = (...path: PathStep[]) => ref(selection.id, "output", ...path);
  const { model, previous } = modelSelection.parse(selection.output);
  return [
    {
      kind: "paragraph",
      content: line`Chosen as the Current Model in Run ${ref(selection.id, "id")}: ${at("reason")}`,
    },
    ...(previous === null || previous === model
      ? []
      : [{ kind: "paragraph" as const, content: line`It replaced Model ${at("previous")}.` }]),
  ];
}
