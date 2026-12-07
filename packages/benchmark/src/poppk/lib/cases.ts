// Validation arm 2's case file (benchmarks/poppk/cases.json): public and
// simulated Datasets, the fit-model input each is fitted with, and the
// reference values the fit is compared with, each citing its source and
// judged by a named tolerance that records why it is that wide.
import { access, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";

const kebab = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use a kebab-case name.");

/** What a reference value is a value of, read from the fit-model output on the reference's scale. */
const quantity = z.discriminatedUnion("kind", [
  /** A typical value, in the unit the Specification gave its initial value in. */
  z.object({ kind: z.literal("typical"), parameter: z.string(), unit: z.string() }).strict(),
  /** The variance of a parameter's random effect (ω²), from the CV% fit-model reports. */
  z.object({ kind: z.literal("variance"), parameter: z.string() }).strict(),
  /**
   * A covariate effect's θ, or exp(θ) − 1 for a categorical level, which is
   * NONMEM's TV × (1 + θ) parameterisation of the same effect.
   */
  z
    .object({
      kind: z.literal("covariate"),
      parameter: z.string(),
      column: z.string(),
      /** The category, for a categorical effect. */
      level: z.number().optional(),
      as: z.enum(["theta", "fractional-change"]).default("theta"),
    })
    .strict(),
  /** A residual error parameter, as an SD or as a variance (NONMEM's σ²). */
  z
    .object({
      kind: z.literal("residual"),
      part: z.enum(["additive", "proportional"]),
      as: z.enum(["sd", "variance"]).default("sd"),
      /** The additive part's concentration unit. */
      unit: z.string().optional(),
    })
    .strict(),
  /**
   * ofv: the objective function as NONMEM and nlmixr2 report it, without the
   * constant; minus-2ll: −2 log-likelihood with it, as saemix and Monolix
   * report it (fit-model's AIC less twice the estimated parameters).
   */
  z.object({ kind: z.literal("objective"), as: z.enum(["ofv", "minus-2ll"]) }).strict(),
]);

const reason = z.string().min(1).describe("Why the tolerance is this wide.");

/** How far a value may be from its reference, and why. */
const tolerance = z.union([
  z.object({ relative: z.number().positive(), reason }).strict(),
  z.object({ absolute: z.number().positive(), reason }).strict(),
  /** Multiples of the reference's published standard error. */
  z.object({ standardErrors: z.number().positive(), reason }).strict(),
  /** Multiples of the fit's own standard error of the estimate (typical values on the log scale). */
  z.object({ estimateStandardErrors: z.number().positive(), reason }).strict(),
]);

const reference = z
  .object({
    quantity,
    value: z.number(),
    /** The reference's published standard error, on the scale of `value`. */
    se: z.number().positive().optional(),
    /** A key of `sources`. */
    source: z.string().min(1),
    /** A key of `tolerances`. */
    tolerance: z.string().min(1),
  })
  .strict();

const validationCase = z
  .object({
    id: kebab,
    description: z.string().min(1),
    /** The import-dataset input, with the file relative to the case file. */
    dataset: z
      .object({
        file: z.string().min(1),
        origin: z.enum(["public", "simulated"]),
        units: z.record(z.string(), z.string()),
        route: z.string().optional(),
      })
      .strict(),
    /** The fit-model input, as the Tool takes it; the Tool checks it. */
    fit: z.record(z.string(), z.unknown()),
    references: z.array(reference).min(1),
  })
  .strict();

const source = z
  .object({
    citation: z.string().min(1),
    /** Where in the source the values are. */
    where: z.string().min(1),
  })
  .strict();

/** Bumped whenever a case, reference value or tolerance changes. */
const version = z.string().regex(/^\d+\.\d+\.\d+$/, "Use a version such as 1.0.0.");

/** The version, each tolerance and each case are checked on their own, so one problem does not hide the others. */
const caseFile = z
  .object({
    version: z.unknown(),
    sources: z.record(z.string(), source),
    tolerances: z.record(z.string(), z.unknown()),
    cases: z.array(z.unknown()).min(1),
  })
  .strict();

export type Quantity = z.output<typeof quantity>;
export type Tolerance = z.output<typeof tolerance>;
export type Reference = z.output<typeof reference>;
/** One validation case. Its Dataset file is an absolute path. */
export type ValidationCase = z.output<typeof validationCase>;

export interface ValidationCases {
  readonly version: string;
  /** The case file it was read from. */
  readonly file: string;
  readonly sources: Readonly<Record<string, z.output<typeof source>>>;
  readonly tolerances: Readonly<Record<string, Tolerance>>;
  readonly cases: readonly ValidationCase[];
}

/** A case file that cannot be used, with every problem found. */
export class ValidationCasesError extends Error {
  override readonly name = "ValidationCasesError";
  readonly problems: readonly string[];

  constructor(file: string, problems: readonly string[]) {
    super(`${file} has problems:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    this.problems = problems;
  }
}

/** Reads and checks a case file. Fails with a `ValidationCasesError` listing every problem. */
export async function loadValidationCases(file: string): Promise<ValidationCases> {
  const path = resolve(file);
  let json: unknown;
  try {
    json = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new ValidationCasesError(path, [`The file is not valid JSON: ${error.message}`]);
    }
    throw error;
  }

  const problems: string[] = [];
  const issues = (error: z.ZodError, prefix: string) =>
    error.issues.map(
      (issue) =>
        `${[prefix, ...issue.path].filter((p) => p !== "").join(".") || "(file)"}: ${issue.message}`,
    );
  const parsed = caseFile.safeParse(json);
  if (!parsed.success) problems.push(...issues(parsed.error, ""));
  const parsedVersion = version.safeParse(parsed.data?.version);
  if (parsed.success && !parsedVersion.success)
    problems.push(...issues(parsedVersion.error, "version"));

  const tolerances: Record<string, Tolerance> = {};
  for (const [name, value] of Object.entries(parsed.data?.tolerances ?? {})) {
    const t = tolerance.safeParse(value);
    if (t.success) tolerances[name] = t.data;
    else
      problems.push(
        `tolerances.${name}: give one of relative, absolute, standardErrors or estimateStandardErrors, and a reason.`,
      );
  }
  const cases: ValidationCase[] = [];
  (parsed.data?.cases ?? []).forEach((value, index) => {
    const c = validationCase.safeParse(value);
    if (!c.success) {
      problems.push(...issues(c.error, `cases.${String(index)}`));
      return;
    }
    cases.push({
      ...c.data,
      dataset: { ...c.data.dataset, file: resolve(dirname(path), c.data.dataset.file) },
    });
  });

  const sources = parsed.data?.sources ?? {};
  const declared = new Set(Object.keys(parsed.data?.tolerances ?? {}));
  for (const c of cases) {
    try {
      await access(c.dataset.file);
    } catch {
      problems.push(`${c.id}: the Dataset file ${c.dataset.file} does not exist.`);
    }
    c.references.forEach((r, index) => {
      const where = `${c.id}, reference ${String(index + 1)}`;
      if (!Object.hasOwn(sources, r.source))
        problems.push(`${where}: unknown source "${r.source}".`);
      if (!declared.has(r.tolerance))
        problems.push(`${where}: unknown tolerance "${r.tolerance}".`);
      const t = tolerances[r.tolerance];
      if (t !== undefined && "standardErrors" in t && r.se === undefined) {
        problems.push(
          `${where}: the tolerance "${r.tolerance}" needs the reference's standard error (se).`,
        );
      }
      if (t !== undefined && "estimateStandardErrors" in t) {
        const missing = withoutEstimateSe(r.quantity);
        if (missing !== null) {
          problems.push(
            `${where}: the tolerance "${r.tolerance}" needs the estimate's standard error, and fit-model gives ${missing}.`,
          );
        }
      }
    });
  }
  const seen = new Set<string>();
  for (const c of cases) {
    if (seen.has(c.id)) problems.push(`The case "${c.id}" is listed twice.`);
    seen.add(c.id);
  }

  if (problems.length > 0) throw new ValidationCasesError(path, problems);
  return { version: parsedVersion.data ?? "", file: path, sources, tolerances, cases };
}

/** What fit-model gives no standard error for, in words; null when it gives one. */
function withoutEstimateSe(q: Quantity): string | null {
  switch (q.kind) {
    case "variance":
      return "no standard error for a variance of random effects";
    case "objective":
      return "no standard error for the objective function";
    case "residual":
      return q.as === "variance" ? "no standard error for a residual variance" : null;
    case "covariate":
      return q.as === "fractional-change" ? "no standard error for a fractional change" : null;
    case "typical":
      return null;
  }
}
