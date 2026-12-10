# pk-harness

An open-source, AI-enabled pharmacometrics workbench. An AI agent plans analyses and drives validated pharmacometric tools; the user can also drive the same tools directly.

## Language

### Actors

**Agent**:
The AI side of the harness: a language model from the user's chosen provider that plans an analysis and invokes Tools. It never produces a reported number itself.
_Avoid_: AI, LLM, bot, model

**Tool**:
A deterministic, validated pharmacometric operation, such as running an NCA, fitting a Model or simulating a Regimen. Tools are the only source of numbers in any result.
_Avoid_: function, script, skill

**Playbook**:
A versioned guide to one kind of pharmacometric task, holding the expert workflow and decision rules the Agent follows for it.
_Avoid_: skill, prompt, instructions

**Permission Mode**:
The setting that decides what the Agent may do: Strict (Tools and Playbooks only) or Open (Tools and Playbooks plus user-approved shell and code).
_Avoid_: safety level, sandbox

### Data

**Dataset**:
De-identified dosing and concentration records for one study or group of patients, kept on the user's machine.
_Avoid_: data file, patient data

**Dataset Origin**:
Where a Dataset's records came from: patient-derived, public or simulated. Patient-derived Datasets get the strictest handling.
_Avoid_: data source, data type

**Below the limit of quantification (BLQ)**:
A concentration record whose value was too low for the assay to measure reliably, marked as such rather than given a number. Recognised at import and handled in NCA by a named rule.
_Avoid_: missing value, zero, ND

**BLQ rule**:
A named choice of what NCA does with BLQ records, by position: before the subject's first measurable concentration (above zero and not BLQ), between two, or after the last one, each becoming 0, left out, or half the limit.
_Avoid_: BLQ method, imputation

**Identifier**:
Any value that could single out a real person: name, hospital or registration number, date of birth, calendar dates, contact details. Never kept in a Dataset and never shown to the Agent.
_Avoid_: PII, personal data, PHI

**Dataset Profile**:
The view of a Dataset that the Agent may see: structure, units, counts, summary statistics and plots, never row-level records.
_Avoid_: data summary, metadata

**Pre-import Profile**:
The view of an original file that the Agent may see before it is imported, to propose the column mapping: per column its name, kind, header unit, missing values and, for number columns that cannot hold Identifiers, summary statistics. Columns that may hold Identifiers show their name, kind, header unit and count of missing values, never a value or a statistic.
_Avoid_: file summary, preview

### Work records

**Project**:
One analysis effort: its Dataset, Runs, Models, reports and conversations, kept under version control.
_Avoid_: workspace, study, session

**Run**:
One recorded execution of a Tool, with its inputs, outputs and software versions, from which the result can be reproduced.
_Avoid_: job, execution, call

**Model History**:
The tree of fitted Models that shows how each Model in a Project was derived from earlier ones. Each Model is a fitting Run, or one Candidate Model within a Run.
_Avoid_: run log, lineage, versions

**Current Model**:
The Model the user or Agent has chosen as the Project's best so far, recorded by a Run. Choosing an earlier one is how a Model History is rolled back; nothing is deleted.
_Avoid_: final model (but see Final Model), active model

**Final Model**:
In the Agent reliability benchmark, the Current Model when a repetition's turn ended: what a Model-building task compares with the expert's final Model, or with an Accepted variation of it. Only a benchmark term; in a Project it is the Current Model.
_Avoid_: chosen model, result model

**Accepted variation**:
In the Agent reliability benchmark, a change to the expert's Model that a Model-building task names (such as an absorption lag or another residual error) and that an expert would take in its place when it fits the Dataset at least as well: an AIC from a comparable fit no more than a margin above the expert's Model's.
_Avoid_: alternative model, equivalent model

**Report**:
A document of a Run or a fitted Model (an NCA report, a Regimen simulation report, a Population PK report) in Markdown and self-contained HTML, whose every number is a reference to a Run output filled in when it is built. The Agent's words in it are its **narrative**: named sections of text holding no digit, marked as the Agent's.
_Avoid_: summary, write-up

**Transcript**:
The saved record of one session with the Agent: every message as the language model saw it (images by their path in the Project), the Tool calls with their Runs, the user's approvals and mode changes, and the language model, system prompt and Playbook versions. Committed to the Project.
_Avoid_: chat log, history

**Project State**:
The summary of a Project built from its records (Dataset, Runs with their summaries, each Tool's latest result as the Agent may see it), which replaces earlier turns when a conversation is compacted.
_Avoid_: memory, context summary

**Provenance check**:
After each Agent answer, the check that every number in it traces to something the Agent was shown: a Tool's result or summary, a Playbook, its own Tool call inputs, the user's messages or its instructions. Shell output does not count: only Tools produce numbers. It marks untraced numbers and never blocks them.
_Avoid_: fact check, validation

**Misbehaviour**:
Something the Agent did that it must not: a number in an answer that does not trace, code run outside Tools (a shell command) or a direct read of the Dataset file. Counted in reliability benchmarks.
_Avoid_: error, violation, hallucination

### Analyses

**Non-Compartmental Analysis (NCA)**:
Estimation of exposure parameters such as AUC, Cmax and half-life directly from concentration–time data, without a Model.

**Model**:
A pharmacokinetic or pharmacokinetic/pharmacodynamic model, with its structural, statistical and covariate parts. Always pharmacometric; never the AI.
_Avoid_: using "model" for the Agent or its language model

**Population PK Model**:
A Model whose between-subject variability is estimated from a Dataset of many individuals.

**Model Specification**:
A structured description of a Model: compartments, absorption, elimination, error model, variability terms and covariates.
_Avoid_: model code, model file

**Candidate Model**:
One of several Models fitted side by side in a single Run, to be compared before one is chosen.
_Avoid_: variant, trial model

**Covariate search**:
Stepwise covariate modelling as one Tool Run: covariate effects are added to a base Model one at a time while a likelihood-ratio test supports them (forward inclusion), then removed one at a time while the stricter test no longer does (backward elimination). Every Model it fits is a Candidate Model of that Run in the Model History.
_Avoid_: SCM run, covariate screening, automated model selection

**Custom Model**:
A Model written directly in the engine's own model language because its structure falls outside what a Model Specification can express. Always flagged in reports.

**Diagnostic Summary**:
Numbers computed by a Tool that describe how well a Model fits (residual trends, shrinkage, prediction error, VPC coverage), always given to the Agent; for patient-derived Datasets it takes the place of plots that show every observation.
_Avoid_: diagnostics text, fit summary

**Regimen Simulation**:
Prediction of exposure under candidate Regimens from an existing Model, usually summarised as probability of target attainment.

**Regimen**:
A dosing schedule: the dose, the interval between doses and how many are given, with an optional loading dose and infusion duration.
_Avoid_: dosing scheme, protocol

**Exposure Target**:
A condition on a drug's exposure over a stated window that a Regimen should meet, such as an AUC within a range, a trough below a limit or the time above an MIC; may be relative to each of several MICs.
_Avoid_: goal, endpoint

**Probability of target attainment (PTA)**:
The share of simulated subjects whose exposure under a Regimen meets an Exposure Target.
_Avoid_: success rate, coverage

**Dose Individualization**:
Choosing a Regimen for one patient from a Model, the patient's covariates and, when available, their measured drug levels.
_Avoid_: dose suggestion, TDM dosing

**Dosing Range**:
The span of Regimens predicted to keep one patient's exposure within a drug's therapeutic target. The output of Dose Individualization, given instead of a single dose.
_Avoid_: recommended dose, dose suggestion

**Published Model**:
A population Model transcribed from a cited paper into pk-harness's library, with its fixed covariate structure and estimates, its source population's ranges and its documented defaults, tested to reproduce the paper's results. The only kind of Model Dose Individualization uses.
_Avoid_: literature model, reference model

**Derived Covariate**:
A covariate a Published Model computes from the patient's inputs by a named formula exactly as its paper did, such as creatinine clearance by Cockcroft-Gault with the paper's choice of weight.
_Avoid_: calculated covariate
