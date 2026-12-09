# Dose individualization validation (validation arm 4)

Written by `pnpm benchmark:dosing` from the newest results file in this folder; do not edit by hand. Each case is a source paper's worked example or dosing statement written as an `individualize-dose` input and run through core's Tool runner, then each check is judged: an exposure against the paper's, within a named tolerance; a dose in, below or above the Dosing Range as the paper says; or a Dosing Range against the doses the paper's numbers imply, which it must hold when clearly inside them and must not hold when clearly outside, by the tolerance. Where the case explains why pk-harness differs from the paper (a figure that is not at steady state, say), the check agrees only while it is outside its tolerance, and the explanation is printed under the table. The cases are `../cases.json`; `../README.md` says how they were chosen.

## 2026-12-09 19:33 UTC: linux 6.18.44-fc-v1422 x64

Cases version 1.0.0; library 6a1296133b5d. Intel(R) Xeon(R) Processor @ 2.30GHz, 4 CPUs, 16 GiB. pk-harness 0.1.0 (0d86e9ea4543-dirty), individualize-dose 0.2.0, R 4.6.2, pkharness 0.15.1, PKNCA 0.12.1, jsonlite 2.0.0, nlmixr2est 7.2.1, rxode2 5.1.8, Node v22.23.5.

Every check agrees with its paper: within its tolerance, or outside it for the reason the case gives (3, marked "no, explained").

### buelga-typical-patient

Buelga et al.'s typical patient: a man of 65 kg, 50 years old, with a creatinine clearance of 90 mL/min (Figure 2), who 'would require a mean dosage of 45 mg/kg/day ... to attain an area under the curve of 500 mg/liter · h', given 'every 6, 8, or 12 h' (Discussion). The serum creatinine 0.9028 mg/dL gives 90 mL/min by Cockcroft and Gault: (140 − 50) × 65 / (72 × 0.9028). Judged against the library's vancomycin target, AUC24 400 to 600 mg·h/L (Rybak et al. 2020). vancomycin, `buelga-2005`.

A priori; 2.4 s. Covariates: CLCR 5.4 L/h, WT 65 kg. Parameters: cl 5.832 L/h, v 63.7 L.

| Check | Paper | pk-harness | Difference | Tolerance | Within | Where |
|---|---|---|---|---|---|---|
| auc24 of 1000 mg every 8 h | 512.8 h*mg/L | 514.4 h*mg/L | 0.3% | rounded-dose: 2% | yes | buelga-2005, Discussion: 45 mg/kg/day to attain an AUC of 500 mg·h/L |
| Dosing Range every 8 h | from 780 mg to 1170 mg | 1000 mg | – | rounded-dose: 2% | yes | buelga-2005, Discussion: 45 mg/kg/day to attain an AUC of 500 mg·h/L |
| Dosing Range every 12 h | from 1170 mg to 1755 mg | 1250–1500 mg | – | rounded-dose: 2% | yes | buelga-2005, Discussion: 45 mg/kg/day to attain an AUC of 500 mg·h/L |
| Dosing Range every 24 h | from 2340 mg to 3510 mg | 2500–3000 mg | – | rounded-dose: 2% | yes | buelga-2005, Discussion: 45 mg/kg/day to attain an AUC of 500 mg·h/L |

- auc24 of 1000 mg every 8 h: 45 mg/kg/day for 65 kg is 2925 mg a day for an AUC of 500 mg·h/L; 1000 mg every 8 h is 3000 mg a day, so 500 × 3000 / 2925 = 512.8 mg·h/L, AUC being proportional to the daily dose in this linear Model.
- Dosing Range every 8 h: Must hold 1000 mg; may also hold none. AUC24 400 and 600 mg·h/L take 400/500 and 600/500 of 2925 mg a day: 2340 and 3510 mg, or 780 and 1170 mg every 8 h.
- Dosing Range every 12 h: Must hold 1250, 1500 mg; may also hold 1750 mg. 2340 and 3510 mg a day, or 1170 and 1755 mg every 12 h.
- Dosing Range every 24 h: Must hold 2500, 2750, 3000 mg; may also hold none. 2340 and 3510 mg a day; the library's largest dose is 3000 mg. The paper names intervals of 6 to 12 h; 24 h checks the daily dose at the library's longest interval, AUC24 being the daily dose over clearance at any interval.

### purwonugroho-crcl-60

Purwonugroho et al.'s simulated 50-year-old patient with a creatinine clearance of 60 mL/min given 1 g every 12 hours, judged against the trough of 15 to 20 mg/L the paper cites for complicated infections (Discussion, last paragraph; Figure 6). The paper gives age and creatinine clearance only; here a 60 kg man (near the modelling group's mean weight of 57.64 kg) with the serum creatinine that gives that clearance by Cockcroft and Gault: (140 − 50) × 60 / (72 × 1.25) = 60 mL/min. vancomycin, `purwonugroho-2012`.

A priori; 0.7 s. Covariates: CRCL 60 mL/min, AGE 50 y. Parameters: cl 2.64 L/h, vc 27.1 L, q 6.95 L/h, vp 44.2 L.

| Check | Paper | pk-harness | Difference | Tolerance | Within | Where |
|---|---|---|---|---|---|---|
| 1000 mg every 12 h | in the Dosing Range | above the Dosing Range | – | – | no, explained | purwonugroho-2012, Discussion, last paragraph |

- 1000 mg every 12 h: 'If the patient had complicated infection, the dose of 1 g/12 hours seems to be suitable for the patients with CLCr of 60 mL/min and 80 mL/min.' Explained difference: The paper judged the dose from Figure 6, which shows the fifth dose of 1 g every 12 h from no drug (day 3), not steady state as its caption says: after the fifth 1-h infusion the transcribed Model gives troughs of 19.3, 13.9 and 10.4 mg/L at 60, 80 and 100 mL/min and peaks of 48.4, 43.3 and 39.8 mg/L, matching the figure's troughs of about 19.3, 13.6 and 10.3 mg/L and peaks of about 48, 43.5 and 40 mg/L (figures.R; lines taken as dotted 60, dashed 80 and solid 100 mL/min, as clearance lowers the curve). A Dosing Range is judged at steady state, where the trough at 60 mL/min is about 22.8 mg/L, above 20 mg/L, so the range lies below 1 g. pk-harness should give above the Dosing Range, and does.

### purwonugroho-crcl-80

Purwonugroho et al.'s simulated 50-year-old patient with a creatinine clearance of 80 mL/min given 1 g every 12 hours, judged against the trough of 15 to 20 mg/L the paper cites for complicated infections (Discussion, last paragraph; Figure 6). The paper gives age and creatinine clearance only; here a 60 kg man (near the modelling group's mean weight of 57.64 kg) with the serum creatinine that gives that clearance by Cockcroft and Gault: (140 − 50) × 60 / (72 × 0.9375) = 80 mL/min. vancomycin, `purwonugroho-2012`.

A priori; 0.5 s. Covariates: CRCL 80 mL/min, AGE 50 y. Parameters: cl 3.52 L/h, vc 27.1 L, q 6.95 L/h, vp 44.2 L.

| Check | Paper | pk-harness | Difference | Tolerance | Within | Where |
|---|---|---|---|---|---|---|
| 1000 mg every 12 h | in the Dosing Range | in the Dosing Range | – | – | yes | purwonugroho-2012, Discussion, last paragraph |

- 1000 mg every 12 h: 'If the patient had complicated infection, the dose of 1 g/12 hours seems to be suitable for the patients with CLCr of 60 mL/min and 80 mL/min.' At steady state the trough is about 15.4 mg/L, just inside; the paper's Figure 6 shows the fifth dose, whose trough is about 13.6 mg/L (see purwonugroho-crcl-60).

### purwonugroho-crcl-100

Purwonugroho et al.'s simulated 50-year-old patient with a creatinine clearance of 100 mL/min given 1 g every 12 hours, judged against the trough of 15 to 20 mg/L the paper cites for complicated infections (Discussion, last paragraph; Figure 6). The paper gives age and creatinine clearance only; here a 60 kg man (near the modelling group's mean weight of 57.64 kg) with the serum creatinine that gives that clearance by Cockcroft and Gault: (140 − 50) × 60 / (72 × 0.75) = 100 mL/min. vancomycin, `purwonugroho-2012`.

A priori; 0.5 s. Covariates: CRCL 100 mL/min, AGE 50 y. Parameters: cl 4.4 L/h, vc 27.1 L, q 6.95 L/h, vp 44.2 L.

Warnings:

- CRCL 100 mL/min is above the source population's 94.7 mL/min (mean <c2><b1> 2 SD; reported 35.07 <c2><b1> 29.83 mL/min (Cockcroft-Gault)): the Dosing Range is extrapolated.

| Check | Paper | pk-harness | Difference | Tolerance | Within | Where |
|---|---|---|---|---|---|---|
| 1000 mg every 12 h | below the Dosing Range | below the Dosing Range | – | – | yes | purwonugroho-2012, Discussion, last paragraph |

- 1000 mg every 12 h: 'In similar circumstances, more aggressive dose might be needed for the patients with CLCr of 100 mL/min.' The modelling group's creatinine clearance reached 94.7 mL/min (mean + 2 SD), so this patient is reported as outside the population.

### rosario-crcl-105

Rosario et al.'s simulated patient, 50 years old, 70 kg, 1.70 m, albumin 40 g/L, with a creatinine clearance of 105 mL/min, dosed by the once-daily nomogram they evaluated (Nicolau et al. 1995: 7 mg/kg, every 24 h at this clearance) (Methods, Dosage guidelines; Figure 2a). Judged against the paper's own targets: a peak above 7 mg/L (Discussion, citing Moore et al. 1987) and a trough below 2 mg/L (Methods). The paper does not give sex; a man is taken, and the serum creatinine 0.8333 mg/dL gives 105 mL/min by Cockcroft and Gault: (140 − 50) × 70 / (72 × 0.8333). 7 mg/kg is 490 mg; the library's gentamicin grid has 480 mg, so the paper's concentrations are scaled by 480/490. gentamicin, `rosario-1998`.

A priori; 0.7 s. Covariates: CLCR 105 mL/min, BSA 1.81 m2, ALB 40 g/L. Parameters: cl 4.853 L/h, v1 14.59 L, q 1.3 L/h, v2 9.79 L.

| Check | Paper | pk-harness | Difference | Tolerance | Within | Where |
|---|---|---|---|---|---|---|
| peak of 480 mg every 24 h | 27.4 mg/L | 30.03 mg/L | 2.63 | figure-peak: 1.5 | no, explained | rosario-1998, Figure 2a (median of 1000 simulated patients) |
| trough of 480 mg every 24 h | 0.3 mg/L | 0.3723 mg/L | 0.07 | figure-low-trough: 0.3 | yes | rosario-1998, Figure 2a (median of 1000 simulated patients) |
| 480 mg every 24 h | in the Dosing Range | in the Dosing Range | – | – | yes | rosario-1998, Discussion, last two paragraphs |

- peak of 480 mg every 24 h: Read off the figure: a median peak of about 28 mg/L after 490 mg, so 28 × 480/490 = 27.4 mg/L after 480 mg. Only clearance and intercompartmental clearance vary between patients in this Model, so the median peak is close to the typical patient's. Explained difference: Rosario et al. do not state the infusion time they simulated, and the figure's median peaks match 1-h infusions: at steady state the transcribed Model peaks at 27.2 mg/L after 480 mg over 1 h at 105 mL/min and 30.4 mg/L at 25 mL/min, against the figure's 27.4 and 29.4 mg/L scaled to 480 mg (figures.R). The library's gentamicin rule infuses over 30 minutes, which raises the peaks to about 30.0 and 31.9 mg/L. pk-harness should give 30 mg/L, and does.
- trough of 480 mg every 24 h: Read off the figure at the end of the interval: a median of about 0.3 mg/L.
- 480 mg every 24 h: 'Very high peaks and low troughs should be obtained in patients with both normal and impaired renal function (Figure 2 panels a and b)'; the once-daily approach 'should generally achieve satisfactory concentrations'.

### rosario-crcl-25

Rosario et al.'s simulated patient, 50 years old, 70 kg, 1.70 m, albumin 40 g/L, with a creatinine clearance of 25 mL/min, dosed by the once-daily nomogram they evaluated (Nicolau et al. 1995: 7 mg/kg, every 48 h at this clearance) (Methods, Dosage guidelines; Figure 2b). Judged against the paper's own targets: a peak above 7 mg/L (Discussion, citing Moore et al. 1987) and a trough below 2 mg/L (Methods). The paper does not give sex; a man is taken, and the serum creatinine 3.5 mg/dL gives 25 mL/min by Cockcroft and Gault: (140 − 50) × 70 / (72 × 3.5). 7 mg/kg is 490 mg; the library's gentamicin grid has 480 mg, so the paper's concentrations are scaled by 480/490. The paper warns that its Model may overestimate clearance below 30 mL/min, and the creatinine is above the population's, so this patient is reported as outside it. gentamicin, `rosario-1998`.

A priori; 0.7 s. Covariates: CLCR 25 mL/min, BSA 1.81 m2, ALB 40 g/L. Parameters: cl 1.826 L/h, v1 14.59 L, q 1.3 L/h, v2 9.79 L.

Warnings:

- serumCreatinine 309.4 umol/L is above the source population's 292 umol/L (range; reported median 71 (26<e2><80><93>258) <c2><b5>mol/L and 74 (38<e2><80><93>292) <c2><b5>mol/L): the Dosing Range is extrapolated.

| Check | Paper | pk-harness | Difference | Tolerance | Within | Where |
|---|---|---|---|---|---|---|
| peak of 480 mg every 48 h | 29.4 mg/L | 31.93 mg/L | 2.53 | figure-peak: 1.5 | no, explained | rosario-1998, Figure 2b (median of 1000 simulated patients) |
| trough of 480 mg every 48 h | 0.7 mg/L | 0.737 mg/L | 0.04 | figure-low-trough: 0.3 | yes | rosario-1998, Figure 2b (median of 1000 simulated patients) |
| 480 mg every 48 h | in the Dosing Range | in the Dosing Range | – | – | yes | rosario-1998, Discussion, last two paragraphs |

- peak of 480 mg every 48 h: Read off the figure: a median peak of about 30 mg/L after 490 mg, so 30 × 480/490 = 29.4 mg/L after 480 mg. Only clearance and intercompartmental clearance vary between patients in this Model, so the median peak is close to the typical patient's. Explained difference: Rosario et al. do not state the infusion time they simulated, and the figure's median peaks match 1-h infusions: at steady state the transcribed Model peaks at 27.2 mg/L after 480 mg over 1 h at 105 mL/min and 30.4 mg/L at 25 mL/min, against the figure's 27.4 and 29.4 mg/L scaled to 480 mg (figures.R). The library's gentamicin rule infuses over 30 minutes, which raises the peaks to about 30.0 and 31.9 mg/L. pk-harness should give 31.9 mg/L, and does.
- trough of 480 mg every 48 h: Read off the figure at the end of the interval: a median of about 0.7 mg/L.
- 480 mg every 48 h: 'Very high peaks and low troughs should be obtained in patients with both normal and impaired renal function (Figure 2 panels a and b)'; the once-daily approach 'should generally achieve satisfactory concentrations'.

### matthews-standard-patient

Matthews et al.'s standard patient: a man of 70 kg, 40 years old, with the serum creatinine at which renal function is 1 (0.086 mmol/L), whose clearance is 4.70 L/h (Table 5), dosed once daily to their target concentration intervention goals: an initial concentration above 10 mg/L and an AUC over 24 h of 70 to 100 mg·h/L (Methods), the library's gentamicin targets. The paper gives no worked dosing example or table; the doses here follow from its standard patient's clearance and its goals, as its Introduction does (an average steady-state concentration of 3 mg/L is an AUC of 72 mg·h/L over 24 h). gentamicin, `matthews-2004`.

A priori; 0.7 s. Covariates: AGE 40 y, WT 70 kg, SCR 0.086 mmol/L, FEMALE 0. Parameters: cl 4.68 L/h, v1 19.5 L, q 1.02 L/h, v2 11.3 L.

| Check | Paper | pk-harness | Difference | Tolerance | Within | Where |
|---|---|---|---|---|---|---|
| Dosing Range every 24 h | from 329 mg to 470 mg | 360–440 mg | – | rounded-dose: 2% | yes | matthews-2004, Table 5 (CL 4.70 L/h per 70 kg) and Methods (AUC24 70 to 100 mg·h/L) |

- Dosing Range every 24 h: Must hold 360, 400, 440 mg; may also hold none. At steady state the daily dose is AUC24 × CL: 70 × 4.70 = 329 mg and 100 × 4.70 = 470 mg every 24 h. Every such dose infused over 0.5 h peaks far above 10 mg/L (V1 19.5 L).

## Sources

- **buelga-2005**: Buelga DS, del Mar Fernandez de Gatta M, Herrera EV, Dominguez-Gil A, García MJ. Population pharmacokinetic analysis of vancomycin in patients with hematological malignancies. Antimicrob Agents Chemother 2005;49(12):4934–4941. https://pmc.ncbi.nlm.nih.gov/articles/PMC1315926/
- **purwonugroho-2012**: Purwonugroho TA, Chulavatnatol S, Preechagoon Y, Chindavijak B, Malathum K, Bunuparadah P. Population pharmacokinetics of vancomycin in Thai patients. ScientificWorldJournal 2012;2012:762649. https://pmc.ncbi.nlm.nih.gov/articles/PMC3322481/
- **rosario-1998**: Rosario MC, Thomson AH, Jodrell DI, Sharp CA, Elliott HL. Population pharmacokinetics of gentamicin in patients with cancer. Br J Clin Pharmacol 1998;46(3):229–236. https://pmc.ncbi.nlm.nih.gov/articles/PMC1873687/
- **matthews-2004**: Matthews I, Kirkpatrick C, Holford N. Quantitative justification for target concentration intervention – parameter variability and predictive performance using population pharmacokinetic models for aminoglycosides. Br J Clin Pharmacol 2004;58(1):8–19. https://pmc.ncbi.nlm.nih.gov/articles/PMC1884546/

## Tolerances

- **rounded-dose** (relative 0.02): Buelga et al. give the dose rounded to a whole mg/kg a day (45 mg/kg/day: ±1.1%) and Matthews et al. their clearance to 0.01 L/h, from bootstrap averages that differ from the Model's own estimates by up to 0.4% (4.70 against 4.68 L/h); at steady state AUC is dose over clearance, whatever the Model's compartments and infusion times, so nothing else moves it.
- **figure-peak** (absolute 1.5): Read off a printed figure about 17 pixels per mg/L where the median line and the interquartile lines overlap at the peak, to about 1.5 mg/L.
- **figure-low-trough** (absolute 0.3): A trough under 1 mg/L read off a printed figure about 16 pixels per mg/L, where the lines meet the axis, to about 0.3 mg/L; the infusion time changes these troughs by under 0.02 mg/L (figures.R).
