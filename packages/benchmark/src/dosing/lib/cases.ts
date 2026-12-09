// Validation arm 4's case file (benchmarks/dosing/cases.json): each source
// paper's worked examples and dosing tables written as individualize-dose
// inputs, with what the paper says of them as checks: an exposure at a dose,
// whether a dose is in the Dosing Range or below or above it, or the doses
// the paper's numbers imply for a target, each citing its source and where
// in it, and judged by a named tolerance that records why it is that wide.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";

const kebab = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use a kebab-case name.");

const quantity = z.object({ value: z.number().positive(), unit: z.string().min(1) }).strict();

/** Where a dose lies against a Dosing Range. */
export const PLACEMENTS = ["in-range", "below", "above"] as const;
export type Placement = (typeof PLACEMENTS)[number];

/** What every check records of its origin. */
const origin = {
  /** A key of `sources`. */
  source: z.string().min(1),
  /** Where in the source, such as "Discussion, second paragraph" or "Figure 6". */
  location: z.string().min(1),
  /** How the expected value follows from the paper, when it is not printed there as is. */
  note: z.string().min(1).optional(),
};

/** Why pk-harness is expected to differ from the paper here, with the evidence. */
const reason = z.string().min(1);

const check = z.discriminatedUnion("kind", [
  /** The exposure of one dose for one target. */
  z
    .object({
      kind: z.literal("exposure"),
      interval: quantity,
      dose: quantity,
      /** A target's name in the case's input (or the drug's targets). */
      target: z.string().min(1),
      /** In the unit the Tool reports the target's exposure in, such as h*mg/L or mg/L. */
      expected: quantity,
      /** A key of `tolerances`. */
      tolerance: z.string().min(1),
      ...origin,
      /**
       * A difference the case explains: the exposure pk-harness should give
       * instead, judged by the same tolerance. The check then agrees only
       * when pk-harness is outside the paper's tolerance and within this.
       */
      explained: z.object({ reason, value: z.number().positive() }).strict().optional(),
    })
    .strict(),
  /** Whether a dose is in the interval's Dosing Range, or below or above it. */
  z
    .object({
      kind: z.literal("status"),
      interval: quantity,
      dose: quantity,
      expected: z.enum(PLACEMENTS),
      ...origin,
      /** A difference the case explains: where pk-harness should place the dose instead. */
      explained: z
        .object({ reason, placement: z.enum(PLACEMENTS) })
        .strict()
        .optional(),
    })
    .strict(),
  /**
   * The doses the paper's numbers imply for the case's targets, as limits
   * between grid doses: the Dosing Range must hold every grid dose clearly
   * inside them and none clearly outside, "clearly" being the tolerance.
   */
  z
    .object({
      kind: z.literal("range"),
      interval: quantity,
      /** The smallest dose meeting every target; no lower limit when left out. */
      from: quantity.optional(),
      /** The largest dose meeting every target; no upper limit when left out. */
      to: quantity.optional(),
      /** A key of `tolerances`; it must be relative. */
      tolerance: z.string().min(1),
      ...origin,
    })
    .strict(),
]);

const why = z.string().min(1).describe("Why the tolerance is this wide.");

/** How far a value may be from the paper's, and why. */
const tolerance = z.union([
  z.object({ relative: z.number().positive(), reason: why }).strict(),
  z.object({ absolute: z.number().positive(), reason: why }).strict(),
]);

const validationCase = z
  .object({
    id: kebab,
    description: z.string().min(1),
    /** The individualize-dose input, as the Tool takes it; the Tool checks the rest. */
    input: z.looseObject({
      drug: z.string().min(1),
      /** One Published Model: a case judges one Model's Dosing Ranges. */
      models: z.tuple([z.string().min(1)]),
    }),
    checks: z.array(check).min(1),
  })
  .strict();

const source = z
  .object({
    citation: z.string().min(1),
    /** A link to the full text, as every paper here is open access. */
    url: z.url(),
  })
  .strict();

/** Bumped whenever a case, check or tolerance changes. */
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

export type DosingQuantity = z.output<typeof quantity>;
export type DosingCheck = z.output<typeof check>;
export type DosingTolerance = z.output<typeof tolerance>;
export type DosingSource = z.output<typeof source>;
export type DosingCase = z.output<typeof validationCase>;

export interface DosingCases {
  readonly version: string;
  /** The case file it was read from. */
  readonly file: string;
  readonly sources: Readonly<Record<string, DosingSource>>;
  readonly tolerances: Readonly<Record<string, DosingTolerance>>;
  readonly cases: readonly DosingCase[];
}

/** A case file that cannot be used, with every problem found. */
export class DosingCasesError extends Error {
  override readonly name = "DosingCasesError";
  readonly problems: readonly string[];

  constructor(file: string, problems: readonly string[]) {
    super(`${file} has problems:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    this.problems = problems;
  }
}

/** Reads and checks a case file. Fails with a `DosingCasesError` listing every problem. */
export async function loadDosingCases(file: string): Promise<DosingCases> {
  const path = resolve(file);
  let json: unknown;
  try {
    json = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new DosingCasesError(path, [`The file is not valid JSON: ${error.message}`]);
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

  const tolerances: Record<string, DosingTolerance> = {};
  for (const [name, value] of Object.entries(parsed.data?.tolerances ?? {})) {
    const t = tolerance.safeParse(value);
    if (t.success) tolerances[name] = t.data;
    else problems.push(`tolerances.${name}: give one of relative or absolute, and a reason.`);
  }
  const cases: DosingCase[] = [];
  (parsed.data?.cases ?? []).forEach((value, index) => {
    const c = validationCase.safeParse(value);
    if (c.success) cases.push(c.data);
    else problems.push(...issues(c.error, `cases.${String(index)}`));
  });

  const sources = parsed.data?.sources ?? {};
  const declared = new Set(Object.keys(parsed.data?.tolerances ?? {}));
  for (const c of cases) {
    c.checks.forEach((k, index) => {
      const where = `${c.id}, check ${String(index + 1)}`;
      if (!Object.hasOwn(sources, k.source))
        problems.push(`${where}: unknown source "${k.source}".`);
      if (k.kind === "status") return;
      if (!declared.has(k.tolerance)) {
        problems.push(`${where}: unknown tolerance "${k.tolerance}".`);
        return;
      }
      const t = tolerances[k.tolerance];
      if (k.kind === "range") {
        if (k.from === undefined && k.to === undefined)
          problems.push(`${where}: give the range's from, its to, or both.`);
        if (t !== undefined && !("relative" in t))
          problems.push(`${where}: a range's tolerance "${k.tolerance}" must be relative.`);
      }
    });
  }
  const seen = new Set<string>();
  for (const c of cases) {
    if (seen.has(c.id)) problems.push(`The case "${c.id}" is listed twice.`);
    seen.add(c.id);
  }

  if (problems.length > 0) throw new DosingCasesError(path, problems);
  return { version: parsedVersion.data ?? "", file: path, sources, tolerances, cases };
}
