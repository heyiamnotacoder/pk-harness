import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/**
 * Where `pkh doctor` installs pkharness from: its sources in the repository's
 * `r/`, or, from the published package, which carries no GPL code
 * (ADR-0006), the repository commit the package was built from.
 */
export type PkharnessSource =
  | { readonly kind: "folder"; readonly dir: string }
  | ({ readonly kind: "github" } & RepositoryCommit);

/** A commit of a GitHub repository, such as `owner/pk-harness` at a full SHA. */
export interface RepositoryCommit {
  readonly repository: string;
  readonly commit: string;
}

/**
 * What the published package records of the R engine in `engine/engine.json`
 * (V1-1): what `r/DESCRIPTION` says, and where its sources are. The pins are
 * `engine/renv.lock`, beside it.
 */
const engineManifestSchema = z
  .object({
    format: z.literal(1),
    pkharness: z.string(),
    minimumR: z.string(),
    imports: z.array(z.string()),
    suggests: z.array(z.string()),
    source: z.object({ repository: z.string(), commit: z.string() }).strict(),
  })
  .strict();

export type EngineManifest = z.output<typeof engineManifestSchema>;

/** The manifest file in an engine folder that holds no pkharness sources. */
const MANIFEST = "engine.json";

/** What pk-harness needs from R, read from the pkharness package's DESCRIPTION (or the manifest) and renv.lock. */
export interface Requirements {
  readonly source: PkharnessSource;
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

/** What DESCRIPTION says, from the sources or the manifest. */
interface EngineDescription {
  readonly pkharness: string;
  readonly minimumR: string;
  readonly imports: readonly string[];
  readonly suggests: readonly string[];
  readonly source: PkharnessSource;
}

/** The pkharness sources' DESCRIPTION, read as the manifest records it. */
async function describeSources(rPackageDir: string): Promise<EngineDescription> {
  const description = parseDcf(await read(join(rPackageDir, "DESCRIPTION")));
  const minimumR = /\bR\s*\(\s*>=\s*([\d.]+)\s*\)/.exec(description.get("Depends") ?? "")?.[1];
  const pkharness = description.get("Version");
  if (minimumR === undefined || pkharness === undefined) {
    throw new RequirementsError(
      `${join(rPackageDir, "DESCRIPTION")} needs a Version and Depends: R (>= ...).`,
    );
  }
  const names = (field: string) =>
    packageNames(description.get(field) ?? "").filter((name) => !SHIPPED_WITH_R.has(name));
  return {
    pkharness,
    minimumR,
    imports: names("Imports"),
    suggests: names("Suggests"),
    source: { kind: "folder", dir: rPackageDir },
  };
}

async function describeManifest(engineDir: string): Promise<EngineDescription> {
  const path = join(engineDir, MANIFEST);
  const parsed = engineManifestSchema.safeParse(JSON.parse(await read(path)));
  if (!parsed.success) throw new RequirementsError(`${path} is not a pk-harness engine manifest.`);
  const { pkharness, minimumR, imports, suggests, source } = parsed.data;
  return { pkharness, minimumR, imports, suggests, source: { kind: "github", ...source } };
}

/**
 * The manifest the published package carries in place of the pkharness
 * sources (V1-1): their DESCRIPTION's requirements and the commit to install
 * them from.
 */
export async function engineManifest(
  rPackageDir: string,
  source: RepositoryCommit,
): Promise<EngineManifest> {
  const { pkharness, minimumR, imports, suggests } = await describeSources(rPackageDir);
  return {
    format: 1,
    pkharness,
    minimumR,
    imports: [...imports],
    suggests: [...suggests],
    source: { ...source },
  };
}

/**
 * What pk-harness needs from R. `engineDir` is the pkharness sources (with
 * DESCRIPTION) or the published package's `engine/` (with engine.json); both
 * hold renv.lock.
 */
export async function readRequirements(engineDir: string): Promise<Requirements> {
  const lockfile = join(engineDir, "renv.lock");
  const { pkharness, minimumR, imports, suggests, source } = existsSync(
    join(engineDir, "DESCRIPTION"),
  )
    ? await describeSources(engineDir)
    : await describeManifest(engineDir);
  const lock = lockfileSchema.safeParse(JSON.parse(await read(lockfile)));
  if (!lock.success) throw new RequirementsError(`${lockfile} is not an renv lockfile.`);
  const pinned = new Map(
    Object.entries(lock.data.Packages).map(([name, record]) => [name, record.Version]),
  );

  const direct = [...imports];
  const fitting = [...suggests];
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
  return {
    source,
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
