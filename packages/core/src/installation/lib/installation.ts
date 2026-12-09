/**
 * Where pk-harness's own files are (V1-1): the installation root is the
 * nearest folder above the running code whose package.json is named
 * pk-harness, which is the repository's root when running from its sources
 * or their tsc output, and the package's root once installed from npm, where
 * the code is one bundled file. The Published Model library and the Playbooks
 * are at the root in both; the R engine is the pkharness package's sources
 * (`r/`) in the repository, and only its manifest (`engine/`) in the
 * published package, which carries no GPL code (ADR-0006).
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The name of the repository's root package and of the published package. */
export const PACKAGE_NAME = "pk-harness";

export interface Installation {
  readonly root: string;
  /** The Published Model library. */
  readonly library: string;
  /** The Playbooks. */
  readonly playbooks: string;
  /** The R engine: the pkharness sources (`r/`), or the published package's manifest (`engine/`). */
  readonly engine: string;
}

function isRoot(folder: string): boolean {
  const manifest = join(folder, "package.json");
  if (!existsSync(manifest)) return false;
  try {
    return (JSON.parse(readFileSync(manifest, "utf8")) as { name?: unknown }).name === PACKAGE_NAME;
  } catch {
    return false;
  }
}

/** The installation holding the file `from`. */
export function findInstallation(from: string): Installation {
  let folder = dirname(from);
  for (;;) {
    if (isRoot(folder)) {
      const sources = join(folder, "r");
      return {
        root: folder,
        library: join(folder, "library"),
        playbooks: join(folder, "playbooks"),
        engine: existsSync(join(sources, "DESCRIPTION")) ? sources : join(folder, "engine"),
      };
    }
    const parent = dirname(folder);
    if (parent === folder) {
      throw new Error(
        `No ${PACKAGE_NAME} installation holds ${from}: no folder above it has a package.json named ${PACKAGE_NAME}.`,
      );
    }
    folder = parent;
  }
}

let current: Installation | undefined;

/** The installation this code runs from. */
export function installation(): Installation {
  current ??= findInstallation(fileURLToPath(import.meta.url));
  return current;
}
