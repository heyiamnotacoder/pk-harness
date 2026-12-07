// Simulated Population PK Datasets with known parameters, for the fitting
// Tools' tests: one- and two-compartment Models, oral doses, IV boluses,
// infusions and transit compartments, a weight covariate, log-normal
// between-subject variability and proportional residual error, from a seeded
// generator so that every run of the tests fits the same records.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The time limit of a test that fits: a fit takes 5-25 s alone, and more
 * while other test files fit Models on the same CPUs, more than the 30 s
 * that tests starting R are given.
 */
export const FIT_TIMEOUT_MS = 120_000;

/** A seeded uniform generator (mulberry32). */
function uniform(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal draws (Box–Muller) from a seeded generator. */
function normal(seed: number): () => number {
  const next = uniform(seed);
  return () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
}

export interface Population {
  readonly subjects: number;
  readonly dose: number;
  readonly times: readonly number[];
  /** Typical values, in L, h and mg. */
  readonly typical: {
    readonly cl: number;
    readonly v: number;
    readonly ka?: number;
    readonly q?: number;
    readonly vp?: number;
    /** Transit rate constant: the dose passes a depot and `transits` compartments, each at this rate. */
    readonly ktr?: number;
    readonly transits?: number;
  };
  /** Exponent of (WT/70) on CL; weights are drawn around 70 kg. */
  readonly weightOnCl?: number;
  /**
   * Adds AGE (years) and SEX (0 or 1) columns, drawn from a generator of
   * their own so that the other columns stay as they are without them. AGE
   * changes V by `ageOnV` per year from 40, linearly; SEX 1 multiplies CL by
   * exp(`sexOnCl`), and has no effect without it.
   */
  readonly ageAndSex?: { readonly ageOnV: number; readonly sexOnCl?: number };
  /** SDs of the log-normal random effects on CL and V. */
  readonly omega: { readonly cl: number; readonly v: number };
  /** Proportional residual error SD. */
  readonly sigma: number;
  /** Each IV dose's infusion duration, in h; without it, an IV dose is a bolus. */
  readonly infusion?: number;
  /** Concentrations below this are written "<lloq". */
  readonly lloq?: number;
  readonly seed?: number;
}

/**
 * Concentration after a single oral dose that passes a depot and a chain of
 * transit compartments, all with rate constant ktr, into one compartment:
 * integrated with fourth-order Runge–Kutta in small steps.
 */
function transitConcentration(
  t: number,
  dose: number,
  p: { cl: number; v: number; ktr: number; transits: number },
) {
  const k = p.cl / p.v;
  const derivative = (a: readonly number[]) =>
    a.map((amount, i) => {
      const inflow = i === 0 ? 0 : p.ktr * (a[i - 1] ?? 0);
      return inflow - (i === a.length - 1 ? k : p.ktr) * amount;
    });
  let state = [dose, ...Array<number>(p.transits + 1).fill(0)];
  const steps = Math.ceil(t / 0.002);
  const h = t / steps;
  const add = (a: readonly number[], b: readonly number[], scale: number) =>
    a.map((x, i) => x + scale * (b[i] ?? 0));
  for (let step = 0; step < steps; step++) {
    const k1 = derivative(state);
    const k2 = derivative(add(state, k1, h / 2));
    const k3 = derivative(add(state, k2, h / 2));
    const k4 = derivative(add(state, k3, h));
    state = state.map(
      (x, i) => x + (h / 6) * ((k1[i] ?? 0) + 2 * (k2[i] ?? 0) + 2 * (k3[i] ?? 0) + (k4[i] ?? 0)),
    );
  }
  return (state.at(-1) ?? 0) / p.v;
}

/**
 * Concentration after a single dose: one compartment with first-order
 * absorption, transit compartments or an infusion over `infusion` h, or two
 * after an IV bolus.
 */
function concentration(
  t: number,
  dose: number,
  p: {
    cl: number;
    v: number;
    ka?: number;
    q?: number;
    vp?: number;
    ktr?: number;
    transits?: number;
  },
  infusion?: number,
) {
  if (p.ktr !== undefined) {
    return transitConcentration(t, dose, { ...p, ktr: p.ktr, transits: p.transits ?? 1 });
  }
  const k = p.cl / p.v;
  if (infusion !== undefined) {
    const plateau = dose / infusion / p.cl;
    if (t <= infusion) return plateau * (1 - Math.exp(-k * t));
    return plateau * (1 - Math.exp(-k * infusion)) * Math.exp(-k * (t - infusion));
  }
  if (p.ka !== undefined) {
    return ((dose * p.ka) / (p.v * (p.ka - k))) * (Math.exp(-k * t) - Math.exp(-p.ka * t));
  }
  if (p.q !== undefined && p.vp !== undefined) {
    const k12 = p.q / p.v;
    const k21 = p.q / p.vp;
    const sum = k + k12 + k21;
    const root = Math.sqrt(sum * sum - 4 * k * k21);
    const alpha = (sum + root) / 2;
    const beta = (sum - root) / 2;
    const a = (alpha - k21) / (alpha - beta);
    const b = (k21 - beta) / (alpha - beta);
    return (dose / p.v) * (a * Math.exp(-alpha * t) + b * Math.exp(-beta * t));
  }
  return (dose / p.v) * Math.exp(-k * t);
}

/**
 * Write a simulated population as a NONMEM-style CSV with a WT column, and a
 * DUR column for infusions unless `withoutDur`; returns its path.
 */
export async function simulate(
  population: Population,
  { withoutDur = false }: { withoutDur?: boolean } = {},
): Promise<string> {
  const draw = normal(population.seed ?? 20261205);
  const dur = population.infusion !== undefined && !withoutDur;
  const covariates = population.ageAndSex;
  const drawCovariate = uniform((population.seed ?? 20261205) + 1);
  const rows = [
    `ID,TIME,DV,AMT,EVID,MDV,WT${covariates === undefined ? "" : ",AGE,SEX"}${dur ? ",DUR" : ""}`,
  ];
  for (let id = 1; id <= population.subjects; id++) {
    const wt = Math.round(70 * Math.exp(0.3 * draw()) * 10) / 10;
    const age = Math.round(20 + 60 * drawCovariate());
    const sex = drawCovariate() < 0.5 ? 0 : 1;
    const ageFactor = covariates === undefined ? 1 : 1 + covariates.ageOnV * (age - 40);
    const subject = `${String(wt)}${covariates === undefined ? "" : `,${String(age)},${String(sex)}`}`;
    const { typical } = population;
    const individual = {
      ...typical,
      cl:
        typical.cl *
        (wt / 70) ** (population.weightOnCl ?? 0) *
        Math.exp((covariates?.sexOnCl ?? 0) * sex + population.omega.cl * draw()),
      v: typical.v * ageFactor * Math.exp(population.omega.v * draw()),
    };
    const duration = dur ? `,${String(population.infusion)}` : "";
    rows.push(`${String(id)},0,.,${String(population.dose)},1,1,${subject}${duration}`);
    for (const t of population.times) {
      const c =
        concentration(t, population.dose, individual, population.infusion) *
        (1 + population.sigma * draw());
      const written =
        population.lloq !== undefined && c < population.lloq
          ? `<${String(population.lloq)}`
          : String(c);
      rows.push(`${String(id)},${String(t)},${written},0,0,0,${subject}${dur ? ",." : ""}`);
    }
  }
  const file = join(await mkdtemp(join(tmpdir(), "pkh-fit-data-")), "data.csv");
  await writeFile(file, `${rows.join("\n")}\n`);
  return file;
}

export const ORAL: Population = {
  subjects: 24,
  dose: 100,
  times: [0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 24],
  typical: { cl: 5, v: 50, ka: 1.2 },
  weightOnCl: 0.75,
  omega: { cl: 0.3, v: 0.2 },
  sigma: 0.1,
};

/** ORAL with AGE on V and a SEX column without effect, for covariate searches. */
export const ORAL_COVARIATES: Population = {
  ...ORAL,
  subjects: 30,
  omega: { cl: 0.15, v: 0.2 },
  ageAndSex: { ageOnV: 0.01 },
};

/** ORAL_COVARIATES where SEX 1 also raises CL by about 16%: an effect the data barely show. */
export const ORAL_WEAK_SEX: Population = {
  ...ORAL_COVARIATES,
  ageAndSex: { ageOnV: 0.01, sexOnCl: 0.15 },
};

export const TWO_COMPARTMENT_IV: Population = {
  subjects: 20,
  dose: 100,
  times: [0.1, 0.25, 0.5, 1, 2, 4, 6, 8, 12, 24, 36, 48],
  typical: { cl: 4, v: 20, q: 10, vp: 40 },
  omega: { cl: 0.25, v: 0.2 },
  sigma: 0.1,
};

export const ONE_COMPARTMENT_INFUSION: Population = {
  subjects: 20,
  dose: 100,
  infusion: 2,
  times: [0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 24],
  typical: { cl: 4, v: 30 },
  omega: { cl: 0.25, v: 0.2 },
  sigma: 0.1,
};

/** Three transit compartments after the depot (mean transit time 4 / ktr), into one compartment. */
export const TRANSIT: Population = {
  subjects: 24,
  dose: 100,
  times: [0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 24],
  typical: { cl: 5, v: 50, ktr: 3, transits: 3 },
  weightOnCl: 0.75,
  omega: { cl: 0.3, v: 0.2 },
  sigma: 0.1,
};
