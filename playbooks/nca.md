---
name: nca
description: Non-compartmental analysis (NCA) of the Project's Dataset: checking the Dataset, choosing route, AUC method and λz points, flagging poor fits, handling BLQ values and reporting.
version: 1.0.0
---

# Non-compartmental analysis

Follow these steps in order. Every number you report comes from a Run of a Tool; this Playbook tells you which choices to make and how to read the results, never how to calculate.

## 1. Check the Dataset first

Before the first `nca` call, find out what the Dataset holds.

- Use the Dataset Profile when your tool list has a Tool that produces it (`profile-dataset`). Otherwise use the latest `import-dataset` Run of this session: its subject, dose and observation counts, and the units of TIME, DV and AMT.
- If you have neither, do not import the Dataset again to look at it. Ask the user what was given (route, single or repeated doses) and go on with the `nca` Run's own counts.
- Check, and tell the user about, anything that changes the analysis:
  - **Doses per subject.** The `nca` Tool analyses one dose per subject. When a subject has several doses, the Run fails with that reason: tell the user, and do not try to split the Dataset yourself.
  - **Units.** TIME, DV and AMT must all have units; `nca` fails when one is missing. Concentration and dose units decide the units of AUC, CL and V, which the Run reports.
  - **Too few observations.** A subject with fewer than three concentrations in the terminal phase will have no λz, so no half-life, AUCinf, CL or V.
  - **BLQ values** (see step 4).

## 2. Choose the route

The `route` argument decides how the first part of the curve is treated and how clearance and volume are named.

- `extravascular` (the default): oral, subcutaneous, intramuscular and every other route with absorption. The curve starts at zero at the dose time, and the Run reports CL/F and Vz/F, because the bioavailability F is unknown.
- `iv-bolus`: an intravenous bolus. C0 is back-extrapolated from the first concentrations after the dose, and the Run reports CL and Vz.
- If the user or the Dataset does not say the route, ask. Never assume `iv-bolus`: applied to an oral dose it invents a C0 and reports CL and V as if F were 1.
- This version of `nca` has no IV infusion route. For an infusion, tell the user; do not pass it as a bolus.

## 3. Choose the AUC method

- `linear-up-log-down` (the default, and PKNCA's): the linear trapezoidal rule while concentrations rise or stay level, the logarithmic rule while they fall. Use it unless the user asks otherwise: the linear rule overestimates the area on the exponential decline, more so the sparser the samples (Purves 1992).
- `linear`: the linear trapezoidal rule throughout. Use it when the user asks, for example to match an earlier analysis or a protocol that names it.
- Say which method you used in the report.

## 4. Handle BLQ values by a named rule

Concentrations below the lower limit of quantification (BLQ) are handled only by a named rule applied by a Tool and recorded in its Run, never by you.

- Never drop, replace or impute a BLQ value yourself (for example with LLOQ/2 or zero), and never ask the user to edit values so that `nca` accepts them.
- If the `nca` Tool's input offers a BLQ rule, choose it with the user, and name the rule in the report.
- If the `nca` Tool refuses a Dataset because it holds BLQ records, tell the user that this version cannot apply a BLQ rule yet, and stop the NCA there.
- Otherwise, concentrations of 0 in the Dataset are what PKNCA treats as BLQ, under its default rule: before the first measurable concentration they are kept as 0, between measurable concentrations they are dropped, and after the last measurable concentration they are kept as 0, which does not change AUClast. When the Dataset holds zeros after the dose, name this rule ("PKNCA's default BLQ rule") in the report.

## 5. Run the NCA and check the λz fits

Call `nca` with the route and AUC method. Leave `lambdaZPoints` out at first: each subject's terminal phase is then chosen by PKNCA's automatic rule (the fit with the best adjusted R², preferring more points when nearly equal, on at least three points after Cmax, or from Cmax on after an IV bolus).

Then read each subject's `lambdaZFit` and `flags`. The Run gives the criteria behind the flags in `fitCriteria`; quote them from there.

- `lambda-z-not-estimated`: no terminal phase could be fitted, so half-life, λz, AUCinf, AUC%extrapolated, CL and V are missing for that subject. Report the subject's Cmax, Tmax and AUClast only.
- `adj-r-squared-low`: the log-linear fit is poor (adjusted R² below `fitCriteria.minAdjRSquared`). The terminal phase may be noisy or not yet reached.
- `span-ratio-short`: the fitted points cover less than `fitCriteria.minSpanRatio` half-lives, so the half-life is uncertain (Scheerans et al. 2008).
- `auc-extrapolation-high`: more than `fitCriteria.maxAucPctExtrap` percent of AUCinf is extrapolated, so AUCinf, CL and V rest mostly on the extrapolation. Regulators expect AUC0–t to cover at least 80% of AUC0–∞ (EMA 2010).

For a flagged subject:

- Show the user the fit the Run reports (points used, first and last time, adjusted R², span ratio) and ask whether to keep it, or to fit λz on points the user chooses.
- If the user chooses points, call `nca` again with `lambdaZPoints` for those subjects: the times after the dose of at least three observations with concentrations above zero, as the Run reports Tmax. Never choose the points yourself without the user's agreement, and never pick points to make a flag go away.
- Do not drop a flagged subject from the analysis or from the summary. Report the flag next to the subject's values instead. Excluding a subject is the user's decision, and this version of `nca` cannot do it, so tell the user when they ask.

## 6. Report

- Report every number with the Run it comes from, such as "Run 0003". When you ran `nca` more than once, report from the Run whose choices the user accepted, and say which earlier Runs it replaces.
- State the choices behind the Run: route, AUC method, the BLQ rule (step 4), and which subjects have λz points chosen by the user.
- Give per-subject results in a table, with each parameter's unit from the Run's `units`, and the clearance and volume labels from its `labels` (CL/F and Vz/F after an extravascular dose).
- Give the summary statistics the Run reports (n, mean, SD, geometric mean, CV%, geometric CV%, median, range). Do not compute others. Note that they include flagged subjects.
- List the flagged subjects with their flags, and what the user decided for each.

## References

- European Medicines Agency. Guideline on the investigation of bioequivalence. CPMP/EWP/QWP/1401/98 Rev. 1/Corr, 2010. AUC0–t should cover at least 80% of AUC0–∞.
- Purves RD. Optimum numerical integration methods for estimation of area-under-the-curve (AUC) and area-under-the-moment-curve (AUMC). J Pharmacokinet Biopharm. 1992;20(3):211–226.
- Scheerans C, Derendorf H, Kloft C. Proposal for a standardised identification of the mono-exponential terminal phase for orally administered drugs. Biopharm Drug Dispos. 2008;29(3):145–157.
- Gabrielsson J, Weiner D. Pharmacokinetic and Pharmacodynamic Data Analysis: Concepts and Applications. 5th ed. Swedish Pharmaceutical Press; 2016.
- PKNCA R package, version 0.12.1: the automatic λz rule, the fit criteria (`min.hl.r.squared`, `min.span.ratio`, `max.aucinf.pext`) and the default BLQ rule (`conc.blq`).
