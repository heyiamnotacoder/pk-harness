import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/** What pk-harness needs from R, read from the pkharness package's DESCRIPTION and renv.lock. */
export interface Requirements {
  /** The pkharness R package's source folder. */
  readonly rPackageDir: string;
  readonly lockfile: string;
  /** The oldest R the pkharness package accepts (its `Depends: R (>= ...)`). */
  readonly minimumR: string;
  /** The pkharness version the source folder holds. */
  readonly pkharness: string;
  /** Every package the lockfile pins, with its version. */
  readonly pinned: ReadonlyMap<string, string>;
  /** What every Tool needs: the packages pkharness imports, and theirs. */
  readonly core: PackageGroup;
  /**
   * What Model fitting needs besides: the packages pkharness suggests
   * (nlmixr2est, rxode2), which only its fitting methods load, and the
   * pinned packages only they depend on. pkharness suggests nothing else.
   */
  readonly fitting: PackageGroup;
}

/** Packages installed together: some pkharness names, and the pinned packages only they depend on. */
export interface PackageGroup {
  readonly packages: readonly string[];
  readonly dependencies: readonly string[];
}

/**
 * Packages that ship with R itself (base and recommended), so they come with
 * the R version and the lockfile does not pin them.
 */
const SHIPPED_WITH_R = new Set([
  "boot",
  "class",
  "cluster",
  "codetools",
  "foreign",
  "KernSmooth",
  "lattice",
  "MASS",
  "Matrix",
  "mgcv",
  "nlme",
  "nnet",
  "rpart",
  "spatial",
  "survival",
  "base",
  "compiler",
  "datasets",
  "grDevices",
  "graphics",
  "grid",
  "methods",
  "parallel",
  "splines",
  "stats",
  "stats4",
  "tcltk",
  "tools",
  "utils",
]);

/** renv is pinned so restores are repeatable, but it installs the lockfile rather than being needed by pkharness. */
const LOCKFILE_INSTALLER = "renv";

/** The pkharness sources next to this package: the repository's r/ folder, from src/ or dist/. */
export const DEFAULT_R_PACKAGE_DIR = fileURLToPath(new URL("../../../../../r", import.meta.url));

const dependencyField = z.array(z.string()).optional();

const lockfileSchema = z.object({
  Packages: z.record(
    z.string(),
    z.object({
      Version: z.string(),
      Depends: dependencyField,
      Imports: dependencyField,
      LinkingTo: dependencyField,
    }),
  ),
});

type LockedPackages = z.output<typeof lockfileSchema>["Packages"];

/** The packages and every pinned package they depend on, as the lockfile records. */
function closure(names: readonly string[], packages: LockedPackages): Set<string> {
  const found = new Set<string>();
  const visit = (name: string) => {
    if (found.has(name) || SHIPPED_WITH_R.has(name) || name === "R") return;
    found.add(name);
    const locked = packages[name];
    if (locked === undefined) return;
    const fields = [locked.Depends, locked.Imports, locked.LinkingTo];
    for (const field of fields) packageNames((field ?? []).join(",")).forEach(visit);
  };
  names.forEach(visit);
  return found;
}

/** The lockfile or DESCRIPTION is missing, unreadable or out of step with each other. */
export class RequirementsError extends Error {
  override readonly name = "RequirementsError";
}

export async function readRequirements(rPackageDir: string): Promise<Requirements> {
  const lockfile = join(rPackageDir, "renv.lock");
  const description = parseDcf(await read(join(rPackageDir, "DESCRIPTION")));
  const lock = lockfileSchema.safeParse(JSON.parse(await read(lockfile)));
  if (!lock.success) throw new RequirementsError(`${lockfile} is not an renv lockfile.`);
  const pinned = new Map(
    Object.entries(lock.data.Packages).map(([name, record]) => [name, record.Version]),
  );

  const direct = packageNames(description.get("Imports") ?? "").filter(
    (name) => !SHIPPED_WITH_R.has(name),
  );
  const fitting = packageNames(description.get("Suggests") ?? "").filter(
    (name) => !SHIPPED_WITH_R.has(name),
  );
  const unpinned = [...direct, ...fitting].filter((name) => !pinned.has(name));
  if (unpinned.length > 0) {
    throw new RequirementsError(
      `pkharness imports or suggests ${unpinned.join(", ")}, which ${lockfile} does not pin. Regenerate the lockfile (see r/README.md).`,
    );
  }
  // What NCA needs is installed without Model fitting's packages, which need
  // a compiler and take long to build; what both need belongs to NCA.
  const forDirect = closure(direct, lock.data.Packages);
  const forFitting = closure(fitting, lock.data.Packages);
  const fittingDependencies = [...pinned.keys()].filter(
    (name) => forFitting.has(name) && !forDirect.has(name) && !fitting.includes(name),
  );
  const directDependencies = [...pinned.keys()].filter(
    (name) =>
      name !== LOCKFILE_INSTALLER &&
      !direct.includes(name) &&
      !fitting.includes(name) &&
      !fittingDependencies.includes(name),
  );
  const minimumR = /\bR\s*\(\s*>=\s*([\d.]+)\s*\)/.exec(description.get("Depends") ?? "")?.[1];
  const pkharness = description.get("Version");
  if (minimumR === undefined || pkharness === undefined) {
    throw new RequirementsError(
      `${join(rPackageDir, "DESCRIPTION")} needs a Version and Depends: R (>= ...).`,
    );
  }
  return {
    rPackageDir,
    lockfile,
    minimumR,
    pkharness,
    pinned,
    core: { packages: direct, dependencies: directDependencies },
    fitting: { packages: fitting, dependencies: fittingDependencies },
  };
}

async function read(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    throw new RequirementsError(
      `Could not read ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Fields of an R DESCRIPTION file (Debian control format; continuation lines start with space). */
function parseDcf(text: string): Map<string, string> {
  const fields = new Map<string, string>();
  let current: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("#") || line.trim() === "") continue;
    const field = /^([\w.@-]+):\s*(.*)$/.exec(line);
    if (field?.[1] !== undefined) {
      current = field[1];
      fields.set(current, field[2] ?? "");
    } else if (current !== undefined) {
      fields.set(current, `${fields.get(current) ?? ""} ${line.trim()}`);
    }
  }
  return fields;
}

/** "jsonlite, PKNCA (>= 0.11), stats" -> ["jsonlite", "PKNCA", "stats"] */
function packageNames(field: string): string[] {
  return field
    .split(",")
    .map((entry) => entry.replace(/\(.*\)/, "").trim())
    .filter((name) => name !== "");
}

/** Compares dotted version numbers such as "4.3.3" and "4.10.0". */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.split(/[.-]/).map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const difference = (x[i] ?? 0) - (y[i] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}
