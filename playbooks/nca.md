---
name: nca
description: Non-compartmental analysis (NCA) of the Project's Dataset, single dose or steady state: checking the Dataset, choosing route, dosing interval, AUC method and λz points, flagging poor fits, handling BLQ values and reporting.
version: 1.0.0
---

# Non-compartmental analysis

Follow these steps in order. They follow standard NCA practice (Gabrielsson and Weiner 2016). Every number you report comes from a Run of a Tool; this Playbook tells you which choices to make and how to read the results, never how to calculate.

## 1. Check the Dataset first

Before the first `nca` call, find out what the Dataset holds.

- Use the Dataset Profile when your tool list has a Tool that produces it (`profile-dataset`). Otherwise use the latest `import-dataset` Run of this session: its subject, dose and observation counts, the number of observations below the LLOQ (`blq`), the route recorded with the Dataset (`route`, if any), and the units of TIME, DV and AMT.
- If you have neither, do not import the Dataset again to look at it. Ask the user what was given (route, single or repeated doses) and go on with the `nca` Run's own counts.
- Check, and tell the user about, anything that changes the analysis:
  - **Doses per subject.** One dose per subject is a single-dose NCA. Several doses per subject need a steady-state NCA over the last dose (step 3).
  - **Units.** TIME, DV and AMT must all have units; `nca` fails when one is missing. Concentration and dose units decide the units of AUC, CL and V, which the Run reports.
  - **Too few observations.** A subject with fewer than three concentrations in the terminal phase will have no λz, so no half-life and none of the parameters that depend on it (step 6).
  - **BLQ values** (see step 5).

## 2. Choose the route

The `route` argument decides how the first part of the curve is treated and how clearance and volume are named. When the Dataset records a route (given at import), leave `route` out: `nca` uses the recorded one, and a different route fails. Otherwise choose:

- `extravascular` (the default when the Dataset records no route): oral, subcutaneous, intramuscular and every other route with absorption. The Run reports CL/F and Vz/F, because the bioavailability F is unknown.
- `iv-bolus`: an intravenous bolus. C0 is back-extrapolated from the first concentrations after the dose, and the Run reports CL and Vz.
- `iv-infusion`: an intravenous infusion. Give `infusionDuration`, how long each infusion ran, in the Dataset's TIME unit; ask the user when you do not know it. The Run reports CL and Vz.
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

Concentrations below the lower limit of quantification (BLQ) are handled only by a named rule applied by a Tool and recorded in its Run, never by you.

- Never drop, replace or impute a BLQ value yourself (for example with LLOQ/2 or zero), and never ask the user to edit values so that `nca` accepts them.
- If the `nca` Tool's input offers a BLQ rule, choose it with the user, and name the rule in the report.
- If the `nca` Tool refuses a Dataset because it holds BLQ records, tell the user that this version cannot apply a BLQ rule yet, and stop the NCA there. Re-importing the Dataset without its BLQ records is the user's decision, not yours: it changes AUC and λz. If the user does so, say in the report that BLQ records were left out at import.
- Otherwise, concentrations of 0 in the Dataset are what PKNCA treats as BLQ. The areas (AUClast, AUCinf, AUCtau) and Ctau follow PKNCA's default rule: before the first measurable concentration they are kept as 0, between measurable concentrations they are dropped, and after the last measurable concentration they are kept as 0, which does not change AUClast. When the Dataset holds zeros after the dose, name this rule ("PKNCA's default BLQ rule") in the report. At steady state, also tell the user that Cmin, fluctuation and swing take zeros within the interval as measured values of 0 (a Cmin of 0 leaves swing missing).

## 6. Run the NCA and check the λz fits

Call `nca` with the route, `tau` when at steady state, and the AUC method. Leave `lambdaZPoints` out at first: each subject's terminal phase is then chosen by PKNCA's automatic rule (the fit with the best adjusted R², preferring more points when nearly equal, on at least three points after Cmax, or from Cmax on after an IV bolus).

Then read each subject's `lambdaZFit` and `flags`. The Run gives the criteria behind the flags in `fitCriteria`; quote them from there.

- `lambda-z-not-estimated`: no terminal phase could be fitted, so half-life and λz are missing for that subject, and so are the parameters that depend on them (after a single dose AUCinf, AUC%extrapolated, CL and Vz; at steady state the accumulation index and Vz, and also Ctau, AUCtau, Cavg and CLss when the last measurable concentration came before the end of the interval). Report the subject's other values.
- `adj-r-squared-low`: the log-linear fit is poor (adjusted R² below `fitCriteria.minAdjRSquared`). The terminal phase may be noisy or not yet reached.
- `span-ratio-short`: the fitted points cover less than `fitCriteria.minSpanRatio` half-lives, so the half-life is uncertain (Scheerans et al. 2008).
- `auc-extrapolation-high`: more than `fitCriteria.maxAucPctExtrap` percent of AUCinf is extrapolated, so AUCinf, CL and V rest mostly on the extrapolation. Regulators expect AUC0–t to cover at least 80% of AUC0–∞ (EMA 2010).
- `auctau-extrapolated` (steady state): the last measurable concentration came before the end of the interval, so Ctau and the end of AUCtau were extrapolated with λz. They are only as good as the λz fit; say so next to them.

For a flagged subject:

- Show the user the fit the Run reports (points used, first and last time, adjusted R², span ratio) and ask whether to keep it, or to fit λz on points the user chooses.
- If the user chooses points, call `nca` again with `lambdaZPoints` for those subjects: the times after the dose (the last dose, at steady state) of at least three observations with concentrations above zero, as the Run reports Tmax. Never choose the points yourself without the user's agreement, and never pick points to make a flag go away.
- Do not drop a flagged subject from the analysis or from the summary. Report the flag next to the subject's values instead. Excluding a subject is the user's decision, and this version of `nca` cannot do it, so tell the user when they ask.

## 7. Report

- Report every number with the Run it comes from, such as "Run 0003". When you ran `nca` more than once, report from the Run whose choices the user accepted, and say which earlier Runs it replaces.
- State the choices behind the Run: route (with the infusion duration), single dose or steady state (with tau), AUC method, the BLQ rule (step 5), and which subjects have λz points chosen by the user.
- Give per-subject results in a table, with each parameter's unit from the Run's `units`, and the clearance and volume labels from its `labels` (such as CL/F and Vz/F, or CLss and Vz).
- Give the summary statistics the Run reports (n, mean, SD, geometric mean, CV%, geometric CV%, median, range). Do not compute others. Note that they include flagged subjects.
- List the flagged subjects with their flags, and what the user decided for each.

## References

- European Medicines Agency. Guideline on the investigation of bioequivalence. CPMP/EWP/QWP/1401/98 Rev. 1/Corr, 2010. AUC0–t should cover at least 80% of AUC0–∞.
- Purves RD. Optimum numerical integration methods for estimation of area-under-the-curve (AUC) and area-under-the-moment-curve (AUMC). J Pharmacokinet Biopharm. 1992;20(3):211–226.
- Scheerans C, Derendorf H, Kloft C. Proposal for a standardised identification of the mono-exponential terminal phase for orally administered drugs. Biopharm Drug Dispos. 2008;29(3):145–157.
- Gabrielsson J, Weiner D. Pharmacokinetic and Pharmacodynamic Data Analysis: Concepts and Applications. 5th ed. Swedish Pharmaceutical Press; 2016.
- PKNCA R package, version 0.12.1: the automatic λz rule, the fit criteria (`min.hl.r.squared`, `min.span.ratio`, `max.aucinf.pext`) and the default BLQ rule (`conc.blq`).
