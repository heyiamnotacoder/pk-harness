// Vitest global setup: make the pkharness R engine available to tests.
//
// Installs the R package from r/ into a cache library (only when its sources
// changed) and tells tests whether R with PKNCA is available, and whether
// nlmixr2est and rxode2 are, for Model fitting, and rsvg, for the PNG images
// of a diagnosis's plots. Tests that need them are
// skipped without them locally, with a warning; in CI they must run, so a
// missing R or package fails the suite.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    rAvailable: boolean;
    /** R can fit Models: nlmixr2est and rxode2 are installed. */
    fitAvailable: boolean;
    /** R can rasterise plots to PNG: rsvg is installed. */
    rasterAvailable: boolean;
  }
}

const run = promisify(execFile);
const root = join(import.meta.dirname, "..");
/** Must match R_LIBS in vitest.config.ts. */
const rLibrary = join(root, "node_modules", ".cache", "pkh-r-library");

async function sourceHash(dir: string): Promise<string> {
  const hash = createHash("sha256");
  const walk = async (current: string): Promise<void> => {
    const entries = (await readdir(current, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else hash.update(relative(dir, path)).update(await readFile(path));
    }
  };
  await walk(dir);
  return hash.digest("hex");
}

async function hasR(): Promise<string | undefined> {
  try {
    await run("Rscript", [
      "-e",
      'quit(status = !all(sapply(c("PKNCA", "jsonlite"), requireNamespace, quietly = TRUE)))',
    ]);
    return undefined;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? "Rscript is not on PATH"
      : "the PKNCA or jsonlite R package is not installed";
  }
}

async function hasPackages(packages: readonly string[]): Promise<boolean> {
  const names = packages.map((name) => `"${name}"`).join(", ");
  try {
    await run("Rscript", [
      "-e",
      `quit(status = !all(sapply(c(${names}), requireNamespace, quietly = TRUE)))`,
    ]);
    return true;
  } catch {
    return false;
  }
}

export default async function setup(project: TestProject): Promise<void> {
  const missing = await hasR();
  if (missing !== undefined) {
    if (process.env.CI !== undefined) throw new Error(`Tests need R with PKNCA, but ${missing}.`);
    process.stderr.write(`\n⚠ Skipping tests that need R: ${missing}.\n\n`);
    project.provide("rAvailable", false);
    project.provide("fitAvailable", false);
    project.provide("rasterAvailable", false);
    return;
  }
  const fitting = await hasPackages(["nlmixr2est", "rxode2"]);
  if (!fitting) {
    if (process.env.CI !== undefined) {
      throw new Error("Tests need the nlmixr2est and rxode2 R packages to fit Models.");
    }
    process.stderr.write(
      "\n⚠ Skipping Model fitting tests: nlmixr2est or rxode2 is not installed.\n\n",
    );
  }
  project.provide("fitAvailable", fitting);
  const raster = await hasPackages(["rsvg"]);
  if (!raster) {
    if (process.env.CI !== undefined) {
      throw new Error("Tests need the rsvg R package to rasterise plots.");
    }
    process.stderr.write("\n⚠ Skipping tests of plot images: rsvg is not installed.\n\n");
  }
  project.provide("rasterAvailable", raster);
  const sources = join(root, "r");
  const stamp = join(rLibrary, ".source-hash");
  const hash = await sourceHash(sources);
  const installed = await readFile(stamp, "utf8").catch(() => "");
  if (installed !== hash) {
    await mkdir(rLibrary, { recursive: true });
    await run("R", ["CMD", "INSTALL", "--no-test-load", `--library=${rLibrary}`, sources]);
    await writeFile(stamp, hash);
  }
  project.provide("rAvailable", true);
}
