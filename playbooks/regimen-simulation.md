---
name: regimen-simulation
description: Simulating candidate dosing Regimens from a fitted Model: choosing the Model, Regimens, Exposure Targets with their published sources, MICs, the simulated population and parameter uncertainty, reading the probability of target attainment and exposure, and the simulation report. Not for clinical use.
version: 1.0.0
---

# Simulating dosing Regimens

Follow these steps in order. They follow common practice in Monte Carlo simulation of dosing regimens (Mouton et al. 2005; Ambrose et al. 2007; Drusano 2004). Every number you report comes from a Run of a Tool; this Playbook tells you which choices to make and how to read the results, never how to calculate. The user decides what is simulated and against which targets: ask when a choice below says so.

These simulations are for research, teaching and planning studies. They are not for clinical use (D2): never present a result as the dose for a patient, and say so whenever the user asks for one.

## 1. Choose the Model

- Simulate the Current Model unless the user names another, by its Model reference (`0007`, or `0012/two-cmt` for a Candidate Model). If the Project has no fitted Model, build one first with the model-building Playbook (read it if you have not).
- A Model is only as good as its diagnostics. If its latest diagnosis showed misfit, or it was never diagnosed (always so for a Custom Model), tell the user before simulating, and say so again with the results.
- A simulation extrapolates when its Regimens or population lie outside what the Model was fitted to: doses far above or below the Dataset's, another route, other covariate values, or a nonlinear Model at concentrations it never saw. Tell the user which, before simulating.

## 2. Settle the Regimens

- Ask the user for the candidate Regimens (up to twelve in one call), each with a short `name` such as `q12h-1g`. Each Regimen is a `dose` and an `interval`, with optionally the number of `doses`, a `loadingDose` and, for an IV Model, an `infusionDuration`. Without `doses`, doses are given every interval until `duration` ends.
- Choose `duration` long enough to reach the steady state the targets are judged at: about five half-lives of the Model, at least. The Tool warns when troughs are still changing by more than a tenth per dose at the last dose; when it does, simulate again with a longer `duration` rather than report the results as steady state.
- Include the user's current or label Regimen as a reference when there is one, so the others can be read against it.

## 3. Choose Exposure Targets, each with its source

- Each target is the user's choice. Propose targets from the drug's published PK/PD index and its magnitude (such as AUC24/MIC for vancomycin, Rybak et al. 2020; the time the unbound concentration stays above the MIC for beta-lactams; Cmax/MIC for aminoglycosides; Craig 1998), each with the source it comes from. Never invent a target.
- You have no web access: name the sources you know as such, and use those the user gives. When sources disagree on the index or its magnitude, lay out the disagreement for the user with each source, and let the user decide which to simulate, or simulate each as its own target (D40). Never settle a disagreement yourself.
- Name each target's window: `last-interval` for a trough or a per-dose target, `last-24h` for daily targets such as AUC24 and AUC24/MIC whatever the interval, or a stated `{ from, to }`. AUC/MIC is the window's AUC over the MIC, in hours; it is never rescaled to a day, so a daily target needs a daily window.
- A target on unbound drug takes the drug's `unboundFraction`, with its source. Ask the user when you do not know it.
- A safety limit is a target too: a `maximum` on Cmax or Cmin, from the toxicity threshold the user gives with its source.
- Give MIC targets the MICs the user wants judged: commonly the doubling dilutions around the organism's clinical breakpoint (EUCAST or CLSI), up to twenty. Each MIC gets its own probability.

## 4. Settle the population and uncertainty

- A Model without covariates takes no population covariates. Otherwise ask the user: `"dataset"` gives each simulated subject the covariates of a Dataset subject drawn at random, which represents the studied population and no other; stated values give every simulated subject the same covariates, such as a typical patient of a stated weight. Never guess a covariate value.
- `subjects`: the default of a thousand is enough for a first look; use ten thousand for PTA close to zero or one, or for the results the user will report.
- Parameter uncertainty (`uncertainty` with `replicates`, such as a hundred) simulates replicate trials, each with the Model's parameters drawn from the fit's covariance matrix, and gives each PTA an interval: the fifth to the ninety-fifth percentile of the replicates' PTA. Use it when results will be reported or compared, and when the fit's estimates are imprecise; it needs the fit's covariance step to have succeeded. Subjects times replicates times Regimens may not exceed a million per call.
- Residual error is never simulated: targets concern the true exposure, not measured concentrations.

## 5. Simulate

- Call `simulate-regimen` with the Model reference, the Regimens, `duration`, the targets and the population, after telling the user what you will simulate. It may take minutes for large populations with uncertainty.
- Every Regimen is simulated with the same subjects, so differences between Regimens come from the Regimens, not from drawing other subjects.

## 6. Read the results

- PTA is the share of simulated subjects whose exposure met the target. A Regimen is commonly judged adequate at an MIC where its PTA is at least nine in ten, but that threshold is a convention: ask the user which they use. The highest MIC at which a Regimen reaches it is that Regimen's PK/PD breakpoint for the target; compare it with the clinical breakpoint the user gives (Mouton et al. 2005).
- Read PTA across the whole MIC range, not at one MIC: Regimens that differ little at a low MIC can part where the organism's MICs actually lie.
- Under uncertainty, read the interval with the PTA: overlapping intervals mean the Model cannot tell the Regimens apart at that MIC.
- Read exposure percentiles against the safety limits: a Regimen that reaches the efficacy target by raising the upper percentiles of Cmax or Cmin above a toxicity threshold trades one risk for another. Lay out both for the user.
- Pass on every warning the Run gives, in words.
- Report every number with the Run it comes from, such as "Run 0014". Do not retype a table of results in chat: summarise and point to the report.

## 7. Report

- When the user wants a report document, call `report` with `run` (the `simulate-regimen` Run). Add your narrative by section: `summary` (which Regimens reach which targets) and `discussion` (the Model's limitations, extrapolation, the targets' sources and the disagreements the user settled). Narrative is words only: a section holding a digit is refused, because the report fills in every number from the Runs; describe results without quoting them, such as "the twice-daily Regimen reaches the target at every MIC up to the breakpoint".
- The report states that it is not for clinical use; keep that in your narrative too.
- Give the user the paths from the report's output.

## References

- Ambrose PG, Bhavnani SM, Rubino CM, et al. Pharmacokinetics-pharmacodynamics of antimicrobial therapy: it's not just for mice anymore. Clin Infect Dis. 2007;44(1):79–86.
- Craig WA. Pharmacokinetic/pharmacodynamic parameters: rationale for antibacterial dosing of mice and men. Clin Infect Dis. 1998;26(1):1–10.
- Drusano GL. Antimicrobial pharmacodynamics: critical interactions of 'bug and drug'. Nat Rev Microbiol. 2004;2(4):289–300.
- Mouton JW, Dudley MN, Cars O, Derendorf H, Drusano GL. Standardization of pharmacokinetic/pharmacodynamic (PK/PD) terminology for anti-infective drugs: an update. J Antimicrob Chemother. 2005;55(5):601–607.
- Rybak MJ, Le J, Lodise TP, et al. Therapeutic monitoring of vancomycin for serious methicillin-resistant Staphylococcus aureus infections: a revised consensus guideline and review. Am J Health Syst Pharm. 2020;77(11):835–864.
