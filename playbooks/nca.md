---
name: nca
description: Non-compartmental analysis (NCA) of the Project's Dataset, single dose or steady state: checking the Dataset, choosing route, dosing interval, AUC method and λz points, flagging poor fits, handling BLQ values and reporting.
version: 1.5.0
---

# Non-compartmental analysis

Follow these steps in order. They follow standard NCA practice (Gabrielsson and Weiner 2016). Every number you report comes from a Run of a Tool; this Playbook tells you which choices to make and how to read the results, never how to calculate.

## 1. Check the Dataset first

Before the first `nca` call, find out what the Dataset holds.

- Run `profile-dataset` once, unless this session already has a Profile of the current Dataset. Read from it: the subject, dose and observation counts; doses and observations per subject (`perSubject`), where a maximum above 1 dose means repeated doses; the observations below the LLOQ (`blq`); the route recorded with the Dataset (`route`, if any); each column's `unit` and `missing` values; and the sampling times and times after dose (`samplingTimes`), which show how far sampling reached past the last dose.
- The Profile also saves mean and individual concentration–time plots for the user (`plots`). You cannot see them: point the user to them by path, and never describe their shape as if you had seen it.
- If `profile-dataset` fails, use the latest `import-dataset` Run of this session instead. If you have neither, do not import the Dataset again to look at it. Ask the user what was given (route, single or repeated doses) and go on with the `nca` Run's own counts.
- Check, and tell the user about, anything that changes the analysis:
  - **Doses per subject.** One dose per subject is a single-dose NCA. Several doses per subject need a steady-state NCA over the last dose (step 3).
  - **Units.** TIME, DV and AMT must all have units; `nca` fails when one is missing. Concentration and dose units decide the units of AUC, CL and V, which the Run reports.
  - **Too few observations.** A subject with fewer than three concentrations in the terminal phase will have no λz, so no half-life and none of the parameters that depend on it (step 6).
  - **BLQ values** (see step 5).

## 2. Choose the route

The `route` argument decides how the first part of the curve is treated and how clearance and volume are named. When the Dataset records a route (given at import), leave `route` out: `nca` uses the recorded one, and a different route fails. Otherwise choose:

- `extravascular` (the default when the Dataset records no route): oral, subcutaneous, intramuscular and every other route with absorption. The Run reports CL/F and Vz/F, because the bioavailability F is unknown.
- `iv-bolus`: an intravenous bolus. C0 is back-extrapolated from the first concentrations after the dose, and the Run reports CL and Vz.
- `iv-infusion`: an intravenous infusion. The Run reports CL and Vz, and records how long each infusion ran. When the Dataset has a DUR column (the Profile lists it), `nca` reads each infusion's duration from it: leave `infusionDuration` out. Otherwise give `infusionDuration`, how long every infusion ran, in the Dataset's TIME unit; ask the user when you do not know it. When the durations differ between subjects, the Run's `infusionDuration` is null: the report lists each subject's, for the user.
- If neither the user nor the Dataset says the route, ask. Never assume an intravenous route: applied to an oral dose it reports CL and V as if F were 1, and `iv-bolus` also invents a C0.

## 3. Single dose or steady state

- With one dose per subject, leave `tau` out: the Run is a single-dose NCA (Cmax, Tmax, AUClast, AUCinf, AUC%extrapolated, half-life, λz, CL and Vz).
- With repeated doses, the NCA is at steady state over each subject's last dose and needs `tau`, the dosing interval in the Dataset's TIME unit. Ask the user for it when the Dataset or the user has not said it; never infer it from the dose times yourself. The Run reports Cmax, Tmax, Cmin, Ctau, AUCtau, Cavg, fluctuation, swing, half-life, λz, the accumulation index, CLss and Vz (CLss/F and Vz/F after extravascular doses).
- A steady-state NCA assumes the subjects were at steady state by the last dose. Whether they were is the user's judgement (from the number of doses given relative to the half-life); ask when it is unclear, and say in the report that steady state was assumed.
- An infusion cannot run longer than `tau`.

## 4. Choose the AUC method

- `linear-up-log-down` (the default, and PKNCA's): the linear trapezoidal rule while concentrations rise or stay level, the logarithmic rule while they fall. Use it unless the user asks otherwise: the linear rule overestimates the area on the exponential decline, more so the sparser the samples (Purves 1992).
- `linear`: the linear trapezoidal rule throughout. Use it when the user asks, for example to match an earlier analysis or a protocol that names it.
- Say which method you used in the report.

## 5. Handle BLQ values by a named rule

Concentrations below the lower limit of quantification (BLQ) are handled only by a named rule applied by the `nca` Tool and recorded in its Run, never by you.

- Never drop, replace or impute a BLQ value yourself (for example with LLOQ/2 or zero), and never ask the user to edit values so that `nca` accepts them.
- When the Dataset has BLQ records, `nca` refuses to run until it is given `blqRule`, and its refusal lists the rules. Choose the rule with the user before the first `nca` call; do not pick one for them. Each rule says what a BLQ record becomes by its position after the dose (the last dose, at steady state): before the subject's first measurable concentration (above zero and not BLQ), between two measurable ones, or after the last one.
  - `zero-then-missing`: 0 before the first measurable concentration, left out after it. A common default in protocols; suggest it when the user has no rule of their own.
  - `zero-then-lloq-half`: 0 before the first measurable concentration, LLOQ/2 after it. Needs the LLOQ of each such record (stated at import); a trailing LLOQ/2 becomes Clast, so AUClast runs to that sample and AUCinf extrapolates from it.
  - `all-zero`: every BLQ record as 0. Embedded zeros pull the areas down; at steady state a BLQ trough makes Ctau 0 and Cmin 0, which leaves swing missing.
  - `all-missing`: every BLQ record left out.
  - Use the rule the user's protocol or statistical analysis plan names, when there is one.
- λz is always fitted on measurable concentrations only, whatever the rule.
- A concentration of 0 without the BLQ flag is a measured 0, not BLQ: `nca` keeps it as 0.
- Name the rule in the report with what it does, from the Run's `blqRule` (its `name` and `description`), and how many observations were BLQ (from the import or the Dataset Profile).

## 6. Run the NCA and check the λz fits

Call `nca` with the route, `tau` when at steady state, the AUC method, and the BLQ rule when the Dataset has BLQ records. Leave `lambdaZPoints` out at first: each subject's terminal phase is then chosen by PKNCA's automatic rule (the fit with the best adjusted R², preferring more points when nearly equal, on at least three points after Cmax, or from Cmax on after an IV bolus).

Then read each subject's `lambdaZFit` and `flags`. The Run gives the criteria behind the flags in `fitCriteria`; quote them from there.

- `lambda-z-not-estimated`: no terminal phase could be fitted, so half-life and λz are missing for that subject, and so are the parameters that depend on them (after a single dose AUCinf, AUC%extrapolated, CL and Vz; at steady state the accumulation index and Vz, and also Ctau, AUCtau, Cavg and CLss when the last measurable concentration came before the end of the interval). Report the subject's other values.
- `adj-r-squared-low`: the log-linear fit is poor (adjusted R² below `fitCriteria.minAdjRSquared`). The terminal phase may be noisy or not yet reached.
- `span-ratio-short`: the fitted points cover less than `fitCriteria.minSpanRatio` half-lives, so the half-life is uncertain (Scheerans et al. 2008).
- `auc-extrapolation-high`: more than `fitCriteria.maxAucPctExtrap` percent of AUCinf is extrapolated, so AUCinf, CL and V rest mostly on the extrapolation. Regulators expect AUC0–t to cover at least 80% of AUC0–∞ (EMA 2010).
- `auctau-extrapolated` (steady state): the last measurable concentration came before the end of the interval, so Ctau and the end of AUCtau were extrapolated with λz. They are only as good as the λz fit; say so next to them.

For a flagged subject:

- Show the user the fit the Run reports (points used, first and last time, adjusted R², span ratio) and ask whether to keep it, or to fit λz on points the user chooses.
- If the user chooses points, call `nca` again with `lambdaZPoints` for those subjects: the times after the dose (the last dose, at steady state) of at least three observations with measurable concentrations (above zero and not BLQ), as the Run reports Tmax. Never choose the points yourself without the user's agreement, and never pick points to make a flag go away.
- Do not drop a flagged subject from the analysis or from the summary. Report the flag next to the subject's values instead. Excluding a subject is the user's decision, and this version of `nca` cannot do it, so tell the user when they ask.

## 7. Report

- Report every number with the Run it comes from, such as "Run 0003". When you ran `nca` more than once, report from the Run whose choices the user accepted, and say which earlier Runs it replaces.
- State the choices behind the Run: route (with the infusion duration), single dose or steady state (with tau), AUC method, the BLQ rule (step 5), and which subjects have λz points chosen by the user.
- Give per-subject results in a table, with each parameter's unit from the Run's `units`, and the clearance and volume labels from its `labels` (such as CL/F and Vz/F, or CLss and Vz).
- Give the summary statistics the Run reports (n, mean, SD, geometric mean, CV%, geometric CV%, median, range). Do not compute others. Note that they include flagged subjects.
- List the flagged subjects with their flags, and what the user decided for each.
- When the user wants a report document, call `report` with the accepted `nca` Run's id (`run`), even when it is the latest. It writes the Run's options, summary statistics, per-subject results, λz fits, flags, plots, software versions and Dataset fingerprint to `reports/` in Markdown and self-contained HTML, every number filled in from the Run. Give the user the files' paths from its output; do not retype the report's numbers in chat. It refuses an `nca` Run made before the Dataset was imported again: run `nca` again first.
- Add your narrative to the report with `narrative`: a `summary` at the top and a `discussion` near the end (flagged subjects, what the user decided, limitations). Narrative is words only: a section holding a digit is refused, because the report fills in every number from the Run; describe results without quoting them.

## References

- European Medicines Agency. Guideline on the investigation of bioequivalence. CPMP/EWP/QWP/1401/98 Rev. 1/Corr, 2010. AUC0–t should cover at least 80% of AUC0–∞.
- Purves RD. Optimum numerical integration methods for estimation of area-under-the-curve (AUC) and area-under-the-moment-curve (AUMC). J Pharmacokinet Biopharm. 1992;20(3):211–226.
- Scheerans C, Derendorf H, Kloft C. Proposal for a standardised identification of the mono-exponential terminal phase for orally administered drugs. Biopharm Drug Dispos. 2008;29(3):145–157.
- Gabrielsson J, Weiner D. Pharmacokinetic and Pharmacodynamic Data Analysis: Concepts and Applications. 5th ed. Swedish Pharmaceutical Press; 2016.
- PKNCA R package, version 0.12.1: the automatic λz rule, the fit criteria (`min.hl.r.squared`, `min.span.ratio`, `max.aucinf.pext`) and the BLQ handling options (`conc.blq`), which `nca` sets so that only the named rule applies.
