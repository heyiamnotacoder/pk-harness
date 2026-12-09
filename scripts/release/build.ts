// The published package (V1-1, issue #111): `pk-harness`, with the `pkh`
// command, staged in release/pk-harness/. The CLI and the workspace code it
// imports are bundled into one file; third-party packages stay dependencies.
// It carries the library, the Playbooks and the R engine's manifest, never the
// pkharness sources, which are GPL (ADR-0006).
//
//   node --conditions=@pkh/source scripts/release/build.ts
import { execFileSync } from "node:child_process";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { engineManifest, pkhVersion } from "@pkh/core";
import { REPOSITORY_ROOT, STAGE } from "./paths.ts";

interface PackageJson {
  readonly name: string;
  readonly version?: string;
  readonly description?: string;
  readonly license?: string;
  readonly engines?: Record<string, string>;
  readonly repository?: { readonly type: string; readonly url: string };
  readonly dependencies?: Record<string, string>;
}

async function packageJson(folder: string): Promise<PackageJson> {
  return JSON.parse(await readFile(join(folder, "package.json"), "utf8")) as PackageJson;
}

/** The shipped packages' third-party dependencies, which stay outside the bundle. */
async function dependencies(): Promise<Record<string, string>> {
  const merged: Record<string, string> = {};
  for (const name of ["core", "harness", "cli"]) {
    const declared = (await packageJson(join(REPOSITORY_ROOT, "packages", name))).dependencies;
    for (const [dependency, range] of Object.entries(declared ?? {})) {
      if (range.startsWith("workspace:")) continue;
      const before = merged[dependency];
      if (before !== undefined && before !== range) {
        throw new Error(`${dependency} is wanted at ${before} and at ${range}; use one range.`);
      }
      merged[dependency] = range;
    }
  }
  return Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)));
}

/** Every workspace package carries the version the package is published at, which every Run records. */
async function checkVersions(): Promise<void> {
  const packages = await readdir(join(REPOSITORY_ROOT, "packages"));
  for (const name of packages) {
    const { version } = await packageJson(join(REPOSITORY_ROOT, "packages", name));
    if (version !== pkhVersion) {
      throw new Error(
        `packages/${name} is at ${version ?? "no version"}, not ${pkhVersion}: bump every workspace package together.`,
      );
    }
  }
}

/** "github:owner/name" or a GitHub URL -> "owner/name". */
function githubRepository(root: PackageJson): string {
  const match = /github(?:\.com[/:]|:)([^/]+\/[^/.]+)/.exec(root.repository?.url ?? "");
  if (match?.[1] === undefined)
    throw new Error("The root package.json names no GitHub repository.");
  return match[1];
}

/** The commit the package is built from, where `pkh doctor` fetches the pkharness sources. */
function commit(): string {
  // CI names the pull request's head (GITHUB_SHA there is a merge commit) and
  // the release workflow the tagged commit; locally it is HEAD, which must be pushed.
  const fromCi = process.env.PKH_RELEASE_COMMIT ?? process.env.GITHUB_SHA;
  if (fromCi !== undefined && fromCi !== "") return fromCi;
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: REPOSITORY_ROOT,
    encoding: "utf8",
  }).trim();
}

await checkVersions();
const root = await packageJson(REPOSITORY_ROOT);
const shipped = await dependencies();
await rm(STAGE, { recursive: true, force: true });
await mkdir(join(STAGE, "engine"), { recursive: true });

await build({
  entryPoints: [join(REPOSITORY_ROOT, "packages", "cli", "src", "main.ts")],
  outfile: join(STAGE, "dist", "pkh.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  conditions: ["@pkh/source"],
  external: Object.keys(shipped).flatMap((name) => [name, `${name}/*`]),
  legalComments: "none",
  logLevel: "warning",
});

const repository = githubRepository(root);
const manifest = await engineManifest(join(REPOSITORY_ROOT, "r"), {
  repository,
  commit: commit(),
});
await writeFile(join(STAGE, "engine", "engine.json"), `${JSON.stringify(manifest, null, 2)}\n`);
await cp(join(REPOSITORY_ROOT, "r", "renv.lock"), join(STAGE, "engine", "renv.lock"));
for (const folder of ["library", "playbooks"]) {
  await cp(join(REPOSITORY_ROOT, folder), join(STAGE, folder), { recursive: true });
}
for (const file of ["README.md", "LICENSE"]) {
  await cp(join(REPOSITORY_ROOT, file), join(STAGE, file));
}

const published = {
  name: root.name,
  version: pkhVersion,
  description:
    "An AI harness for pharmacokinetics: NCA, Population PK modelling, Regimen Simulation and Dosing Ranges, with every number computed in R. Not for clinical use.",
  license: root.license,
  type: "module",
  bin: { pkh: "dist/pkh.js" },
  files: ["dist", "engine", "library", "playbooks", "README.md", "LICENSE"],
  engines: root.engines,
  repository: root.repository,
  homepage: `https://github.com/${repository}#readme`,
  dependencies: shipped,
};
await writeFile(join(STAGE, "package.json"), `${JSON.stringify(published, null, 2)}\n`);
process.stdout.write(
  `Staged ${root.name} ${pkhVersion} in ${STAGE} (pkharness from ${repository}@${manifest.source.commit}).\n`,
);
