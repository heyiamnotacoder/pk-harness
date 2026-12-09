# pk-harness

An AI harness for pharmacokinetics. You talk to an Agent about your study. It runs Tools for:

- non-compartmental analysis (NCA);
- Population PK model building;
- Regimen Simulation;
- Dosing Ranges for therapeutic drug monitoring.

Every number comes from R (PKNCA, nlmixr2, rxode2), never from the language model. You can also run each Tool yourself from the command line with no AI at all.

**Not for clinical use.** pk-harness is for research, teaching and retrospective analysis. Its dose outputs are labelled as such and must not be used to dose patients.

## Install

You need:

- **Node.js 22.18 or later.** Get it from [nodejs.org](https://nodejs.org/).
- **R 4.1 or later, with a C/C++ compiler.** The compiler is only needed to build R packages that have no ready-made binary. `pkh doctor` explains what is missing on macOS, Windows or Linux, and can install R for you through [rig](https://github.com/r-lib/rig).

Then:

```sh
npm install -g pk-harness
pkh doctor
```

`pkh doctor` checks R, the compiler and the R packages pk-harness pins. It offers to install what is missing into pk-harness's own R library, so the packages your other R work uses are left alone. This includes the `pkharness` R package, which runs the calculations; it is downloaded from this repository. Model fitting needs nlmixr2est and rxode2, which take a while to build. NCA works without them.

## Quick start

A Project is a folder holding one Dataset and every Run made on it, kept as a git repository:

```sh
mkdir theophylline && cd theophylline
pkh init
```

The examples use the public theophylline dataset, saved as `theo.csv`; it is [`benchmarks/datasets/theophylline.csv`](https://github.com/heyiamnotacoder/pk-harness/blob/main/benchmarks/datasets/theophylline.csv) in the repository.

### With the Agent

Sign in to an AI provider once, then open the chat:

```sh
pkh login anthropic     # or openai, chatgpt (your ChatGPT plan), openrouter, ...
pkh
```

Ask in your own words, such as "Import theo.csv; it is public data. Run an NCA and report it." The Agent:

- proposes how your file's columns map onto the Dataset and shows what de-identification will change;
- asks you before anything that changes your work;
- follows versioned Playbooks for NCA, model building, Regimen Simulation and dose individualization.

It never sees identifiers or row-level patient data.

### Without the Agent

Each Tool is also a command. Every one records the same Run the Agent would make:

```sh
pkh import theo.csv --origin public --unit TIME=h --unit DV=mg/L --unit AMT=mg --unit WT=kg
pkh nca
pkh report 0002
pkh library vancomycin
pkh dose patient.json
```

`pkh runs` lists the Runs. `pkh show <run>` shows one with the standalone R script that reproduces it. `pkh rerun <run>` checks that it reproduces exactly. `pkh --help` lists every command.

## What is inside

| Folder | What it is |
| --- | --- |
| `packages/core` | Tools, Projects and Runs, and the bridge to R. Usable without any Agent. |
| `packages/harness` | Provider connections, the Agent loop, Permission Modes, Playbooks and transcripts. |
| `packages/cli` | The `pkh` command and the terminal chat. |
| `r/` | The `pkharness` R package: every calculation. |
| `playbooks/` | The expert workflows the Agent follows. |
| `library/` | Published population PK models for dose individualization, each checked against its paper. |
| `docs/` | Architecture, roadmap, plan and decision records. |

To work on pk-harness itself, see `CLAUDE.md` and `docs/ARCHITECTURE.md`. In short: `pnpm install`, then `pnpm check`. To run the CLI from source: `node --conditions=@pkh/source packages/cli/src/main.ts`.

## Licences

The TypeScript harness is Apache-2.0 (`LICENSE`). The `pkharness` R package is GPL-3 (`r/LICENSE.md`) because it builds on GPL packages. The two talk only through JSON between separate processes, and the npm package carries no R code ([ADR-0006](docs/adr/0006-apache-harness-gpl-r-package.md)).
