# pk-harness architecture

How the code is laid out and which parts may depend on which. Terms follow [GLOSSARY.md](../GLOSSARY.md); the decisions behind this layout are in [ROADMAP.md](ROADMAP.md) (D-numbers) and [adr/](adr/). The build order is in [PLAN.md](PLAN.md).

## Layers and packages

```
packages/
  core/      @pkh/core     PK core: Tools, Projects, Runs, Datasets, the R bridge. No AI.     (milestone 1)
  harness/   @pkh/harness  Agent loop, providers, Permission Modes, Playbooks, transcripts.  (milestone 2)
  cli/       @pkh/cli      The `pkh` command: argument parsing and the Ink terminal UI only.  (milestone 1, chat in 2)
  mcp/       @pkh/mcp      MCP tool server exposing core's Tools to other harnesses.         (after v1)
  gui/       @pkh/gui      GUI on the same core and harness.                                 (after v1)
r/           pkharness     GPL-3 R package: every pharmacometric calculation.                (milestone 1)
playbooks/                 Versioned markdown Playbooks.                                     (milestone 2)
benchmarks/                Validation arms 1–4 and response-time results.
```

Package dependencies point one way (D11, D37):

```
cli ──► harness ──► core ──(JSON over a child process)──► r/
 └───────────────►  ▲
mcp ────────────────┘
```

`core` depends on no other package. `harness` depends only on `core`. `cli` and `gui` may use both. `mcp` uses only `core`. These rules are enforced by `pnpm lint:boundaries` (dependency-cruiser, `.dependency-cruiser.cjs`); add a package to `LAYERS` there when you create it.

The TypeScript side and the R side never share a process: Node starts R as a child process and they exchange JSON (ADR-0004, ADR-0006). No npm dependency may be GPL, AGPL or LGPL; `lint:boundaries` checks this too.

## Deep modules

Every package is split into **modules**, and both packages and modules are deep: a lot of behaviour behind a small interface.

```
packages/<pkg>/
  src/
    index.ts            ← package entry point (what package.json "exports" points at)
    <module>/
      index.ts          ← module entry point(s): the files directly in the module folder
      lib/              ← implementation, private to the module
      tests/            ← the module's tests, private, importing only entry points
  tests/                ← package-level tests through the package entry point
```

Four rules, all errors in `pnpm lint:boundaries`:

1. **Packages by name, through their entry points.** Another package is imported as `@pkh/<pkg>`, which resolves to the files directly in its `src/`. Never a relative path into another package, never one of its modules.
2. **Modules through their entry points.** Inside a package, a module is reached only through the files directly in its folder. Anything in its subfolders is private. A module's own files import each other freely.
3. **Tests through entry points.** Tests exercise a module or package the way callers do. They may import their own `tests/` fixtures, never internals.
4. **No cycles.**

Prefer several small entry points (`index.ts`, `contract.ts`) to one barrel file that re-exports a whole subtree.

Workspace packages resolve to their TypeScript source during development and tests (the `@pkh/source` export condition) and to `dist/` once built. Source uses `.ts` import extensions and only erasable TypeScript syntax, so Node can run it directly: `node --conditions=@pkh/source packages/cli/src/main.ts`.

## Modules of `@pkh/core`

Planned for milestone 1; the tracer bullet (issue #3) creates them and may refine the names. Arrows are allowed dependencies; nothing may import `tools` except the package entry point.

| Module | Owns | May depend on |
|---|---|---|
| `tool` | The Tool contract (`defineTool`: name, description, version, input and output schemas convertible to JSON Schema, `execute`, and `agentView`), the Tool registry and the **Tool runner**: validate input, open an R session, execute, write outputs, record and commit the Run. The runner is the main test seam. | `project`, `rbridge` |
| `project` | A Project on disk: `init`, `open`, its folder layout, its git repository, Run records (one commit per Run), and later the Model History tree. | none |
| `rbridge` | The R child process: JSON message protocol, timeouts, cancellation, restart on crash or hang, R and package version reporting. One interface, whether the process lives for one command (milestone 1) or is kept warm per Project (milestone 2, D25). | none |
| `units` | The unit vocabulary: parsing and validating units, and the units of derived parameters. Symbolic only; numeric conversion happens in R. | none |
| `dataset` | The standard NONMEM-style layout (D35), reading CSV/TSV, column mapping, consistency checks, de-identification (D36) and the original file's fingerprint (D22). | `units` |
| `report` | Report templates whose numbers are references to Run outputs, filled in and rendered to Markdown and self-contained HTML (D21, D38). | `project` |
| `tools` | The concrete Tools: `import-dataset`, `profile-dataset`, `nca`, `report`, and later `fit-model`, `simulate-regimen`, `individualize-dose`, `covariate-search`. Each is a thin definition that composes the modules above and calls R. | `tool`, `dataset`, `units`, `report`, `project` |

`@pkh/core`'s public entry points expose Project operations, the Tool runner, the Tool registry with each Tool's JSON Schema and `agentView`, and the Run types. That is everything `harness`, `cli` and `mcp` need.

### Two contracts that matter beyond milestone 1

- **The Tool contract is shared by every way in.** `pkh <tool>`, the Agent's tool calls (D19) and the MCP adapter all run Tools through the same runner, so every path produces the same Runs.
- **`agentView` is where ADR-0002 is enforced.** Each Tool declares what of its output the Agent may see, given the Dataset Origin: aggregates, per-subject results under pseudonymous IDs, Diagnostic Summaries instead of plot images for patient-derived Datasets (D34). The harness sends the Agent only `agentView(output)`, never the raw output. Keeping this in the Tool definition, next to the output schema, means a new Tool cannot ship without deciding it.

### Where numbers come from

Every pharmacometric number is computed in R (ADR-0001, ADR-0004, D25), including Dataset Profile statistics and plots. TypeScript validates, orchestrates, records and renders. The one place TypeScript transforms values is de-identification (D12, D36): turning calendar dates into time since first dose and date of birth into age, before anything is written. These are data preparation, covered by their own tests, not analysis results.

## Modules of `@pkh/harness` (milestone 2)

To be confirmed in the milestone 2 spec.

| Module | Owns |
|---|---|
| `providers` | One provider interface (streamed turns, tool calls, usage), with Anthropic, OpenAI and OpenAI-compatible connections over the vendors' own kits (D28, D29, ADR-0005). Credentials and Sign in with ChatGPT. |
| `agent` | The agent loop (D32): turns, one Tool call at a time through core's runner, validation of calls against Tool schemas, cancellation, token and cost counting with a spending limit. |
| `policy` | Permission Modes (D15, D30), the data boundary (only `agentView` output reaches the Agent), approvals for shell commands and destructive actions, and the provenance check (D20). |
| `playbooks` | Loading Playbooks: names and descriptions into the system prompt, full text on demand (D24). |
| `session` | System prompt and its version, transcripts saved to the Project (D33), and compaction from Project records (D31). |

The terminal UI lives in `@pkh/cli` and talks to `harness` through an event stream, so a GUI can later replace it without touching the loop.

## The R package

`r/` is the `pkharness` R package (GPL-3). It runs as a long-lived process that reads JSON requests on stdin and writes JSON responses on stdout, one method per Tool computation. Each method can also emit a standalone R script that reproduces its result without pk-harness (milestone 1, issue #10). Package versions are pinned with an `renv` lockfile that `pkh doctor` installs (D27).

## Checks

`pnpm check` runs, in order: `typecheck` (strict TypeScript), `lint` (ESLint with typescript-eslint's strict type-checked rules), `lint:boundaries` (the rules above), `format:check` (Prettier, code only) and `test` (Vitest). CI runs it on Linux and macOS for every pull request. R and its packages join CI with the tracer bullet.
