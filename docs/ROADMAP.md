# pk-harness roadmap

The living plan: what we decided, what version 1 includes, and what is deferred to later. Update this file whenever a design decision is made or revisited. Terms follow [GLOSSARY.md](../GLOSSARY.md); architecture decisions with lasting consequences are in [docs/adr/](adr/).

## Vision

An open-source, AI-enabled alternative to Monolix. The user describes what they want in plain language and the Agent runs the analysis end to end, the way Claude Code works for code. The user can also drive any step directly, without the Agent. The product is our own lightweight harness, in the spirit of pi and OpenCode, written from scratch with pharmacometric Tools and version control built in. Version 1 is a command-line app; a GUI comes later.

The work is intended for journal publication, so every result must be reproducible and every Tool validated.

*Changed 2026-12-03:* the earlier plan, a desktop GUI wrapping the user's Claude Code in the style of T3 Code, was dropped.

## Architecture (agreed)

Three layers, built core first:

1. **PK core**: Tools, Projects, Runs and Model History, usable from a plain command line with no AI.
2. **Harness**: our own agent loop, permissions and terminal interface. Tools are registered natively in the Agent's tool list (provider function calling), not through MCP.
3. **Adapters (later)**: an MCP tool server so other harnesses such as Claude Code can use the same Tools, and a GUI on the same core.

## Decisions

| # | Decision | Now | Future |
|---|---|---|---|
| D1 | **Audience.** Two groups: students and learners with dose–concentration data who need Dose Individualization, and clinical pharmacologists doing complex modelling. Sits between an expert copilot and a tool for non-experts. | Both groups served in v1 | |
| D2 | **Clinical use.** Research, education and retrospective analysis only. Dose outputs are labelled "not for clinical use". | v1 | Becomes a clinical decision-support tool, which brings CDSCO and FDA software-as-a-medical-device requirements. |
| D3 | **Scope.** NCA, Population PK Model building, Dose Individualization, Regimen Simulation, and Dosing Ranges for common TDM drugs. | All in v1, built in the milestone order below | |
| D4 | **Tools produce every number.** The Agent plans and interprets; it never calculates. Tools are entries in the Agent's tool list, written in TypeScript, and run R engines for the computation. See [ADR-0001](adr/0001-only-tools-produce-numbers.md). | v1 | |
| D5 | **Data boundary.** Identifiers and bulk Dataset tables never reach the Agent. It may see the Dataset Profile, aggregate outputs, per-subject results under pseudonymous IDs, and the de-identified values of the one patient in Dose Individualization. See [ADR-0002](adr/0002-row-level-data-stays-local.md). | v1 | |
| D6 | **Engines.** R stack: nlmixr2 and rxode2 for population modelling and simulation, PKNCA for NCA. Users install the R packages themselves, which keeps the GPL and AGPL licences out of the app's distribution. | v1 | Optional NONMEM and Monolix engines behind the same Tool interface, for licence holders. |
| D7 | **Command line first.** Version 1 is a CLI harness. | v1 | GUI on the same core. |
| D8 | **Distribution.** Open source, for academic pharmacologists first. | v1 | Commercial use left open. |
| D9 | **Own harness, built from scratch.** Our own agent loop, Tools, permissions, terminal interface and provider connections. We do not build on pi or its pi-ai library. Replaces the plan to wrap Claude Code ([ADR-0003](adr/0003-drive-unmodified-claude-cli.md), superseded). See [ADR-0005](adr/0005-own-provider-layer.md). | v1 | |
| D10 | **Prior art.** Study nlmixr2llm (BSD-3) for model-building heuristics; do not depend on it. | v1 | |
| D11 | **Layering.** PK core, then harness, then adapters (see Architecture). Tools are native to the harness; MCP is only an adapter for other harnesses. | v1: core and harness | MCP adapter, GUI |
| D12 | **Language.** TypeScript (Node) for the harness, Tools, de-identification and reports; R for computation, including the Dataset Profile's statistics and plots. No Python. See [ADR-0004](adr/0004-typescript-harness-r-engine.md). _Amended 2026-12-03:_ the Profile was listed under TypeScript, which contradicted D25. | v1 | |
| D13 | **AI accounts.** API keys for any provider; Sign in with ChatGPT (allowed by OpenAI for open-source projects); local models through Ollama, marked weak at tool use. Claude subscription users reach the Tools through the MCP adapter inside Claude Code. | v1: API keys, ChatGPT sign-in, Ollama | MCP adapter; ask Anthropic for approval of Claude subscription login |
| D14 | **Version control.** Each Project is a git repository and each Run is a commit. Users see a Model History tree, can compare any two Runs and roll back to any earlier one. _Amended 2026-12-05 (milestone 3 spec, #54):_ comparing and rolling back work on fitted Models rather than any Run: each fitted Model names the Model it was derived from, and the Model History is the tree those links make, built from Run records; `compare-models` compares two fitted Models (adding a likelihood-ratio test when one equals the other plus covariate effects) and refuses Models fitted to different Datasets, BLQ handling or estimation methods; rolling back is choosing an earlier Model as the Project's current one with `select-model`, a Run that asks for confirmation (D32) and deletes nothing: git history is never rewritten. | v1 | |
| D15 | **Permission Modes.** Two modes the user can toggle: Strict (Tools only) and Open (shell and code access, each command approved by the user). Open mode is the experiment for the "strong system prompt" approach; the two modes are compared in validation arm 3. The toggle works on public and simulated Datasets and is locked to Strict on patient-derived ones (see D30). | v1 | Tools-only everywhere if Open mode misbehaves; Open mode on one's own patient data with typed confirmation and a permanent Project mark |
| D16 | **Model Specification.** The Agent describes Population PK Models through a structured specification; a Custom Model Tool accepts a raw nlmixr2 model block for unusual structures, and every use is flagged in the report. _Detailed 2026-12-05 (milestone 3 spec, #54):_ the Model Specification is JSON (format 1): structure (one to three compartments; IV, first-order or zero-order absorption with an optional lag, agreeing with the route recorded at import; linear or Michaelis–Menten elimination), parameters named by the structure with units and optional initial values, exponential between-subject variability, correlations, covariate effects (power, linear, exponential, categorical) and the residual error model. How a Model is fitted (FOCEi or seeded SAEM, BLQ records dropped or censored, what it derives from) is the Tool's input, not part of the Model. Initial values left out are derived in R and recorded, so the Agent never calculates them (ADR-0001), and translation to nlmixr2 happens in R. A Custom Model is parsed and checked against an allow-list, never run as R code ([ADR-0007](adr/0007-custom-models-are-parsed-not-run.md)). | v1 | |
| D17 | **TDM drug library.** Vancomycin (AUC-guided) and aminoglycosides first; then phenytoin, valproate, carbamazepine, digoxin, tacrolimus, lithium. Each drug uses a cited, published population model that must reproduce its paper's results. Both a priori and Bayesian dosing. Output is a Dosing Range. | v1: vancomycin, aminoglycosides | Remaining drugs |
| D18 | **Licence.** Apache-2.0 for the TypeScript harness; GPL-3 for the R helper package; they talk only through JSON between processes. See [ADR-0006](adr/0006-apache-harness-gpl-r-package.md). | v1 | |
| D19 | **Built-in tool calling.** Tools are sent as typed definitions through each provider's own tool-calling feature, and calls are checked against them before running. The system prompt explains when to use each Tool. | v1 | |
| D20 | **Provenance check.** Every number in an Agent answer or report must trace to a Run output. Untraceable numbers, code run outside Tools, and direct reads of the Dataset file are logged as misbehaviour and counted during benchmarks. | v1 | |
| D21 | **Reports by reference.** Report templates hold the Agent's narrative; every number is a reference to a Run output filled in by the report builder. | v1 | |
| D22 | **Data import.** The user points to the original file; the harness writes a de-identified copy into the Project and records only the original's fingerprint. The original is never copied or committed. | v1 | |
| D23 | **Two ways in.** `pkh` opens the interactive chat; `pkh <tool> …` runs a Tool directly with no AI. Both create the same Runs. `pkh` is a placeholder name. | v1 | |
| D24 | **Playbooks.** Versioned markdown guides holding expert workflows and decision rules. Only their names and one-line descriptions are in the system prompt; a Playbook's full text is loaded only when a task needs it, to save tokens. | v1 | |
| D25 | **Everything numeric in R, kept warm.** One long-lived R process per Project, exchanging JSON with Node, restarted on crash or hang. R starts in the background when `pkh` opens, with packages pre-loaded; compiled Models are cached on disk between sessions. No calculations are reimplemented in TypeScript. Every Run records the full R script that reproduces it. Response time is measured in milestone 1. _Detailed 2026-12-05 (milestone 3 spec, #54):_ the compiled-Model cache is rxode2's own, kept in pk-harness's folder in the user's cache directory, outside Projects. nlmixr2 and rxode2 load when a fitting method is first called, so NCA keeps its start-up time; the warm process (M2-9) loads them in the background after `pkharness`. | v1 | |
| D26 | **Terminal UI on Ink.** Ink is used as a rendering library only; the chat interface itself is ours. | v1 | |
| D27 | **`pkh doctor`.** Checks R, the compiler and packages, explains what is missing, and offers fixes using `rig` and an `renv` lockfile that pins package versions. macOS, Windows and Linux. | v1 | |
| D28 | **Official vendor kits for provider connections.** `@anthropic-ai/sdk` and `openai` handle requests and streaming only; the loop is ours. The Sign in with ChatGPT login is written by us from OpenAI's guide. | v1 | |
| D29 | **Providers in version 1.** Anthropic (API key); OpenAI (API key or Sign in with ChatGPT); any OpenAI-compatible service (Ollama, OpenRouter, DeepSeek, Groq, Gemini's compatible endpoint). | v1 | More providers behind the same interface |
| D30 | **Dataset Origin.** On import the user marks each Dataset as patient-derived, public or simulated. Patient-derived Datasets lock the Project to Strict mode. | v1 | |
| D31 | **Compaction from records.** When the conversation nears the context limit, older turns are replaced by a Project State summary built from the Project's records (current best Model, Model History table, latest diagnostics, open issues), not from the Agent's memory. The full transcript stays on disk. | v1 | |
| D32 | **Agent loop in version 1.** One Agent, no sub-agents; Tool calls one at a time, except a Tool that fits several candidate Models in parallel inside R; long fits can be cancelled; only destructive actions (rolling back Model History, deleting a Run) ask for confirmation in Strict mode; token and cost counter with an optional per-session spending limit. _Clarified 2026-12-04 (milestone 2 spec, #18):_ destructive actions ask in Open mode too, where every shell command also asks. | v1 | Sub-agents, parallel Tool calls |
| D33 | **Transcripts in the Project.** Each session's transcript is saved and committed, tagged with the language model, Playbook versions and prompt version. | v1 | |
| D34 | **Plots.** For patient-derived Datasets the Agent gets no plot images, only numeric Diagnostic Summaries (residual trends, shrinkage, prediction error, VPC coverage); the user sees the full plots. Public and simulated Datasets also send the images. _Detailed 2026-12-05 (milestone 3 spec, #54):_ the Diagnostic Summary is in every view of a diagnosis; images are added, not substituted, through an optional `agentImages` in the Tool contract, so `agentView` keeps its signature. The harness sends images only when the Dataset Origin is public or simulated and the connection's language model accepts images in tool results; plots are drawn as SVG for the user and rasterised to PNG in R for the Agent. | v1 | |
| D35 | **Dataset layout.** NONMEM-style internally (ID, TIME, DV, AMT, EVID, MDV, CMT, covariates). An import step maps any table onto it; the Agent proposes the mapping from the Dataset Profile and the user confirms. Units are required for every value column. _Amended 2026-12-04 (milestone 2 spec, #18):_ the mapping is proposed before import, so it comes from a pre-import Profile of the original file, built by the same rules as the Dataset Profile after D36's Identifier detection: suspected Identifier, date and ID-like columns show only their name and kind, never values or statistics (ADR-0002). _Detailed 2026-12-04 (M1-6):_ without an Agent, the mapping is suggested from column names (and units from headers such as `Conc (ng/mL)`) and only ever applied once the user confirms it; the mapping used is saved as `dataset/mapping.json`, in the same format as a mapping file. Values below the limit of quantification are stored as DV 0 with `BLQ` 1 and the limit in `LLOQ` (DV's unit) where known, from markers such as `BLQ` or `<0.5` or a mapped flag column; NCA then handles them by a named rule (M1-4b, below). A table without dose records is completed with one dose per subject from dose options, and the route given at import is stored with the Dataset and used by NCA. _Detailed 2026-12-05 (milestone 3 spec, #54):_ an optional `DUR` column holds each infusion's duration in TIME's unit, for Model fitting (M3-1). _Detailed 2026-12-04 (M1-4b):_ NCA handles BLQ records only by a rule the user names, and refuses a Dataset with BLQ records until one is named: `zero-then-missing`, `zero-then-lloq-half`, `all-zero` or `all-missing`, each saying what a BLQ record becomes (0, missing, or LLOQ/2) before the first measurable concentration, between two, and after the last one (at steady state, within the profile after the last dose). The rule is recorded in the Run with the results. λz is fitted on measurable concentrations only (above zero and not BLQ). A 0 without the BLQ flag is a measured concentration and is kept as 0; PKNCA's own `conc.blq` handling is switched off so that only the named rule applies. _Detailed 2026-12-05 (M2-11):_ the pre-import Profile is its own Tool, `profile-file` (`pkh profile FILE`), not an option of `profile-dataset`, since it has neither records nor subjects to describe; columns whose name suggests subject IDs, number columns with whole numbers of five or more digits (other than concentrations and amounts), covariates of nothing but years, and columns named as a date (which may hold encoded dates; also flagged at import) are treated as Identifiers too: they show name, kind, header unit and missing count, never a value or a statistic. The Agent proposes the mapping in words from it (the import Playbook) and calls `import-dataset` once the user has confirmed or corrected it; the harness then shows the user that call's de-identification preview and asks them to confirm, a call the preview shows cannot run (an undecided suspected Identifier, a problem in the file) goes back to the Agent without asking, and a confirmed call runs only if its preview is unchanged when it runs. | v1 | |
| D36 | **De-identification rules.** Drop name and free-text columns; replace IDs with sequential numbers (mapping key never stored); convert dates and times to time since first dose; convert date of birth to age; flag and block anything that still looks like an Identifier until the user decides. Shown to the user before writing. A Tool with its own tests. _Detailed 2026-12-04 (M1-5):_ applied to every Dataset Origin; age is completed years at each subject's first dose; dates such as 02/03/2024 are read day or month first from the data, or from the user when the data cannot tell; the preview and the user's keep/drop decisions are part of `import-dataset` and its Run. | v1 | |
| D37 | **Repository layout.** `packages/core`, `packages/harness`, `packages/cli`, `r/` (GPL-3 R package), plus `playbooks/` and `benchmarks/`. Later adapters become new packages. | v1 | `packages/mcp`, `packages/gui` |
| D38 | **Reports.** Markdown and self-contained HTML with embedded plots. | v1 | Word and PDF export |
| D39 | **Covariates in Dose Individualization.** The Model's covariate structure is fixed to its published source and cannot be edited by the user or the Agent. The patient's covariate values are editable inputs with units. Derived covariates (such as creatinine clearance) are calculated exactly as the source paper did. Values outside the source study's population range produce a clear extrapolation warning. Missing covariates are never guessed: the Tool asks the user, or uses the paper's documented default and says so. | v1 | |
| D40 | **Conflicting published sources go to the user.** When more than one published source applies, the Agent compares them; if they disagree, it lays out the disagreement and the user decides. This covers (a) several published Models for one TDM drug that give meaningfully different Dosing Ranges, and (b) papers that disagree about a covariate during Population PK Model building. | v1 | |
| D41 | **Covariate search.** Stepwise covariate modelling (forward inclusion p < 0.05, backward elimination p < 0.01) as one deterministic Tool, every step recorded in the Model History. The Agent first proposes physiologically plausible covariates with reasons, checked against the literature under D40; the user approves the list. | v1 (milestone 6) | |

## Milestones (version 1 and after)

1. PK core: data import, de-identification, Dataset Profile and NCA, from the plain command line.
2. Harness: agent loop and provider connections, running NCA through the Agent.
3. Population PK Model fitting with diagnostics and Model History.
4. Regimen Simulation, including probability of target attainment.
5. Dose Individualization and TDM Dosing Ranges.
6. Automated covariate search.
7. MCP adapter.
8. GUI.

## Publication

Software and validation paper, targeting *CPT: Pharmacometrics & Systems Pharmacology* or the *Journal of Pharmacokinetics and Pharmacodynamics*. Four validation arms, with the benchmark suite built alongside the Tools rather than at the end:

1. NCA results against PKNCA reference values on public datasets.
2. Population PK estimates against reference results on public datasets.
3. Agent reliability: repeat each task, measure variation, compare the Agent's final Models with an expert's. Prompts and Tool sets are versioned, so this is a controlled experiment.
4. TDM Dosing Ranges against the source papers' worked examples.

## Deferred to after version 1

- Clinical decision-support release, with regulatory work (D2).
- MCP adapter and GUI (D11).
- NONMEM and Monolix engines (D6).
- Remaining TDM drugs (D17).
- Anthropic approval for Claude subscription login (D13).

## Open questions

- The product's real name (`pkh` is a placeholder). Does not block milestone 1.

The design session closed on 2026-12-04 with every other branch decided. The build plan and work units are in [PLAN.md](PLAN.md); the code layout is in [ARCHITECTURE.md](ARCHITECTURE.md).
