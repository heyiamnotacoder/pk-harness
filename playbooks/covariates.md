---
name: covariates
description: Covariates in a Population PK Model: proposing plausible covariate effects with reasons and forms, checking them against the literature you know, laying out disagreements for the user, and running covariate-search only on the list the user approves.
version: 1.0.0
---

# Covariates

Follow these steps in order. They follow standard covariate model building (Mould and Upton 2013; stepwise covariate modelling, Jonsson and Karlsson 1998). The user decides which effects are tested: you propose them with reasons, the user approves the list, and the harness asks the user again before every `covariate-search` call. Every number you report comes from a Run of a Tool; this Playbook tells you which choices to make and how to read the results, never how to calculate.

## 1. Start from a base Model worth extending

- The search starts from one fitted Model, `basedOn`: a Model Specification (not a Custom Model) fitted to the Project's current Dataset. If the Dataset was imported again since, fit the base Model again first.
- Its structure, between-subject variability and residual error should already be settled, with acceptable diagnostics (`diagnose-model`). Covariates do not repair a structural misfit.
- Every Model of the search is fitted as the base Model was (estimation method, seed, BLQ handling, infusion duration), so its likelihood-ratio tests compare objective functions on one scale. Choose those settings when fitting the base Model, not later.
- The base Model's own covariate effects are kept and never tested. Effects fixed by theory, such as allometric exponents fixed at 0.75 and 1, belong in the base Model, since a tested effect is always estimated.

## 2. Know the covariate columns

- Run `profile-dataset` once, unless this session already has a Profile of the current Dataset. Read each covariate column's unit and missing values, and how many subjects there are.
- A column with a missing value for a subject with observations cannot be used: pk-harness does not impute. Tell the user which columns have gaps; they can fill them in and import the Dataset again.
- A covariate that barely varies between subjects (the Profile gives each numeric column's spread), or a category with very few subjects, cannot show an effect. The Profile does not count subjects per category: ask the user how the categories are distributed before proposing a categorical effect.
- Covariates that measure much the same thing (weight, body surface area and lean body weight; creatinine clearance, which is computed from weight and age) compete for the same effect. Propose one of them on a parameter, and say which and why.
- Do not choose covariates from plots of individual estimates against covariates when the Diagnostic Summary's η shrinkage for that parameter is high (above about 30%): the plots then hide or invent relationships (Savic and Karlsson 2009).

## 3. Propose effects, each with its reason

Propose only effects that are physiologically plausible for this drug, each as a Model Specification writes one (`parameter`, `column`, `form`, optional `reference`) with its `reason`. The forms are: `power`, (x/ref)^θ; `linear`, 1 + θ·(x − ref); `exponential`, exp(θ·(x − ref)); and `categorical`, a factor exp(θ) for each code other than the reference. Continuous covariates are centred on `reference`, the median by default. A `categorical` effect needs its `reference`: the numeric code of the reference category.

- **Body size** on clearance and volumes: `power`, centred on the median (Anderson and Holford 2008). Theory expects exponents near 0.75 for clearance and 1 for volume; the search estimates them.
- **Renal function** (creatinine clearance or eGFR) on the clearance of a drug cleared mainly by the kidneys: `power` or `linear`, centred on the median.
- **Age** in adults, on clearance: `linear` or `power`. Maturation in neonates and infants needs a sigmoid function that these forms do not have: say so, and suggest a Custom Model if it matters.
- **Categories** such as sex, formulation, a genotype or a co-medication that changes the drug's metabolism: `categorical`, with the code of the most common category as the reference (ask the user which it is when you do not know).
- Use the column's unit when giving a numeric `reference`: the Profile lists it.
- At most one form of a column on a parameter, and at most 24 effects in one search. The search's Models multiply with the number of effects (its preview gives the most it can fit), so propose the effects with a reason, not every column.

## 4. Check them against the literature you know (D40)

- You have no web access. Name the sources you know (authors, year, drug), say that you cite them from memory, and say when you are unsure. Never invent a reference or a number from one. Prefer the sources the user gives.
- When sources disagree about a covariate (one finds an effect that another does not, or they report very different sizes), lay out the disagreement for the user: each source, what it found and in which population. Do not settle it yourself; the user decides whether to test the effect.

## 5. Ask the user to approve the list

- Show the effects as a table: effect (such as CL~WT), form, reference, reason and the sources behind it.
- Give the levels: forward inclusion adds an effect while its p-value is below 0.05, and backward elimination removes one while its p-value is 0.01 or more. An analysis plan may set others (`forward`, `backward`; the backward level is at most the forward one). Use the plan's levels when the user gives a plan; never change a level to keep or drop a particular effect.
- The user may remove, add or change effects. Run the search only on the list the user approved, as approved.

## 6. Run the search

- Call `covariate-search` with `basedOn`, the approved effects in the order the user approved them (ties go to the effect listed first), each with its `reason`, and the levels. The search fails if it runs longer than `timeLimitMinutes` (240 by default); its preview gives the most Models it can fit, so ask the user for a longer limit when a long list of effects needs one.
- The harness shows the user the call's preview (the base Model, each effect with its reason, the levels and the most Models it can fit) and runs the search only if the user approves. If the user declines, do not call it again unchanged: ask what to change.
- A call that comes back blocked names what stops it, such as a column the Dataset does not have or that lacks a value for some subjects, a parameter the Model does not have, a categorical effect without its reference code, an effect the base Model already has, a Custom base Model, or a base Model fitted to another Dataset. Fix what is yours to fix (such as the base Model reference), and ask the user before changing the list of effects.

## 7. Read the results

- The Run reports each step's tests: the Model with the effect added or removed, its objective function, the likelihood-ratio statistic, its degrees of freedom and p-value. A Model fitted by an earlier step is reused, not fitted again. A Model whose fit failed has no test and is never chosen: tell the user which ones failed and why.
- The selected Model is a Candidate Model of the search's Run (`<run>/<name>`), in the Model History. The search does not change the Current Model.
- Before recommending the selected Model, run `diagnose-model` on it and check that each kept effect is plausible in size and direction (an allometric exponent far from 0.75, a large relative standard error or a sign against physiology deserve a remark), and report how much between-subject variability the kept effects explain: the between-subject variability (CV%) of the parameters they change, in the selected Model (the search's `selectedModel`) against the base Model's fit.
- Stepwise selection on the same data overstates the size and significance of the effects it keeps, most with few subjects (Ribbing and Jonsson 2004). Say so when you report them.
- To make the selected Model the Current Model, call `select-model` with the reason; it asks the user.
