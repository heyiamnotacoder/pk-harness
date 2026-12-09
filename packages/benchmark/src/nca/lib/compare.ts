// Comparing the nca Tool's per-subject results with a reference table
// (Phoenix WinNonlin's or NonCompart's columns): which points λz was fitted on
// and the observed Cmax and Tmax must be equal, every computed parameter
// within the case file's relative tolerance. CL and Vz are proportional to
// the dose, so the Tool's are rescaled to the dose the reference used.

/** What the comparison reads of one subject of the nca Tool's single-dose output. */
export interface NcaSubject {
  readonly id: number;
  readonly cmax: number | null;
  readonly tmax: number | null;
  readonly lambdaZ: number | null;
  readonly halfLife: number | null;
  readonly auclast: number | null;
  readonly aucinf: number | null;
  readonly aucPctExtrap: number | null;
  readonly cl: number | null;
  readonly vz: number | null;
  readonly lambdaZFit: {
    readonly points: number | null;
    readonly firstTime: number | null;
    readonly lastTime: number | null;
    readonly adjRSquared: number | null;
  };
}

export interface NcaTolerance {
  readonly relative: number;
  readonly reason: string;
}

/** A reference table: one row per subject, numeric columns by name. */
export type ReferenceTable = readonly Readonly<Record<string, number>>[];

/** Each subject's dose in the Dataset, by subject ID. */
export type Doses = ReadonlyMap<number, number>;

interface Parameter {
  readonly name: string;
  /** The reference's column; the first of these the table has. */
  readonly columns: readonly string[];
  /** Exact: must be equal (observed values and the points chosen); else within the relative tolerance. */
  readonly exact: boolean;
  /** Proportional to the dose. */
  readonly perDose: boolean;
  readonly value: (s: NcaSubject) => number | null;
}

const parameter = (
  name: string,
  columns: readonly string[],
  value: (s: NcaSubject) => number | null,
  options: { exact?: boolean; perDose?: boolean } = {},
): Parameter => ({
  name,
  columns,
  value,
  exact: options.exact ?? false,
  perDose: options.perDose ?? false,
});

/** The compared parameters, in the order the summary shows them. */
export const NCA_PARAMETERS: readonly Parameter[] = [
  parameter("Cmax", ["Cmax"], (s) => s.cmax, { exact: true }),
  parameter("Tmax", ["Tmax"], (s) => s.tmax, { exact: true }),
  parameter("λz points", ["No_points_lambda_z"], (s) => s.lambdaZFit.points, { exact: true }),
  parameter("λz first time", ["Lambda_z_lower"], (s) => s.lambdaZFit.firstTime, { exact: true }),
  parameter("λz last time", ["Lambda_z_upper"], (s) => s.lambdaZFit.lastTime, { exact: true }),
  parameter("Adjusted R²", ["Rsq_adjusted"], (s) => s.lambdaZFit.adjRSquared),
  parameter("λz", ["Lambda_z"], (s) => s.lambdaZ),
  parameter("Half-life", ["HL_Lambda_z"], (s) => s.halfLife),
  parameter("AUClast", ["AUClast"], (s) => s.auclast),
  parameter("AUCinf", ["AUCINF_obs"], (s) => s.aucinf),
  // NonCompart's analytic table writes the % as R's check.names does.
  parameter("AUC %extrapolated", ["AUC_%Extrap_obs", "AUC_.Extrap_obs"], (s) => s.aucPctExtrap),
  parameter("CL", ["Cl_obs", "Cl_F_obs"], (s) => s.cl, { perDose: true }),
  parameter("Vz", ["Vz_obs", "Vz_F_obs"], (s) => s.vz, { perDose: true }),
];

export interface NcaComparison {
  readonly subject: number;
  readonly parameter: string;
  /** The reference's column it was compared with. */
  readonly column: string;
  readonly reference: number | null;
  /** The Tool's value, rescaled to the reference's dose for CL and Vz; null when it reported none. */
  readonly actual: number | null;
  /** |actual − reference| / |reference| (|actual| when the reference is 0); null without both values. */
  readonly difference: number | null;
  readonly exact: boolean;
  readonly within: boolean;
}

/**
 * Compares every reference row's subject with the Tool's, parameter by
 * parameter, and fails each subject the Tool reported that the reference has
 * not (parameter "Subject"). `referenceDose` is the dose the reference
 * computed CL and Vz for; null when it used each subject's own dose. A value
 * neither reports (λz not estimable, say) agrees.
 */
export function compareNca(
  subjects: readonly NcaSubject[],
  reference: ReferenceTable,
  doses: Doses,
  referenceDose: number | null,
  tolerance: NcaTolerance,
): NcaComparison[] {
  const byId = new Map(subjects.map((s) => [s.id, s]));
  const referenced = new Set(reference.map((row) => row.Subject));
  const extra = subjects
    .filter((s) => !referenced.has(s.id))
    .map((s): NcaComparison => ({
      subject: s.id,
      parameter: "Subject",
      column: "Subject",
      reference: null,
      actual: s.id,
      difference: null,
      exact: true,
      within: false,
    }));
  const compared = reference.flatMap((row) => {
    const id = row.Subject ?? Number.NaN;
    const s = byId.get(id);
    return NCA_PARAMETERS.map((p): NcaComparison => {
      // loadNcaCases checked the table has one of the parameter's columns.
      const column = p.columns.find((c) => Object.hasOwn(row, c)) ?? p.name;
      const cell = row[column];
      const expected = cell === undefined || Number.isNaN(cell) ? null : cell;
      const value = s === undefined ? null : p.value(s);
      const dose = doses.get(id);
      const actual =
        value === null || !p.perDose || referenceDose === null
          ? value
          : dose === undefined
            ? null
            : (value * referenceDose) / dose;
      const difference =
        actual === null || expected === null
          ? null
          : expected === 0
            ? Math.abs(actual)
            : Math.abs(actual - expected) / Math.abs(expected);
      const within =
        difference === null
          ? actual === null && expected === null && s !== undefined
          : p.exact
            ? actual === expected
            : difference <= tolerance.relative;
      return {
        subject: id,
        parameter: p.name,
        column,
        reference: expected,
        actual,
        difference,
        exact: p.exact,
        within,
      };
    });
  });
  return [...compared, ...extra];
}

/** The parameters a reference table has no column for (and "Subject" when it has none), by name. */
export function missingColumns(columns: readonly string[]): string[] {
  const have = new Set(columns);
  return [
    ...(have.has("Subject") ? [] : ["Subject"]),
    ...NCA_PARAMETERS.filter((p) => !p.columns.some((c) => have.has(c))).map((p) => p.name),
  ];
}

/** A comma-separated table of numbers with a header row, as the reference files are. */
export function parseTable(text: string): ReferenceTable {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const columns = (header ?? "").split(",");
  return lines.map((line) => {
    const cells = line.split(",").map((cell) => (cell.trim() === "" ? Number.NaN : Number(cell)));
    return Object.fromEntries(columns.map((column, i) => [column, cells[i] ?? Number.NaN]));
  });
}

/** Each subject's dose from a NONMEM-style Dataset's dose records (EVID 1): the first one's amount. */
export function dosesOf(dataset: ReferenceTable): Map<number, number> {
  const doses = new Map<number, number>();
  for (const row of dataset) {
    const { ID: id, AMT: amount, EVID: evid } = row;
    if (evid === 1 && id !== undefined && amount !== undefined && !doses.has(id)) {
      doses.set(id, amount);
    }
  }
  return doses;
}
