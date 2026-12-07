---
name: model-building
description: Building a Population PK Model of the Project's Dataset: Profile and NCA first, then base structure, between-subject variability, residual error and covariates, reading each Diagnostic Summary, comparing and selecting Models, Custom Models, published sources that disagree, and the Population PK report.
version: 1.0.0
---

# Building a Population PK Model

Follow these steps in order. They follow common practice in population PK analysis (Mould and Upton 2012 and 2013; Byon et al. 2013; FDA 2022). Every number you report comes from a Run of a Tool; this Playbook tells you which choices to make and how to read the results, never how to calculate. The user decides what the analysis assumes: ask when a choice below says so, and tell the user what each step found before the next.

## 1. Know the Dataset first

- Run `profile-dataset` once, unless this session already has a Profile of the current Dataset. Read the subject, dose and observation counts, doses per subject, the route recorded with the Dataset, the BLQ records, each covariate column with its unit and missing values, and the sampling times, which tell you what the data can support: sparse sampling or few subjects support fewer compartments and fewer random effects.
- Run an NCA with `nca` before the first fit, following the nca Playbook (read it if you have not). Its typical clearance, volume and half-life tell you which structures are plausible, and its flags show subjects with too few samples. Do not report NCA results as Model results.
- A covariate column with missing values cannot be used in a Model: pk-harness does not impute. Tell the user which columns have gaps.

## 2. Settle how every Model is fitted

These are the fitting Tools' inputs, not part of a Model. Keep them the same for every Model you will compare: Models fitted to another Dataset, with another estimation method or another BLQ handling, have objective functions on different scales, and pk-harness refuses to compare them.

- `estimation`: `focei` (the default). Use `saem`, which is seeded (`seed`) so that it repeats exactly, when FOCEi fails or stalls on a complex Model, and then use SAEM for the Models you compare.
- `blq`, required when the Dataset has BLQ records: `censored` keeps each BLQ record in the likelihood as below its LLOQ (the M3 method; Beal 2001), which avoids the bias of leaving them out when they are more than a few percent of the observations; `drop` leaves them out. Ask the user, suggesting `censored`.
- `infusionDuration`: for an `iv-infusion` Dataset without a DUR column, every infusion's duration; ask the user when you do not know it.
- `basedOn`: the Model each new one is derived from, as a Model reference (`0007`, or `0012/two-cmt` for a Candidate Model). Always give it, so that the Model History shows how the Model was built.

## 3. Fit a base Model, and its structural alternatives

- Start simple with `fit-model`, giving each Model a short `label` in its Specification (such as `base` or `wt-on-cl`): one compartment; first-order absorption for an extravascular Dataset (none for IV boluses and infusions); linear elimination; between-subject variability on CL and VC; proportional residual error, or combined when many concentrations lie near the LLOQ. Leave initial values out: R derives them from the Dataset and the Run records how.
- Fit structural alternatives side by side with `fit-models`, each a Candidate Model with a name of its own and `basedOn` the base Model: two compartments when concentrations fall in more than one phase; an absorption lag, or zero-order absorption, when the absorption phase is poorly fitted; Michaelis–Menten elimination only when the doses span a range wide enough to show it. Its comparison table lists the candidates by AIC; a failed candidate is reported with its error while the others are kept.
- Structures that do not nest are chosen by AIC and BIC (lower is better) together with their diagnostics (step 4), never by objective function alone.

## 4. Check every fit, and diagnose the Models you keep

Read each fit's result before building on it:

- `convergence`: a failed covariance step leaves the RSE and CI not calculated (NC); a large condition number (above about 1000) or warnings mean the Model may be over-parameterised. Tell the user and simplify before going on.
- RSE: a typical value with an RSE above about 50%, or a CI reaching implausible values, is poorly estimated by these data.
- Shrinkage above about 20 to 30% means the data say little about that parameter in each subject: individual estimates, and diagnostics drawn from them, are unreliable, and the variability may not be needed (Savic and Karlsson 2009).

Then call `diagnose-model` with the Model you will build on (and any candidate you are still choosing between). Read its Diagnostic Summary; it judges nothing, so weigh what you read against the size of the effect, since with many observations a small misfit has a small p-value:

- **CWRES** (Nguyen et al. 2017): the mean near 0, the SD near 1 and about 5% beyond ±2. A small `slopePValue` or `binsPValue` against time is structural misfit: look at the bins' means, where a run of positive means early (observations above predictions) points to absorption or a missing peripheral compartment, and late to elimination. A trend against the population prediction points to the residual error model or to nonlinearity.
- **NPDE** (Brendel et al. 2006): a small global p-value says the Model does not describe the data's distribution; the mean test points to bias, the variance test to variability or residual error of the wrong size, the normality test to the error model's shape.
- **Shrinkage**: as above; ε shrinkage is reported here.
- **Prediction errors**: bias and precision of PRED and IPRED. IPRED is expected to do much better than PRED; a large PRED bias is misfit of the typical curve.
- **VPC** (Bergstrand et al. 2011): the share of observations outside the prediction interval should be near the interval's complement (about 10% for a 90% interval), and each observed percentile within its confidence interval. Misses in the early bins point to absorption, in the late bins to elimination, and of the outer percentiles (5th and 95th) alone to the size of the variability. When observations were censored, compare the observed and simulated shares below the LLOQ.
- **Plots**: the plots are the Run's files. You are shown them only when the Dataset is public or simulated and the connection can carry images; otherwise point the user to them by path, and never describe a plot you were not shown.

Tell the user what the diagnosis shows and what you propose next.

## 5. Between-subject variability

- Add variability to another parameter (such as KA or VP) only when the diagnostics or the data support it, and fit it as a new Model `basedOn` the last one.
- Remove variability whose shrinkage is high or whose CV is very small: it is not supported.
- Correlate random effects (`correlations`) only when both are well estimated and the user agrees.

## 6. Residual error

- Choose between additive, proportional and combined error by the CWRES and NPDE against the population prediction, and by AIC. Concentrations spanning orders of magnitude rarely have an additive error alone.

## 7. Covariates

Only once the structure, variability and residual error are settled.

- Propose covariates that are physiologically plausible, each with its reason, before testing any: body size on clearance and volume (a power form, centred on the median, the default reference); renal function on the clearance of a drug cleared by the kidneys; age, or maturation in children; and categorical ones such as sex or formulation when there is a reason. Ask the user to approve the list.
- When published sources disagree about a covariate (one finds an effect that another does not, or they report different sizes), lay out the disagreement for the user with each source, and let the user decide whether to test it (D40). You have no web access: name the sources you know as such, and use those the user gives. Never settle a disagreement yourself.
- Fit each covariate as a new Model `basedOn` the Model without it, then call `compare-models` with the Model without it first. For Models that differ only by covariate effects it reports the likelihood-ratio test. Add effects one at a time while the best one's p-value is below 0.05 (forward inclusion); then remove, one at a time, each effect whose removal's p-value is 0.01 or more (backward elimination). Keep an effect only when it is also plausible in size and precisely estimated, and say how much variability it explains.
- To test several approved effects at once, `covariate-search` runs the whole forward inclusion and backward elimination in one Run from a base Model fitted from a Specification (not a Custom Model), fitting each step's Models as the base Model was fitted; every Model it fits is a Candidate Model of that Run in the Model History. It does not choose the Current Model: diagnose the Model it selects, and select it as in step 8.
- Do not choose covariates from plots of individual estimates when their shrinkage is high.

## 8. Compare and select

- `compare-models` also shows the change in objective function, AIC, BIC and estimated parameters for Models that are not nested.
- Choose by, in this order: diagnostics that show no important misfit, plausible and precisely estimated parameters, parsimony, then the statistics. Tell the user which Model you propose and why, including what the others showed.
- `select-model` makes the Model the Current Model with the reason; the user is always asked first. Give the reason the user agreed to. Choosing an earlier Model rolls the Model History back without deleting anything.

## 9. Custom Models

- Use `fit-custom-model` only for a structure a Model Specification cannot express, such as transit compartments, parallel absorption or target-mediated disposition. Say so to the user first, and why.
- A Custom Model is always flagged in reports; its `label` is an input of the Tool. Its text must give every initial value, and doses enter the first compartment it defines. The text is checked against an allow-list and never run as R code; a refusal names each line and why.
- pk-harness cannot diagnose Custom Models yet: tell the user that their evaluation rests on the fit's own results.

## 10. Report

- Report every number with the Run it comes from, such as "Run 0007", and the Model by its reference.
- When the user wants a report document, call `report` with `model` (the Model's reference), `diagnosis` (its latest diagnosis Run, when it has one) and `selection` (the select-model Run that chose it, when one did). Add your narrative by section: `summary`, `diagnostics` (what the Diagnostic Summary shows), `modelBuilding` (how the Model was arrived at, and why it was chosen over the others tried) and `discussion` (limitations, open questions and the disagreements the user settled). Narrative is words only: a section holding a digit is refused, because the report fills in every number from the Runs; describe results without quoting them, such as "clearance increases with body weight".
- Give the user the paths from the report's output; do not retype its numbers in chat.

## References

- Beal SL. Ways to fit a PK model with some data below the quantification limit. J Pharmacokinet Pharmacodyn. 2001;28(5):481–504.
- Bergstrand M, Hooker AC, Wallin JE, Karlsson MO. Prediction-corrected visual predictive checks for diagnosing nonlinear mixed-effects models. AAPS J. 2011;13(2):143–151.
- Brendel K, Comets E, Laffont C, Laveille C, Mentré F. Metrics for external model evaluation with an application to the population pharmacokinetics of gliclazide. Pharm Res. 2006;23(9):2036–2049.
- Byon W, Smith MK, Chan P, et al. Establishing best practices and guidance in population modeling: an experience with an internal population pharmacokinetic analysis guidance. CPT Pharmacometrics Syst Pharmacol. 2013;2:e51.
- Mould DR, Upton RN. Basic concepts in population modeling, simulation, and model-based drug development. CPT Pharmacometrics Syst Pharmacol. 2012;1:e6; part 2, 2013;2:e38.
- Nguyen THT, Mouksassi MS, Holford N, et al. Model evaluation of continuous data pharmacometric models: metrics and graphics. CPT Pharmacometrics Syst Pharmacol. 2017;6(2):87–109.
- Savic RM, Karlsson MO. Importance of shrinkage in empirical Bayes estimates for diagnostics: problems and solutions. AAPS J. 2009;11(3):558–569.
- US Food and Drug Administration. Population Pharmacokinetics: Guidance for Industry. 2022.
