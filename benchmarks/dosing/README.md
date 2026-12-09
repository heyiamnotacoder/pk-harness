# Dose individualization validation (validation arm 4)

Checks that the Dosing Ranges and exposures `individualize-dose` gives agree with what the source papers of the library's Published Models say of their own patients (ROADMAP, Publication, arm 4; milestone 5 spec, issue #95; M5-5, issue #100).

## How to run

With R, the pinned R packages and Model fitting's packages installed (`pkh doctor`), from the repository root:

```sh
pnpm benchmark:dosing                                   # every case, about 10 s
pnpm benchmark:dosing --cases buelga-typical-patient    # some cases
```

Each run adds `results/<start>-<platform>-<arch>.json` (every case's patient as the Model saw them, its warnings and its checks, the case file's version, sources and tolerances, the library's fingerprint, the pk-harness, individualize-dose, R and R package versions, the commit, and the machine) and rewrites `results/summary.md` from it. The command exits 1 when a Run fails or a check disagrees with its paper. The same run is part of `pnpm check` (`packages/benchmark/tests/dosing.test.ts`), which also checks that the cases cover every Published Model in the library, so CI fails when a change to the Tool or the library moves a Dosing Range away from its paper. V1-2's validation report reads the results files here.

## The cases

`cases.json` lists each case: an `individualize-dose` input for the paper's patient, a priori, and its checks. Each check names its source and where in it, says how its expected value follows from the paper when the paper does not print it as is, and is one of:

- **exposure**: a dose's exposure for a target, against the paper's, within a named tolerance;
- **status**: a dose in, below or above the Dosing Range, as the paper says of it;
- **range**: the Dosing Range against the doses the paper's numbers imply for the targets (`from`, `to`): it must hold every dose of the drug's grid clearly inside those limits and none clearly outside, "clearly" being the relative tolerance, so a limit that falls near a grid dose does not decide the check.

Each tolerance is defined once, with its reason. Where pk-harness is expected to differ from the paper, the check says why, with the evidence, and what pk-harness should give instead (an exposure, judged by the same tolerance, or a placement) in `explained`: it then agrees only while it is outside the paper's tolerance and gives what the explanation says, so an explanation that no longer holds fails the run. Change a value, a tolerance or an explanation only with a new version of the file, and never widen a tolerance without saying why in its reason (PLAN.md).

| Case | Model | Patient | From the paper | Checks |
|---|---|---|---|---|
| `buelga-typical-patient` | Buelga 2005, vancomycin | 50 y, 65 kg man, creatinine clearance 90 mL/min | "A typical patient would require a mean dosage of 45 mg/kg/day ... to attain an area under the curve of 500 mg/liter · h" (Discussion) | AUC24 of 1000 mg every 8 h; Dosing Ranges every 8, 12 and 24 h for AUC24 400 to 600 |
| `purwonugroho-crcl-60`, `-80`, `-100` | Purwonugroho 2012, vancomycin | 50 y, creatinine clearance 60, 80 and 100 mL/min | 1 g every 12 h "seems to be suitable" at 60 and 80 mL/min for a trough of 15 to 20 mg/L, and "more aggressive dose might be needed" at 100 (Discussion; Figure 6) | 1 g every 12 h in, in and below the Dosing Range |
| `rosario-crcl-105`, `-25` | Rosario 1998, gentamicin | 50 y, 70 kg, 1.70 m, albumin 40 g/L, creatinine clearance 105 and 25 mL/min | The once-daily nomogram's 7 mg/kg every 24 and 48 h gives "very high peaks and low troughs" (Discussion; Figure 2a, 2b) | Peak and trough of 480 mg; 480 mg in the Dosing Range for a peak above 7 and a trough below 2 mg/L |
| `matthews-standard-patient` | Matthews 2004, gentamicin | The standard patient: 40 y, 70 kg man, renal function 1 (CL 4.70 L/h, Table 5) | The target concentration intervention goals, AUC24 70 to 100 mg·h/L with a peak above 10 mg/L (Methods) | Dosing Range every 24 h |

How they were chosen:

- Every Published Model in the library has a case, from its own paper's full text (all four are open access in PubMed Central). A paper's patients are written as the library's inputs: where it gives a creatinine clearance rather than a serum creatinine, the creatinine that gives that clearance by the paper's Cockcroft and Gault equation, for a weight near its population's; where it gives no sex, a man.
- Doses are on the library's grid (vancomycin in 250 mg steps, gentamicin in 40 mg), infused as the library's drug files say. Where a paper's dose is off the grid (Rosario's 7 mg/kg is 490 mg), the nearest grid dose is used and the paper's concentrations scaled to it, the Models being linear.
- Every case is a priori: none of the papers gives a worked Bayesian example with measured levels. Maximum a posteriori estimation is checked by `packages/core/tests/individualize-dose.test.ts` against a hand-coded objective.
- **Matthews et al. 2004** gives no worked dosing example or dosing table. Its case takes the paper's standard patient's clearance (Table 5) and its dosing goals (Methods), as its Introduction does when it equates an average steady-state concentration of 3 mg/L with an AUC of 72 mg·h/L.
- **Buelga et al. 2005, Figure 2** (1 g every 12 h) is not a case: it shows the mean of 1000 simulated patients over the first 72 hours, not steady state, and not the typical patient.
- **Kirkpatrick et al. 1999** is the source of the gentamicin targets, not of a Published Model (`library/README.md` says why): its starting-dose table (Table 2) would test Matthews et al.'s Model against another paper's patients and dosing rules, so it is not a case.
- **Rosario et al. 1998, Figure 2c and 2d** (the "traditional" nomogram) are not cases: their doses come from Thomson et al. 1996 (J Antimicrob Chemother 38:885–893), whose full text is not open access, and the paper does not print them.

## What validation found

`figures.R` computes, in base R from the transcribed parameters, the concentrations the papers' figures show for regimens `individualize-dose` does not give; the explained differences cite it, and `packages/benchmark/tests/dosing.test.ts` checks that it still prints the numbers they cite.

- **Purwonugroho et al.'s Figure 6 is not at steady state.** Its caption says steady state, but its three curves are the fifth dose of 1 g every 12 h from no drug: the transcribed Model gives troughs of 19.3, 13.9 and 10.4 mg/L and peaks of 48.4, 43.3 and 39.8 mg/L there, matching the figure's 19.3, 13.6 and 10.3 and about 48, 43.5 and 40 mg/L. The paper's "suitable at 60 mL/min" was judged from that fifth dose; at steady state the trough is about 22.8 mg/L, above the 15 to 20 mg/L it was judged against, so pk-harness puts 1 g every 12 h above the Dosing Range there. The transcription itself agrees with the figure.
- **Rosario et al.'s Figure 2 peaks match 1-hour infusions.** The paper does not say how long its simulated infusions took; the Model's steady-state peaks after 480 mg over 1 h (27.2 and 30.4 mg/L) match the figure's (27.4 and 29.4 mg/L, scaled to 480 mg), while the library's 30-minute gentamicin infusions peak at about 30.0 and 31.9 mg/L. The troughs agree, and so does the paper's conclusion: 480 mg is in the Dosing Range for its peak and trough targets.
- Some checks are weak, and are kept for what they do show. Rosario et al.'s targets (a peak above 7 and a trough below 2 mg/L) are wide, so 480 mg being in the Dosing Range says little beyond the paper's own conclusion; their troughs, read near the axis to about 0.3 mg/L, are judged to that. At 80 mL/min Purwonugroho et al.'s 1 g every 12 h has a steady-state trough of about 15.4 mg/L (15.2 with the paper's 1-h infusions), just inside the 15 mg/L floor.
- Buelga et al.'s 45 mg/kg/day for an AUC of 500 mg·h/L, and Matthews et al.'s standard patient, are reproduced to within 0.3%, and the Dosing Ranges hold exactly the grid doses the papers' numbers imply.

## Results

See `results/summary.md` for the numbers of the latest run.
