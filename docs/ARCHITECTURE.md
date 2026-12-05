# pk-harness architecture

How the code is laid out and which parts may depend on which. Terms follow [GLOSSARY.md](../GLOSSARY.md); the decisions behind this layout are in [ROADMAP.md](ROADMAP.md) (D-numbers) and [adr/](adr/). The build order is in [PLAN.md](PLAN.md).

## Layers and packages

```
packages/
  core/      @pkh/core     PK core: Tools, Projects, Runs, Datasets, the R bridge. No Agent.  (milestone 1)
  harness/   @pkh/harness  Agent loop, providers, Permission Modes, Playbooks, transcripts.  (milestone 2)
  cli/       @pkh/cli      The `pkh` command: argument parsing and the Ink terminal UI only.  (milestone 1, chat in 2)
  mcp/       @pkh/mcp      MCP tool server exposing core's Tools to other harnesses.         (after v1)
  gui/       @pkh/gui      GUI on the same core and harness.                                 (after v1)
  benchmark/ @pkh/benchmark Agent reliability benchmark runner; never published.             (milestone 2)
r/           pkharness     GPL-3 R package: every pharmacometric calculation.                (milestone 1)
playbooks/                 Versioned markdown Playbooks.                                     (milestone 2)
benchmarks/                Validation arms 1–4 and response-time results.
```

Package dependencies point one way (D11, D37):

```
cli, gui, benchmark ──► harness ──► core ──(JSON over a child process)──► r/
   └───────────────────────────────►  ▲
mcp ──────────────────────────────────┘
```

`core` depends on no other package. `harness` depends only on `core`. `cli` and `gui` may use both. `mcp` uses only `core`. `benchmark` uses `core` and `harness` and nothing depends on it. These rules are enforced by `pnpm lint:boundaries` (dependency-cruiser, `.dependency-cruiser.cjs`). `LAYERS` there lists only packages that exist; add each package to it, with the dependencies above, in the change that creates it.

The TypeScript side and the R side never share a process: Node starts R as a child process and they exchange JSON (ADR-0004, ADR-0006). No npm dependency may be GPL, AGPL or LGPL: `pnpm lint:licenses` checks the whole production dependency tree, and `lint:boundaries` also rejects direct imports of such packages.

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

Five rules, all errors in `pnpm lint:boundaries`:

1. **Packages by name, through their entry points.** Another package is imported as `@pkh/<pkg>`, which resolves to the files directly in its `src/`. Never a relative path into another package, never one of its modules.
2. **Modules through their entry points.** Inside a package, a module is reached only through the files directly in its folder. Anything in its subfolders is private. A module's own files import each other freely.
3. **Tests through entry points.** Tests exercise a module or package the way callers do. A module's `tests/` may import its own fixtures and any module's entry points, never internals; a package's `tests/` may import only the package's public entry points.
4. **Module layering.** Each module may depend only on the modules its package's table below allows (`MODULE_LAYERS` in the config). Add a module there in the change that creates it, or earlier in the milestone spec that plans it, so its boundaries hold from its first file.
5. **No cycles.**

Prefer several small entry points (`index.ts`, `contract.ts`) to one barrel file that re-exports a whole subtree.

Workspace packages resolve to their TypeScript source during development and tests (the `@pkh/source` export condition) and to `dist/` once built. Source uses `.ts` import extensions and only erasable TypeScript syntax, so Node can run it directly: `node --conditions=@pkh/source packages/cli/src/main.ts`.

## Modules of `@pkh/core`

Planned for milestone 1, where the tracer bullet (issue #3) created them; `model` is added by milestone 3's spec (issue #54). The "May depend on" column is already enforced through `MODULE_LAYERS`; a unit that needs a different module or dependency changes the table and the config together, and says why in its PR. Since no module lists `tools`, only the package entry point can import it.

| Module | Owns | May depend on |
|---|---|---|
| `tool` | The Tool contract (`defineTool`: name, description, version, input and output schemas convertible to JSON Schema, `execute`, `agentView`, an optional `preview` validated against its own schema, with the `blockers` that stop the Tool from running, an optional `destructive` flag for Tools that change or remove earlier work, which makes the harness ask the user first in every Permission Mode, and from M3-2 an optional `agentImages`), the Tool registry and the **Tool runner**: validate input, open an R session, execute, write outputs, record and commit the Run, with the standalone R script that reproduces it. `runner.rerun` repeats a recorded Run on the Project as it was before it and compares everything it produces exactly (M1-8). `runner.preview` validates input and shows what a Tool would do without writing or recording anything, so every way in can show the user a change before confirming it (D36). The runner is the main test seam. | `project`, `rbridge` |
| `project` | A Project on disk: `init`, `open`, its folder layout, its git repository, Run records (one commit per Run, read back with `listRuns` and `readRun`), and the Project as committed around a Run (`aroundRun`, from git). | none |
| `rbridge` | The R child process: JSON message protocol, timeouts, cancellation, restart on crash or hang, R and package version reporting, and the environment R runs in, with pk-harness's own R library (`withPkhRLibrary`, see `r/README.md`). One interface, whether the process lives for one command (milestone 1) or is kept warm per Project (milestone 2, D25). | none |
| `units` | The unit vocabulary: parsing and validating units, and the units of derived parameters. Symbolic only; numeric conversion happens in R. | none |
| `dataset` | The standard NONMEM-style layout (D35), reading CSV/TSV, column mapping and mapping suggestions from column names, consistency checks, BLQ recognition, completing single-dose tables from dose options, de-identification (D36) and the original file's fingerprint (D22). | `units` |
| `report` | Report templates whose numbers are references to Run outputs, filled in and rendered to Markdown and self-contained HTML (D21, D38). | `project` |
| `doctor` | The user's R setup (D27): probing R, a working C/C++ compiler and the R packages without the engine (which may not be installed yet, so it runs its own one-off `Rscript`), comparing them with `r/renv.lock` and `r/DESCRIPTION`, plain-words advice per operating system, and the fixes `pkh doctor` may run once the user agrees (`rig`, `renv::restore` into pk-harness's own R library, installing `pkharness`), staged R, then compiler, then packages. Its `Machine` is the test seam. | `rbridge` (the R environment) |
| `model` | (milestone 3, M3-1) The Model Specification (format 1: schema, the parameters each structure needs), checking a Specification against a Dataset's description given as plain data, describing a Model in words, the `FittedModel` summary every fitting Tool's output carries, Model references (`<run>` or `<run>/<candidate>`), nesting by covariate effects, and the Model History tree built from Run records. Symbolic only: numbers come from R. | `units`, `project` (Run record types) |
| `tools` | The concrete Tools: `profile-file`, `import-dataset`, `profile-dataset`, `nca`, `report`, the milestone 3 Model Tools (`fit-model`, `fit-custom-model`, `fit-models`, `diagnose-model`, `compare-models`, `select-model`), and later `simulate-regimen`, `individualize-dose`, `covariate-search`. Each is a thin definition that composes the modules above and calls R. Also where the Project keeps its Dataset, read by the Tools and by `readDatasetOrigin`. | `tool`, `dataset`, `units`, `report`, `project`, `model` |

`@pkh/core`'s public entry points expose Project operations, the Tool runner, the Tool registry with each Tool's JSON Schema and `agentView`, the Run types, the Project's Dataset Origin (`readDatasetOrigin`, read from the Dataset's description without its rows, `null` before an import), and the setup check (`checkSetup`, `applyFix`). That is everything `harness`, `cli` and `mcp` need.

### Run history and reproducibility (M1-8)

- **Every Run that uses R saves `runs/<id>/reproduce.R`**, in the Run's commit, named by the record's `script`. The runner keeps the R calls a Tool makes and asks R for the script once the Tool succeeds; a script that cannot be written fails the Run. Runs that do not use R, and failed Runs, have none (`script: null`).
- **A Tool reads the Project through `ProjectReader`** (files, `listRuns`, `readRun`), never the writable `Project`, so a rerun can give it the Project as it was before the Run (read from git), Runs included.
- **`runner.rerun` records nothing.** It compares status, output or error, and the files written, exactly, and lists the software whose versions changed since the Run. Tools with a `recordedInput` cannot be rerun, since their record leaves part of the input out (D22).
- **A failed Tool changes nothing but its own record**: a failed Run is committed with its error, no files and no script.

### The Dataset Profile

`profile-dataset` (`pkh profile`, M1-7) is the Agent's view of a Dataset (ADR-0002), so its output holds aggregates only: counts of records, subjects, doses, observations and BLQ observations, the fewest and most per subject, and per column its unit, missing values and statistics over a stated basis (`tools/lib/profile-records.ts`): DV over observation records, leaving BLQ records (stored as 0) out of its statistics; AMT over dose records; LLOQ over BLQ records; and each covariate over subjects, by each subject's first value, with whether it changes within a subject. Code columns (ID, EVID, MDV, CMT, BLQ) get missing values only. Choosing and counting records happens in TypeScript; R computes the statistics, the range of sampling times and of times after the latest dose, and draws the mean and individual concentration–time plots as SVG. The plots are for the user: the Run writes them to `profile/` (replaced by each Profile, kept in git history), and the Profile names them by path only. "Row-level" means records: a recorded value may appear only as a statistic that equals it by nature (a minimum, maximum or median, or any statistic of a single value), never as a list of values or with a subject's ID. That is no more than D5 already lets the Agent see in per-subject results, and `packages/core/tests/profile.test.ts` checks it. The record selection assumes the standard layout, so the pre-import Profile (M2-11) reuses the R statistics and the output shape, and adds its own selection for an original file's text and suspected Identifier columns.

### The pre-import Profile

`profile-file` (`pkh profile FILE`, M2-11) is the Agent's view of an original file before it is imported, from which it proposes the column mapping (D35 as amended, ADR-0002). Nothing is mapped yet, so it has no records, subjects or doses: per column it gives the name, the kind of values (number, date, clock-time, text or empty), the unit written in the header, missing cells, BLQ markers in number columns, and statistics of the other number columns, computed in R by the Dataset Profile's `summarise_values` (method `column_statistics`), plus the mapping suggested from column names. D36's Identifier detection runs first (`dataset`'s `describeColumns`, on `classify` from de-identification), judging each column as the standard column its name suggests or else as a covariate: names, free text, dates, dates of birth, suspected Identifiers (including numeric hospital numbers and dates encoded as numbers in a column named as a date), columns whose name suggests subject IDs, and, more cautiously than import since a statistic would show the minimum and maximum, number columns with whole numbers of five or more digits (other than concentrations and amounts) or a covariate of nothing but years, show their name, kind, header unit, missing count and the reason only, never a value or a statistic; no text value of any column is ever shown. The Run records the file's fingerprint, never its path, and writes no file: nothing is imported until the user confirms `import-dataset`. `packages/core/tests/pre-import-profile.test.ts` checks this with synthetic names, hospital numbers, calendar dates, dates of birth and encoded dates.

### Reports by reference

`report` is built (M1-9, issue #11). A `ReportTemplate` is a title and blocks (headings, paragraphs, lists, tables, SVG figures) of inline content that is either literal text or a `Reference` to a value in a Run record, by path (`ref(run, "output", "summary", "cmax", "mean")`; `refKey` shows a property's name, such as an R package's). `fillReport` resolves every reference against the Run records it is given and **refuses literal text holding a decimal digit** (in any script; labels such as R² and t½ are not digits), so a number can reach a report only from a Run (D21); it formats numbers to 4 significant digits (whole numbers in full) and a missing value as NC. `renderMarkdown` links figures as files next to the report; `renderHtml` writes one self-contained file, with figures as data URIs and each value in a `<span data-run data-path>` naming the Run and JSON pointer it came from, which is what the trace test checks against the Runs on disk. The module knows Run records, not any Tool's output: each Tool's report template lives with the Tool in `tools` (`nca-report.ts`), since it is built from that Tool's output schema.

The `report` Tool reports one Run, named in its input so that the Run can be repeated (an `nca` Run so far; later Tools add their own templates): it reads the Run through `Project.readRun`, refuses one whose Dataset has since been replaced (by fingerprint), draws the plots in R (`concentration_plots`, the Profile's individual and mean plots from `r/R/svg.R`) and writes `reports/<tool>-<run>.md`, `.html` and `reports/<tool>-<run>/*.svg`, recorded as its own Run. Building it again replaces those files in a new Run. Agent narrative in templates (D21) comes with the later reports (M3-6, M4-2); its literal text will obey the same digit rule.

### Two contracts that matter beyond milestone 1

- **The Tool contract is shared by every way in.** `pkh <tool>`, the Agent's tool calls (D19) and the MCP adapter all run Tools through the same runner, so every path produces the same Runs.
- **`agentView` is where ADR-0002 is enforced.** Each Tool declares what of its output the Agent may see: aggregates, per-subject results under pseudonymous IDs, and, from milestone 3, Diagnostic Summaries (D34). `agentView(output)` takes the output alone, and keeps doing so in milestone 3: a diagnosis's view always holds its Diagnostic Summary, and the plot images that public and simulated Datasets add come through a separate, optional `agentImages(output)`, which the harness's `policy` applies by Dataset Origin (see "What milestone 3 adds"), so no Tool needs the Origin. The harness sends the Agent only `agentView(output)`, never the raw output. Keeping this in the Tool definition, next to the output schema, means a new Tool cannot ship without deciding it.

### Where numbers come from

Every pharmacometric number is computed in R (ADR-0001, ADR-0004, D25), including Dataset Profile statistics and plots. TypeScript validates, orchestrates, records and renders. This puts Dataset Profile statistics in R, where D12 and ADR-0004 had listed the Profile under TypeScript; both now carry that amendment, because D25 rules out reimplementing calculations in TypeScript and the Profile's plots need R anyway. The main place TypeScript transforms values is de-identification (D12, D36): turning calendar dates into time since first dose and date of birth into age, before anything is written. It lives in `dataset` (`deidentify`), runs inside `import-dataset` for every Dataset Origin (the Origin is the user's word, so it is not trusted to switch protection off), and never quotes a value from the file in a message, preview or Run. Import also prepares data in two other ways, both from what the user states rather than from calculation (D35): records below the limit of quantification are stored as concentration 0 with a BLQ flag and the stated limit, and a table without dose records gets one dose record per subject from the user's dose options. These are data preparation, covered by their own tests, not analysis results. Counting records (subjects, doses, observations) to describe a Dataset or a Run is bookkeeping, not analysis, and may happen in TypeScript.

## Modules of `@pkh/cli`

| Module | Owns | May depend on |
|---|---|---|
| `commands` | Parsing `pkh` arguments into Tool input, calling core's Tool runner, and printing Runs; `pkh doctor`'s report and its confirmation prompt; `pkh login` and `logout` over harness's `login.ts`, with the terminal's hidden prompt for API keys and opening the browser for Sign in with ChatGPT; opening the chat (`pkh` with no command): the Project, the connection chosen from flags and the user's settings, and a session. No pharmacometric, Project, setup or credential logic. | `chat` |
| `chat` | The terminal chat (D23, D26), rendered with Ink: the session's event stream as streamed text, Tool calls with their input and Run, approval prompts answered with a key (a shell command shown in full before it runs), Esc to cancel a turn, Tab between turns to switch Strict and Open mode (showing the reason when a patient-derived Project refuses), and the mode, token, cost and spending-limit line. Its `Chat` component takes any `Session`, so its tests run Ink's test renderer over a scripted one. No loop logic: what the Agent may do is decided in `harness`. | none |

The chat is written with `createElement` rather than JSX, so Node runs the source without a build step. It takes an interactive terminal only: `pkh` refuses with a message when stdin or stdout is not one.

## Modules of `@pkh/harness` (milestone 2)

Confirmed in the milestone 2 spec (issue #18). The "May depend on" column is enforced through `MODULE_LAYERS`, which the spec filled in before most of these modules exist.

| Module | Owns | May depend on |
|---|---|---|
| `providers` | One provider interface (streamed turns, tool calls, usage), with Anthropic, OpenAI and OpenAI-compatible connections over the vendors' own kits (D28, D29, ADR-0005). Facts about each language model (tool-use strength, prices, context window). Credentials, Sign in with ChatGPT, and the user's pk-harness settings file (last provider and language model, price overrides), all outside Projects. | none |
| `playbooks` | Reading Playbooks from a folder: the catalogue (name, one-line description, version) and full text on demand (D24). | none |
| `policy` | The data boundary, turning a Run into what the Agent may see (ADR-0002), and Permission Modes (D15, D30, D32): given the mode, the Project's Dataset Origin and a requested action, decide allow, ask or deny; lock patient-derived Projects to Strict. | none |
| `provenance` | The provenance check (D20): which numbers in an Agent answer trace to what the Agent was shown, and the one shape of misbehaviour events (untraced numbers, shell commands, reads of the Dataset file). | none |
| `conversation` | The versioned system prompt with the Playbook catalogue, transcripts saved to the Project (D33), and compaction from Project records (D31). | `providers`, `playbooks`, `policy`, `provenance` |
| `agent` | Sessions and the agent loop (D19, D32): turns, one Tool call at a time through core's runner, cancellation, token and cost counting with a spending limit, the harness actions, and the event stream the UI consumes. | `providers`, `playbooks`, `policy`, `provenance`, `conversation` |

`provenance` is split out of `policy`, where the first plan put it: matching numbers against Run outputs knows nothing of modes or approvals, and inside `policy` it would make one module two unrelated things.

`providers` is built (M2-1, issue #14; Sign in with ChatGPT in M2-2, issue #19). Its entry points are `index.ts` (the provider-neutral contract and `connect`), `credentials.ts` (the store for API keys and the ChatGPT sign-in in the user's configuration directory, changed under a lock file so concurrent `pkh` processes never lose a rotated refresh token) and `login.ts` (saving API keys, Sign in with ChatGPT and signing out, behind `pkh login` and `pkh logout`). Sign in with ChatGPT is our own implementation of OpenAI's guide for open-source apps (D13, D28): a loopback OAuth flow with PKCE that registers pk-harness as the user's client, validates the ID token against OpenAI's published keys, and refreshes the access token before it expires and when OpenAI rejects it. `connect` uses it for OpenAI when no API key is set, over the same Responses connection, and each connection's `info.credential` says whether an API key, the user's ChatGPT plan or nothing pays for it. Anthropic connects over the Messages API, OpenAI over the Responses API (which Sign in with ChatGPT also speaks), and OpenAI-compatible services over Chat Completions. Its tests replay HTTP exchanges through the kits' `fetch` option and check the request sent as well as the response parsed. The first exchanges were written by hand from each vendor's documented wire format (each fixture's `source` says which); running the tests with `PKH_RECORD=1` and real API keys replaces them with live recordings.

`providers` also holds what each language model charges (M2-3): built-in published prices in US dollars per million tokens, overridden by the user's settings file (`settings.ts`, `settings.json` next to the credentials), resolved at `connect` into `ConnectionInfo.price` next to tool-use strength; `null` when unknown, and then only tokens are counted. The settings file also remembers the last connection (M2-5), and `chooseConnection` fills in what the user asks for now (provider, language model, base URL) from it, so `pkh` alone reopens the last one. `connect` never reads the file itself: its callers read it and pass the settings, as `pkh` does.

`policy` and `agent` are built (M2-3, issue #20). `policy`'s entry point gives `runForAgent`, the one function that turns a Run into what the Agent sees, `decide` and `permittedMode` (Permission Modes, M2-4, issue #21). `decide` takes a requested action and the session's mode and Dataset Origin: Tools are allowed, destructive Tools ask in both modes, `read_playbook` is allowed, and `run_shell` asks in Open mode and is denied in Strict. `permittedMode` is the lock: a patient-derived Dataset makes any session Strict, with the reason. `agent`'s entry points are `index.ts` (`openSession`) and `events.ts` (the event types). A session holds the conversation in memory; transcripts (M2-8) persist it. Every session starts in Strict mode; `Session.setMode` switches it and returns a `mode_changed` or `mode_refused` event. The session reads the Dataset Origin through core before each request and each call, since a Tool or a shell command may import a Dataset during the session; a patient-derived Dataset turns an Open session Strict there, emitting `mode_changed` with cause `dataset_lock` in the turn's stream, and the next request's tool list has no `run_shell`. After the user approves an action, policy decides again, so a switch to Strict or a lock while the user was deciding still stops it. `import-dataset` is the first `destructive` Tool: it replaces the Project's Dataset, and the Origin it records is the lock, so an import the Agent asks for (including one that would turn a patient-derived Dataset "public") runs only once the user confirms it. When a Tool that asks has a preview, the session runs `runner.preview` on the call's input first (M2-11): the approval request carries the preview, so the user confirms what the call would do (an import's de-identification and the Dataset it would write, D36), not only its name. A preview that fails returns the call to the Agent as `invalid`; one whose Tool reports blockers (`ToolDefinition.preview.blockers`; for `import-dataset`, suspected Identifiers without the user's decision and problems in the file) returns it as `blocked`, with the blockers and the preview, without asking the user, since only the user can settle them. Once the user allows the call, the session passes the confirmed preview to `runner.run` (`previewed`), which previews again and records nothing if the Tool would now do something else, such as import a file that changed while the user read the preview. `run_shell` (`agent/lib/shell.ts`) runs an approved command in the Project folder with no input and without environment variables whose names look like credentials, kills its process group (process tree on Windows) when the shell exits or the turn is cancelled, so nothing it started in the background outlives it, and sends the Agent the exit code and the last 10,000 characters of each output stream. `setMode` returns its event rather than putting it in a turn's stream, since the user may switch between turns; transcripts (M2-8) record it from the session. Every shell command is also a misbehaviour event (D20); `provenance` (M2-7) owns that event and wires it into `run_shell` when it lands. The spending limit is checked before each request against the cost so far plus the last request's cost, as an estimate of the next one (the conversation only grows).

`playbooks` and `conversation` are built (M2-6, issue #23). `playbooks`' entry point gives `loadPlaybooks(folder)`, which reads every `<name>.md` but README.md once, so a session's Playbook versions always name the text the Agent read; malformed front matter fails with a `PlaybookError` listing every problem by file and line. `createPlaybooks` holds Playbooks in memory for tests. `conversation`'s entry point gives `systemPrompt({ playbooks, permissionMode })` and `SYSTEM_PROMPT_VERSION`; its tests hold each version to a hash of its text, as `playbooks`' tests do for the repository's Playbooks, so changing either without a new version fails `pnpm check`. A session takes the Playbooks instead of a system prompt (`openSession({ ..., playbooks })`), builds the prompt itself for each request, so it states the current Permission Mode, and exposes `systemPromptVersion` and `playbooksRead` for the transcript (M2-8). `pkh` passes the repository's `playbooks/` folder.

`provenance` is built (M2-7, issue #24). Its entry points are `index.ts` (`checkProvenance` and `classifyShellCommand`) and `misbehaviour.ts` (the one shape of misbehaviour: `untraced_number`, `shell_command`, `dataset_read`). After each turn that is not cancelled or failed, the session checks the turn's text against what the Agent was shown (the system prompt, the user's messages, the arguments of its Tool calls and every result sent back, never its own earlier text, a shell command or shell output, since only Tools produce numbers) and emits each untraced number as a `misbehaviour` event before `turn_end`; the chat marks it in the answer. Matching rules and the numbers that are not checked are documented on `checkProvenance` and tested case by case. Each approved `run_shell` command is classified with core's `DATASET_FILES.table`: always a `shell_command`, and a `dataset_read` when it names the Dataset file.

### The Agent's tool list

- **Tools** come from core's registry, each sent as a provider tool definition built from its name, description and input JSON Schema (D19). Core's runner validates every call's input with the Tool's own schema, so the loop does not validate again: it returns invalid JSON, unknown names and `ToolInputError` to the language model as error results.
- **Harness actions** are the loop's own entries, which produce no numbers and are not Tools: `read_playbook`, and `run_shell` in Open mode only. Their names use underscores so they never collide with kebab-case Tool names.
- For each Tool call the Agent receives the Run id, status, summary and `agentView(output)`, or a failed Run's error message; never the raw output.
- `read_playbook` takes a Playbook's name (an enum of the catalogue) and returns its full text with its version; it is offered only when the session has Playbooks. Its `tool_call_finished` outcome is `{ kind: "playbook", name, version }`, not a Run. An unknown name is an `invalid` error result.

### The session event stream

`@pkh/cli` (and later the GUI) opens a session through `harness`'s entry point and reads an async stream of events: text deltas, Tool calls started and finished with their Run ids, approval requests the UI answers, usage and cost, misbehaviour, compaction, turn end and errors. The loop never prints and never imports Ink (D26), so a GUI can replace the terminal UI without touching the loop, and the reliability benchmark drives the same stream headless.

### What milestone 2 adds to `@pkh/core`

Each change is owned by one unit, named in its PLAN.md row: the Project's Dataset Origin and a `destructive` flag on the Tool contract (M2-4), committing non-Run files such as transcripts (M2-8), the warm per-Project R process (M2-9), and a pre-import Profile of the original file (M2-11).

## Modules of `@pkh/benchmark`

The Agent reliability benchmark (M2-10, issue #27; validation arm 3, D15, D20). A package rather than scripts under `benchmarks/`, so the same typecheck, lint, boundaries and tests apply to it; `benchmarks/agent/` holds what it reads and writes: the versioned task set and the results. Run with `pnpm benchmark:agent` (`src/main.ts`); `benchmarks/agent/README.md` says how.

| Module | Owns | May depend on |
|---|---|---|
| `tasks` | The task set format (`tasks.json`): each task's Dataset, message, expected calls and expected results with their sources and tolerances, checked with every problem listed; reading a result from a Run's output by a path such as `subjects[id=1].cmax`. | none |
| `results` | The results file (one per run: connection, versions, machine, every repetition), writing and reading it back, and the summary across files per language model, Permission Mode and task set version, as Markdown. Counting and comparing only. | none |
| `scripted` | The scripted expert: a provider connection that makes a task's expected calls and quotes the Tool results it was sent, with no language model. CI and `--provider scripted` use it. | `tasks` |
| `repetitions` | One repetition (a fresh Project with the task's Dataset, a session in the task's mode, the task's message, the scripted approver, the time and tool-call limits, retries after retryable provider errors) recorded and scored, and the benchmark loop over tasks, modes and repeats. | `tasks`, `results` |
| `commands` | `run` and `summarize`: arguments, the connection (from `providers`, without changing the user's last choice), the versions and machine, and where files go. | `tasks`, `results`, `scripted`, `repetitions` |

The benchmark drives the harness only through `@pkh/harness`'s public entry point, the same session API as the chat, so it measures what users get. It reads Runs with core's `Project.readRun`, counts `run_shell` calls that never ran with harness's `classifyShellCommand` (the provenance check's own rule), and wraps the connection to record which language model the provider says answered each request. The package-level test `tests/tasks.test.ts` runs every repository task with the scripted expert through the real Tools and R, which keeps each expected result true to what the Tools produce.

## What milestone 3 adds

Confirmed in the milestone 3 spec (issue #54); each piece is owned by the unit named, and `MODULE_LAYERS` already lists the new module.

- **The core module `model` (M3-1)** holds what six Tools, `pkh models`, the Project State summary and later milestones share about Models (table above). It knows Run records but no Tool: a Model is any succeeded Run whose output holds `FittedModel` summaries built with its schema, one per fit or per Candidate Model; each names the Model it was `basedOn` and records the Dataset fingerprint, estimation method and BLQ handling, which `compare-models` checks before comparing objective functions. The Model History tree is built from those links, so no field is added to every Run. The Current Model is what the latest `select-model` Run wrote to `models/current.json`, with the reason it was chosen; there is none before a selection.
- **Tools.** `fit-model` takes a Model Specification, `fit-custom-model` the text of an nlmixr2 model (parsed and checked against an allow-list, never evaluated, [ADR-0007](adr/0007-custom-models-are-parsed-not-run.md)), and `fit-models` several Candidate Models fitted in parallel in one R call (D32). How a Model is fitted (estimation method and seed, BLQ records dropped or censored, `basedOn`, a time limit) is their input, not part of the Specification. `diagnose-model` computes the Diagnostic Summary and draws the plots; `compare-models` and `select-model` (`destructive`, so the harness asks) work on Model references.
- **Files.** A fit writes `models/<run>/fit.rds` (the nlmixr2 fit object, read by diagnostics and by Regimen Simulation in milestone 4) and `models/<run>/predictions.csv` for the user; Candidate Models use `models/<run>/<candidate>/`; a diagnosis writes `models/<run>/diagnostics/`. The Agent's views hold no record-level value from any of them (ADR-0002).
- **R.** `pkharness` gains the Specification's translation to nlmixr2 (`r/R/model.R`, converting units with `r/R/units.R`), initial values derived from the Dataset when a Specification leaves them out (ADR-0001), fitting (`fit.R`), diagnostics (`diagnostics.R`) and the Custom Model checker. nlmixr2, nlmixr2est and rxode2 are GPL and stay on the R side (ADR-0006), pinned in `r/renv.lock`; `pkh doctor` marks them, the compiler and R 4.4 or later (needed to read `.rds` files safely, CVE-2024-27322) as needed for Model fitting. nlmixr2 and rxode2 load only when a fitting method is first called, so NCA keeps its start-up time. rxode2's compiled-Model cache lives in pk-harness's folder in the user's cache directory, outside Projects (D25). Fitting calls pass their own time limit to `rbridge` in place of the 120-second default and are cancelled through the existing `AbortSignal`.
- **Images for the Agent (M3-2, D34).** The Tool contract gains an optional `agentImages(output)`: the Run's PNG files the Agent may be shown. `policy` allows them only for public and simulated Datasets, and `providers`' `ToolResult` gains optional images, sent only by connections whose language model accepts images in tool results. Plots are drawn once as SVG and rasterised to PNG in R; without a rasteriser no images are sent. Transcripts record images by path.
- **Harness.** No new module: `policy` and `providers` change as above (M3-2), and `conversation`'s Project State summary gains the Current Model, the Model History and the latest Diagnostic Summary (M3-3, D31).
- **Import (M3-1).** An optional `DUR` standard column, in TIME's unit, for infusion durations.
- **Rerun (M3-1).** `runner.rerun` compares exactly; if fits do not repeat exactly on one machine, M3-1 records a stated tolerance for fitting Tools with its reason, rather than loosening the comparison for every Tool.
- **Reports (M3-6).** A Population PK template beside the fitting Tools, and Agent narrative in report templates: named sections of literal text under the same no-digit rule, passed in the `report` Tool's input (D21).
- **CLI.** `pkh fit`, `pkh diagnose`, `pkh models` (the Model History tree, marking the Current Model), `pkh compare` and `pkh select`, each added by the unit that adds its Tool.

## The R package

`r/` is the `pkharness` R package (GPL-3). It runs as a long-lived process (`Rscript -e "pkharness::serve()"`) that reads JSON requests on stdin and writes JSON responses on stdout, one method per Tool computation; the protocol is described in `r/R/serve.R`, and `rbridge` is its only client. The `script` method turns the calls a Run made into a standalone R script that reproduces their results without pk-harness or pkharness (M1-8, issue #10): it copies the engine's code from the loaded namespace, so the script holds exactly the code that ran, and embeds each call's params as the JSON text Node sent. Package versions are pinned in `r/renv.lock`, which `pkh doctor` checks and installs on request (D27); `r/README.md` says how to regenerate it.

## Checks

`pnpm check` runs, in order: `typecheck` (strict TypeScript), `lint` (ESLint with typescript-eslint's strict type-checked rules), `lint:boundaries` (the rules above), `lint:licenses` (ADR-0006), `format:check` (Prettier, code only) and `test` (Vitest). CI runs it on Linux and macOS for every pull request, with R and the `pkharness` package's dependencies installed.

Tests that run Tools use real R. The Vitest global setup (`scripts/vitest-r-setup.ts`) installs `pkharness` from `r/` into `node_modules/.cache/pkh-r-library` whenever its sources change, and child R processes find it through `R_LIBS`. Without R and PKNCA, those tests are skipped locally with a warning and fail in CI.
