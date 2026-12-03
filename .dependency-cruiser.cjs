// @ts-check
// Module boundaries and package layering for pk-harness. See docs/ARCHITECTURE.md.
//
// Two levels of deep module:
//   1. A workspace PACKAGE (packages/<pkg>/) is reached from other packages only
//      through its public entry points: the files directly in packages/<pkg>/src/,
//      which package.json "exports" points at.
//   2. A MODULE (packages/<pkg>/src/<module>/) is reached from the rest of its
//      package only through its entry points: the files directly in that module
//      folder. Anything in a module's subfolders (lib/, tests/, ...) is private.

/** Anything inside a module's subfolders: private to that module. */
const MODULE_INTERNALS = "^packages/[^/]+/src/[^/]+/[^/]+/";
/** Any file inside any module (entry points included). */
const ANY_MODULE_FILE = "^packages/[^/]+/src/[^/]+/";

/** Package layering: each package may depend only on the packages listed. */
const LAYERS = {
  core: [],
  harness: ["core"],
  cli: ["core", "harness"],
  mcp: ["core"],
  gui: ["core", "harness"],
};

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "module-entrypoint-boundary",
      comment:
        "A module's files import each other freely, but reach OTHER modules only through their entry points (files directly in the module folder).",
      severity: "error",
      from: { path: "^(packages/[^/]+/src/[^/]+)/", pathNot: "/tests/" },
      to: { path: MODULE_INTERNALS, pathNot: "^$1/" },
    },
    {
      name: "module-entrypoint-boundary-from-outside",
      comment:
        "Code outside every module (package entry points, package-level tests, scripts) may import a module's entry points, never its internals.",
      severity: "error",
      from: { pathNot: ANY_MODULE_FILE },
      to: { path: MODULE_INTERNALS },
    },
    {
      name: "tests-through-entrypoints",
      comment:
        "A module's tests use it through its entry points like everyone else; they may import their own tests/ fixtures but no module internals.",
      severity: "error",
      from: { path: "^(packages/[^/]+/src/[^/]+)/tests/" },
      to: { path: MODULE_INTERNALS, pathNot: "^$1/tests/" },
    },
    {
      name: "package-entrypoint-boundary",
      comment:
        "Another package is reached only through its public entry points (files directly in its src/), by package name.",
      severity: "error",
      from: { path: "^packages/([^/]+)/" },
      to: { path: "^packages/[^/]+/(?!src/[^/]+$)", pathNot: "^packages/$1/" },
    },
    {
      name: "package-by-name",
      comment:
        "Import another package by its name (@pkh/<pkg>), never by a relative path into its folder.",
      severity: "error",
      from: { path: "^packages/([^/]+)/" },
      to: { path: "^packages/", pathNot: "^packages/$1/", dependencyTypes: ["local"] },
    },
    ...Object.entries(LAYERS).map(([pkg, allowed]) => ({
      name: `layering-${pkg}`,
      comment: `@pkh/${pkg} may depend only on: ${allowed.length ? allowed.join(", ") : "no other package"}.`,
      severity: /** @type {const} */ ("error"),
      from: { path: `^packages/${pkg}/` },
      to: {
        path: "^packages/([^/]+)/",
        pathNot: `^packages/(${[pkg, ...allowed].join("|")})/`,
      },
    })),
    {
      name: "no-gpl-dependencies",
      comment:
        "ADR-0006: the Apache-2.0 TypeScript side may not depend on GPL, AGPL or LGPL code. GPL code lives only in the R package, reached over JSON between processes.",
      severity: "error",
      from: {},
      to: { dependencyTypes: ["npm", "npm-dev", "npm-optional", "npm-peer"], license: "GPL" },
    },
    {
      name: "no-circular",
      comment: "No dependency cycles.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "not-to-unresolvable",
      comment: "Every import must resolve.",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "/dist/" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["@pkh/source", "import", "require", "node", "default", "types"],
      mainFields: ["module", "main", "types", "typings"],
    },
  },
};
