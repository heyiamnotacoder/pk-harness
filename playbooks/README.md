# Playbooks

Versioned markdown guides holding expert workflows and decision rules for one kind of pharmacometric task (GLOSSARY: Playbook; ROADMAP D24). Only each Playbook's name and one-line description go in the Agent's system prompt; the full text is loaded when a task needs it.

Each Playbook is one file, `<name>.md`, whose name takes lowercase letters, digits and hyphens. It starts with front matter giving exactly three entries, one per line:

```markdown
---
name: nca
description: One line saying which task it guides.
version: 1.0.0
---
```

Bump `version` (major.minor.patch) whenever the text changes: a session's transcript names each Playbook the Agent read by its version alone (D33). The harness's tests hold each released version to the hash of its text, in `packages/harness/src/playbooks/tests/repository.test.ts`.

Write a Playbook from the Tools' actual options, and cite the guidance its rules follow. It tells the Agent which choices to make and how to read results, never how to calculate (ADR-0001).

| Playbook | Task |
|---|---|
| [covariates](covariates.md) | Covariates in a Population PK Model: proposing effects with reasons, the literature and its disagreements, and the covariate search the user approves |
| [dose-individualization](dose-individualization.md) | One patient's Dosing Range from the Published Models in the library: the population, missing inputs never guessed, a priori or Bayesian with levels, targets with their sources, a range never one dose, disagreements between Models to the user (D40); not for clinical use |
| [import](import.md) | Importing a Dataset from an original file: the column mapping the Agent proposes from a pre-import Profile and the user confirms |
| [model-building](model-building.md) | Building a Population PK Model: Profile and NCA first, base structure, variability, residual error, covariates, diagnostics, comparison, selection, Custom Models and the Population PK report |
| [nca](nca.md) | Non-compartmental analysis of the Project's Dataset |
| [regimen-simulation](regimen-simulation.md) | Simulating candidate dosing Regimens from a fitted Model: Exposure Targets with their sources, MICs, population and uncertainty, reading PTA and exposure, and the simulation report; not for clinical use |
