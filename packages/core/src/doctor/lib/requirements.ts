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
  /** The packages pkharness imports directly; the other pinned packages are their dependencies. */
  readonly direct: readonly string[];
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

/** The pkharness sources next to this package: the repository's r/ folder, from src/ or dist/. */
export const DEFAULT_R_PACKAGE_DIR = fileURLToPath(new URL("../../../../../r", import.meta.url));

const lockfileSchema = z.object({
  Packages: z.record(z.string(), z.object({ Version: z.string() })),
});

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
  const unpinned = direct.filter((name) => !pinned.has(name));
  if (unpinned.length > 0) {
    throw new RequirementsError(
      `pkharness imports ${unpinned.join(", ")}, which ${lockfile} does not pin. Regenerate the lockfile (see r/README.md).`,
    );
  }
  const minimumR = /\bR\s*\(\s*>=\s*([\d.]+)\s*\)/.exec(description.get("Depends") ?? "")?.[1];
  const pkharness = description.get("Version");
  if (minimumR === undefined || pkharness === undefined) {
    throw new RequirementsError(
      `${join(rPackageDir, "DESCRIPTION")} needs a Version and Depends: R (>= ...).`,
    );
  }
  return { rPackageDir, lockfile, minimumR, pkharness, pinned, direct };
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
