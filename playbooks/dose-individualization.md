---
name: dose-individualization
description: One patient's Dosing Range from the Published Models in the library (TDM drugs such as vancomycin): reading the library, checking the patient belongs to each Model's population, asking for every missing input, a priori or Bayesian with measured levels, targets with their sources, presenting a Dosing Range, never one dose, and handing disagreements between Models to the user. Not for clinical use.
version: 1.1.0
---

# Individualizing a dose

Follow these steps in order. They follow model-informed precision dosing as the literature describes it (Sheiner et al. 1979; Darwich et al. 2017; Keizer et al. 2018) and the Bayesian dosing that the vancomycin consensus guideline recommends (Rybak et al. 2020). Every number you report comes from a Run of a Tool; this Playbook tells you which choices to make and how to read the results, never how to calculate. Never compute a dose, a clearance or an exposure yourself (ADR-0001).

These results are for research and teaching. They are not for clinical use (D2): say so first whenever you present a Dosing Range, and never present one as the dose to give a patient.

## 1. Read the library first

- Call `published-models` without a drug to see which drugs the library holds, then with the drug. Dose only from a Published Model in the library: never from a Model you know of, recall or would build, and never from a fitted Model of the Project (D39). If the drug is not in the library, say so and stop.
- Read each Model's source, population, inputs, covariates and documented defaults, and the drug's targets with their sources and its practical Regimens.

## 2. Check that the patient belongs to the population

- Compare the patient with each Model's population: who was studied, who was excluded, and the ranges of age, weight, renal function and the other covariates. Tell the user, before dosing, when the patient was excluded from the studied population (such as a child, a patient on dialysis or in intensive care when the paper excluded them) or lies outside a range.
- When the patient does not belong to any Model's population, say so and let the user decide whether to go on. A Dosing Range for such a patient is extrapolated; `individualize-dose` warns of each value outside a range, and you pass every warning on in words.
- Leave `models` out unless the user chooses Models: the Tool then uses every Model whose population takes the patient, and lists in `selection.leftOut` each Model it left out with the ranges the patient lies outside. Tell the user which Models were used and which were left out. When no population takes the patient, the Tool uses every Model and warns: say so. Without `models` the patient needs every Model's inputs; when the user does not have one, ask whether to name only the Models that do not need it.

## 3. Ask for every input; never guess one

- Ask the user for each input the Model needs, with its unit: age, sex, weight, height, serum creatinine (in mg/dL or µmol/L), dialysis, as `published-models` lists them. Never assume a value, a unit or a typical patient (D39).
- When the paper documents a default for an input the user does not have, the Tool uses it and reports it with the paper's words; tell the user which default was used. An input with no documented default is refused: ask for it.
- Ask for the doses given (amount, start and infusion duration) and the measured levels (concentration with its unit, or the limit for a level below it), each at a day of treatment and a 24-hour clock time: day 1 is the day of the first dose given here. Never ask for or record a date, a name or any identifier of the patient (D36).

## 4. A priori or Bayesian

- With measured levels, the Tool estimates the patient's own parameters by maximum a posteriori, which is preferred over an a priori range from covariates alone. Give every level with the doses before it; a level below the limit of quantification is kept as censored.
- Check how well the Model fits the levels: compare each level's observed value with the individual prediction (`fit`), and the patient's parameters with the typical ones. A large gap between observed and individual predictions, or parameters far from the typical, means the Model may not describe this patient: tell the user, and present the range as uncertain.
- Without levels, the range is a priori: say so, and that it should be revised once levels are measured.

## 5. Targets with their sources

- Use the drug's targets from the library and state each with its source. When the user's protocol differs, give their targets in `targets`, each with the source they name (the protocol or a guideline); never invent a target or a source.
- When sources disagree, lay out each with its source and let the user decide (D40).

## 6. Dose and present the Dosing Range

- Call `individualize-dose` with the drug, the patient and, when the user wants it, `uncertainty` (a thousand samples by default) for each dose's probability of meeting every target. It reads no Dataset and runs in any Project.
- Present a Dosing Range per interval, never one dose: the doses on the drug's step whose steady-state exposure meets every target, with their predicted exposure and, with uncertainty, their probability of meeting the targets. Where no dose meets them, say so and give the nearest doses with their exposure. The choice within a range is the user's.
- Say that the range is for maintenance at steady state (no loading dose), and pass on every warning and extrapolation in words.
- Start with "Not for clinical use", and cite the Run, such as "Run 0021", for every number.

## 7. When the Models disagree

- With several Models, `agreement` says per interval whether their Dosing Ranges agree: the doses in every Model's range, or a disagreement (their ranges share no dose, or one Model finds a range and another none).
- When they agree, give the shared doses and still show each Model's own range.
- When they disagree, lay out each Model with its source, population and Dosing Range, say how the patient compares with each population, and let the user decide which Model to follow (D40). Never average the ranges, never pick a Model yourself and never present one range as the answer; the user chooses.

## References

- Darwich AS, Ogungbenro K, Vinks AA, et al. Why has model-informed precision dosing not yet become common clinical reality? Lessons from the past and a roadmap for the future. Clin Pharmacol Ther. 2017;101(5):646–656.
- Keizer RJ, ter Heine R, Frymoyer A, Lesko LJ, Mangat R, Goswami S. Model-informed precision dosing at the bedside: scientific challenges and opportunities. CPT Pharmacometrics Syst Pharmacol. 2018;7(12):785–787.
- Rybak MJ, Le J, Lodise TP, et al. Therapeutic monitoring of vancomycin for serious methicillin-resistant Staphylococcus aureus infections: a revised consensus guideline and review. Am J Health Syst Pharm. 2020;77(11):835–864.
- Sheiner LB, Beal S, Rosenberg B, Marathe VV. Forecasting individual pharmacokinetics. Clin Pharmacol Ther. 1979;26(3):294–305.
