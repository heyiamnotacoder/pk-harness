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

/**
 * Package layering: each package may depend only on the packages listed.
 * Add a package here when you create it (docs/ARCHITECTURE.md lists the plan).
 */
const LAYERS = {
  core: [],
  harness: ["core"],
  cli: ["core", "harness"],
  benchmark: ["core", "harness"],
};

/**
 * Module layering inside a package: each module may depend only on the modules
 * listed. Modules not listed are unconstrained until added here; add each one
 * when you create it, or in the milestone spec that plans it (docs/ARCHITECTURE.md
 * lists the plan).
 */
const MODULE_LAYERS = {
  core: {
    tool: ["project", "rbridge"],
    project: [],
    rbridge: [],
    units: [],
    dataset: ["units"],
    report: ["project"],
    model: ["units", "project"],
    regimen: ["units", "model"],
    installation: [],
    published: ["units", "regimen", "installation"],
    tools: ["tool", "dataset", "units", "report", "project", "model", "regimen", "published"],
    doctor: ["rbridge", "installation"],
  },
  harness: {
    providers: [],
    playbooks: [],
    policy: [],
    provenance: [],
    conversation: ["providers", "playbooks", "policy", "provenance"],
    agent: ["providers", "playbooks", "policy", "provenance", "conversation"],
  },
  cli: {
    commands: ["chat"],
    chat: [],
  },
  benchmark: {
    tasks: [],
    results: ["machine", "files"],
    scripted: ["tasks"],
    repetitions: ["tasks", "results"],
    machine: [],
    files: [],
    "response-time": ["machine", "files"],
    poppk: ["machine", "files"],
    dosing: ["machine", "files"],
    nca: ["machine", "files"],
    validation: ["nca", "poppk", "results", "dosing", "response-time", "machine"],
    commands: [
      "tasks",
      "results",
      "scripted",
      "repetitions",
      "machine",
      "response-time",
      "poppk",
      "dosing",
      "nca",
      "validation",
    ],
  },
};

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "module-entrypoint-boundary",
      comment:
        "A module's files import each other freely, but reach OTHER modules only through their entry points (files directly in the module folder).",
      severity: "error",
      // A module's own tests/ folder is covered by tests-through-entrypoints.
      from: { path: "^(packages/[^/]+/src/[^/]+)/", pathNot: "^packages/[^/]+/src/[^/]+/tests/" },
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
      name: "package-tests-through-package-entrypoint",
      comment:
        "Package-level tests (packages/<pkg>/tests/) use the package through its public entry points only, never a module directly.",
      severity: "error",
      from: { path: "^packages/[^/]+/tests/" },
      to: { path: ANY_MODULE_FILE },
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
        path: "^packages/[^/]+/",
        pathNot: `^packages/(${[pkg, ...allowed].join("|")})/`,
      },
    })),
    ...Object.entries(MODULE_LAYERS).flatMap(([pkg, modules]) =>
      Object.entries(modules).map(([module, allowed]) => ({
        name: `module-layering-${pkg}-${module}`,
        comment: `${pkg}/${module} may depend only on: ${allowed.length ? allowed.join(", ") : "no other module"}.`,
        severity: /** @type {const} */ ("error"),
        from: { path: `^packages/${pkg}/src/${module}/` },
        to: {
          path: `^packages/${pkg}/src/[^/]+/`,
          pathNot: `^packages/${pkg}/src/(${[module, ...allowed].join("|")})/`,
        },
      })),
    ),
    {
      name: "no-gpl-dependencies",
      comment:
        "ADR-0006: the Apache-2.0 TypeScript side may not import GPL, AGPL or LGPL code. This sees direct imports only; `pnpm lint:licenses` checks the whole production dependency tree.",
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
