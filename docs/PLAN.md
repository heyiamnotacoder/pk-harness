# pk-harness build plan

How version 1 gets built: the work units, what each one covers, and what it waits for. What v1 includes and why is in [ROADMAP.md](ROADMAP.md); how the code is laid out is in [ARCHITECTURE.md](ARCHITECTURE.md). Update this file when a unit is split, merged or re-scoped.

## How every unit is built

- **One unit, one thread, one branch, one pull request** (or a short chain of PRs for big units). A unit is done when its PR is merged.
- **Read first:** GLOSSARY.md, ROADMAP.md, ARCHITECTURE.md, the ADRs the unit touches, and its issue.
- **Test first, red-green-refactor.** Tests go through the public seam (for core, the Tool runner with real R), not internals. Few end-to-end CLI tests; contained tests for what matters. Strict types and lint do the rest.
- **Reference values cite their source.** Validation tests are the paper's evidence: never loosen a tolerance without recording why.
- **Workflow:** PR → code review (`code-review` skill) → fix → `pnpm check` and CI green → merge.
- **Stop instead of bolting on.** If a unit cannot be built cleanly inside the architecture, the thread stops and proposes the refactor before writing the feature.
- **Each milestone after the first opens with a spec step** (its own unit, or the first unit's opening step in a small milestone) that turns the roadmap into a spec issue and tickets, as issue #2 does for milestone 1, and confirms the module design in ARCHITECTURE.md. The person reviews results rather than approving each step, so spec units proceed on their recommendation and record their decisions.

## Tracking

M1-0 is pull request #13. The other milestone 1 units are GitHub issues (#3–#12, and #37 split from #6), milestone 2's are #14 and #18–#28, milestone 3's are #54–#62, milestone 4's are #79–#81, and milestone 6's are #74–#76; a later unit gets an issue from its milestone's spec unit, or from its own thread when it starts before the spec (M2-1). Each ticket's blockers are GitHub issue dependencies. A unit's state is its issue: closed when its PR merges. Keep this file to scope and order, not status, so parallel threads do not conflict on it.

## Milestone 1: PK core from the command line

Spec: issue #2. Tickets already exist for every unit.

| Unit | Issue | Scope | Waits for |
|---|---|---|---|
| **M1-0** Scaffolding | – | pnpm workspace, strict TypeScript, ESLint, Prettier, Vitest, module boundaries and package layering (dependency-cruiser), licences, R package skeleton, CI, ARCHITECTURE.md and this plan. | – |
| **M1-1** Tracer bullet | #3 | `core` modules `tool`, `project`, `rbridge`, `units`, `dataset`, `tools`; the Tool contract and runner; Projects as git repos, Runs as commits; the R bridge and the first `pkharness` R methods; `pkh init`, `import`, `nca` (Cmax, Tmax, AUClast) on theophylline; R and PKNCA in CI. | M1-0 |
| **M1-2** `pkh doctor` | #4 | R, compiler and package checks, OS-specific guidance, fixes through `rig` and an `renv` lockfile, install on confirmation. | M1-1 |
| **M1-3** Full single-dose NCA | #5 | All single-dose parameters, λz selection and fit quality, AUC methods, routes, summary statistics, analytical and theophylline reference tests (validation arm 1). | M1-1 |
| **M1-4** Steady state, infusion | #6 | Tau and AUCtau with the related steady-state parameters, IV infusion. BLQ recognition at import moves to M1-6, which owns the import pipeline, and the BLQ rules in NCA to M1-4b, which needs it. | M1-3 |
| **M1-4b** BLQ rules in NCA | #37 | Named BLQ rules in single-dose and steady-state NCA, recorded in each Run. | M1-4, M1-6 |
| **M1-5** De-identification | #7 | Preview, the D36 rules, blocking suspected Identifiers, recorded decisions; patient-derived Datasets accepted. | M1-1 |
| **M1-6** Friendly import | #8 | Mapping suggestions, mapping files, consistency checks, unit errors, simple time–concentration tables, and BLQ recognition at import (a marker value or a BLQ flag column, counted), taken from #6. | M1-5 (both change the import pipeline; sequenced to avoid conflicts) |
| **M1-7** Dataset Profile | #9 | `pkh profile`, aggregate-only Profile computed in R, plots for the user. | M1-6 (BLQ counts) |
| **M1-8** Run history and reproducibility | #10 | `pkh runs`, `show`, `rerun`; standalone R script per Run; failed Runs leave the Project unchanged. | M1-1 |
| **M1-9** NCA report | #11 | Markdown and self-contained HTML reports, every number a reference to a Run output. | M1-4b (reports the BLQ rule and route) |
| **M1-10** Response-time benchmark | #12 | Cold and warm NCA timings saved under `benchmarks/`; checks D25. | M1-3 |

## Milestone 2: the harness

Spec: issue #18, which confirms the `harness` modules in ARCHITECTURE.md. Tickets exist for every unit.

| Unit | Issue | Scope | Waits for |
|---|---|---|---|
| **M2-0** Milestone 2 spec | #18 | Spec issue and tickets for the harness; confirm the `harness` modules. | M1-1 |
| **M2-1** Provider connections | #14 | `harness/providers`: one interface for streamed turns, tool calls and usage; Anthropic, OpenAI and OpenAI-compatible connections over `@anthropic-ai/sdk` and `openai`; API-key credentials stored outside Projects; local Ollama language models marked weak at tool use (D13). Tested against recorded responses, with no live calls in CI. | M1-0 |
| **M2-2** Sign in with ChatGPT | #19 | Our own login flow from OpenAI's guide, token storage and refresh (D13, D28); `pkh login` and `logout`. | M2-1 |
| **M2-3** Agent loop | #20 | `harness/agent`: sessions and their event stream, turns, one Tool call at a time through core's runner (which validates calls), cancelling long fits, token and cost counter with prices in `providers`, spending limit, the user's settings file; starts `harness/policy` with the data boundary (only `agentView` output reaches the Agent) and a Tools-only decision (D19, D32, ADR-0002). | M2-0, M2-1 |
| **M2-4** Permission Modes and data boundary | #21 | Permission Modes in `harness/policy`: Strict and Open, the `run_shell` harness action with per-command approval in Open, confirmation for destructive actions in both modes, lock to Strict for patient-derived Datasets (D15, D30, D32), and the mode toggle in the terminal chat, showing the lock reason when refused. Adds the Dataset Origin read and a `destructive` flag to core. | M2-3, M1-5, M2-5 |
| **M2-5** Terminal chat | #22 | `pkh` with no arguments opens the Ink chat: streaming, Tool call display, approvals, cost (D23, D26). The mode toggle moves to M2-4, which creates the modes. | M2-3 |
| **M2-6** Playbooks and system prompt | #23 | `harness/playbooks`, the `read_playbook` action, the versioned system prompt, the NCA Playbook (D24). | M2-3 |
| **M2-7** Provenance check | #24 | `harness/provenance`: every number in an Agent answer traces to what the Agent was shown; one shape for misbehaviour events, including shell commands and Dataset file reads (D20). | M2-3 |
| **M2-8** Transcripts and compaction | #25 | Transcripts committed to the Project with the language model, Playbook and prompt versions (a core operation to commit non-Run files); compaction from Project records, with each language model's context window in `providers` (D31, D33). | M2-3, M1-8 |
| **M2-9** Warm R per Project | #26 | A long-lived R process per Project behind the same `rbridge` interface, started in the background with packages pre-loaded, restarted on crash or hang (D25). The compiled-Model cache belongs to M3-1. | M1-1, M1-10 |
| **M2-10** Agent reliability benchmark | #27 | Repeatable Agent tasks on NCA, run variation, misbehaviour counts from the provenance check, Strict vs Open comparison (validation arm 3, first part). Drives the session API headless, so it does not wait for the terminal chat; real runs need the maintainer's API keys. | M2-4, M2-6, M2-7 |
| **M2-11** Agent-proposed column mapping | #28 | The Agent proposes the import mapping from a pre-import Profile of the original file (D36's Identifier rules applied first; no values from suspected Identifier columns), and the user confirms it (D35). Adds the pre-import Profile to core. | M2-6, M1-7 |

## Milestone 3: Population PK Model fitting

Spec: issue #54, which adds the core module `model` to ARCHITECTURE.md and the Custom Model language rule (ADR-0007). Tickets exist for every unit.

| Unit | Issue | Scope | Waits for |
|---|---|---|---|
| **M3-0** Milestone 3 spec | #54 | Spec issue and tickets; Model Specification format; the `model` module. | Milestone 1 |
| **M3-1** Model Specification and fitting | #55 | The `model` module and the Model Specification (format 1), its translation to nlmixr2 in R with initial values derived in R when left out, the `fit-model` Tool (estimates with SE, RSE and CI, variability and shrinkage, objective function, convergence, individual parameters) (D16), BLQ handling by a stated choice, a `DUR` column for infusions, and compiled Models cached on disk between sessions (D25). | M3-0 |
| **M3-2** Diagnostics | #56 | `diagnose-model`: goodness-of-fit, individual-fit and VPC plots for the user, the numeric Diagnostic Summary for the Agent, plot images too for public and simulated Datasets through `agentImages` and images in `providers`' tool results (D34). | M3-1 |
| **M3-3** Model History | #57 | The Model History tree from Run records, `compare-models` (with a likelihood-ratio test when nested by covariate effects), `select-model` to choose the Current Model and roll back with confirmation, and the Current Model in the Project State summary (D14, D31, D32). | M3-1, M1-8 |
| **M3-4** Custom Model | #58 | `fit-custom-model`: an nlmixr2 model parsed and checked against an allow-list, never run as R (ADR-0007), always flagged (D16). | M3-1 |
| **M3-5** Parallel candidate fits | #59 | `fit-models`: several Candidate Models fitted in parallel inside R, one Run (D32). | M3-1 |
| **M3-6** PopPK report and Playbook | #60 | Report by reference with Agent narrative; the model-building Playbook. | M3-2, M2-6 |
| **M3-7** Validation arm 2 | #61 | Population PK estimates against reference results on public datasets. | M3-2 |
| **M3-8** Agent reliability on Model building | #62 | Repeat Population PK tasks through the Agent and compare its final Models with an expert's (validation arm 3, second part). | M3-6, M2-10 |

## Milestone 4: Regimen Simulation

Spec: issue #79, which adds the core module `regimen` to ARCHITECTURE.md, D42 to the roadmap and to ADR-0007 the rule that a fitted Model's `model.R` is rebuilt through its checker. M4-1 opens with it. Tickets exist for both units.

| Unit | Issue | Scope | Waits for |
|---|---|---|---|
| **M4-1** Regimen Simulation | #80 | Spec plus the `regimen` module and the `simulate-regimen` Tool in rxode2: candidate Regimens, Exposure Targets (including MIC targets), resampled or stated populations, parameter uncertainty, probability of target attainment; `pkh simulate`. | M3-1 |
| **M4-2** Simulation report and Playbook | #81 | Report by reference with plots and Agent narrative, the Regimen Simulation Playbook, reference tests against closed forms and a published PTA analysis. | M4-1, M2-6, M3-6 (Agent narrative in report templates) |

## Milestone 5: Dose Individualization and TDM Dosing Ranges

Spec: issue #95, which adds the core module `published` and the `library/` folder to ARCHITECTURE.md ("What milestone 5 adds"), D43 to the roadmap, the terms Published Model and Derived Covariate to the glossary, and to ADR-0007 that Published Models go through its checker. Tickets exist for every unit.

| Unit | Issue | Scope | Waits for |
|---|---|---|---|
| **M5-0** Milestone 5 spec | #95 | Spec issue and tickets; the published-Model library format. | M4-1 |
| **M5-1** Published-Model library and vancomycin | #96 | Library format holding each cited Model with its fixed covariate structure, derived-covariate formulas exactly as published, population ranges and documented defaults (D17, D39); vancomycin Models reproducing their papers. | M5-0 |
| **M5-2** Dose Individualization | #97 | The `individualize-dose` Tool: a priori and Bayesian with measured levels, Dosing Range output, extrapolation warnings, never-guessed covariates, "not for clinical use" label (D2, D39). | M5-1 |
| **M5-3** Aminoglycosides | #98 | Aminoglycoside Models in the library, reproducing their papers. | M5-1 |
| **M5-4** Conflicting published sources | #99 | Compare Dosing Ranges across applicable Models and hand disagreements to the user (D40). | M5-2, M2-6 |
| **M5-5** Validation arm 4 | #100 | Dosing Ranges against the source papers' worked examples. | M5-2, M5-3 |

## Milestone 6: covariate search

Spec: issue #74, opened by M6-1 (a small milestone, so the spec is its first unit's opening step); it records the design in ARCHITECTURE.md ("What milestone 6 adds"). Tickets exist for both units.

| Unit | Issue | Scope | Waits for |
|---|---|---|---|
| **M6-1** Stepwise covariate search | #75 | Milestone 6 spec, then the `covariate-search` Tool: forward inclusion p < 0.05, backward elimination p < 0.01, each step's Models fitted in parallel, every Model in the Model History (D41); `pkh covariates`. | M3-3, M3-5 |
| **M6-2** Covariate proposals | #76 | The covariate Playbook: the Agent proposes plausible covariates with reasons, checked against the literature it knows, disagreements to the user (D40); the harness asks the user to approve every `covariate-search` call, showing its preview (D41). | M6-1, M2-6 |

## Finishing version 1

| Unit | Scope | Waits for |
|---|---|---|
| **V1-1** Install and release | Publishable `pkh` package, `pkharness` R package install through `pkh doctor`, quick-start README. | Milestones 1–6 |
| **V1-2** Validation report | One place collecting arms 1–4 and the response-time results for the paper. | M1-3, M3-7, M3-8, M5-5, M1-10 |

Milestones 7 (MCP adapter) and 8 (GUI) come after version 1 and are not planned here yet.

## What can run in parallel

The units with nothing left to wait for form the frontier. At the start:

1. **Now:** M1-1 (tracer bullet) and M2-1 (provider connections). They touch different packages.
2. **After M1-1:** M1-2, M1-3, M1-5, M1-8 and M2-0.
3. **Then:** follow the "Waits for" column. Units in the same lane are sequenced because they change the same Tool: NCA is M1-3 → M1-4 → M1-4b → M1-9, import is M1-5 → M1-6, and M1-4b and M1-7 need the BLQ flag that M1-6 adds at import.

Keep about four units in flight at a time: more raises merge conflicts in shared files such as the Tool registry faster than it saves time.
