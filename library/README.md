# Published Model library

The cited population Models that Dose Individualization uses (milestone 5, D17, D39, D43), and per drug its therapeutic targets with their sources and its practical Regimens. The format is defined by the `published` module of `@pkh/core` (format 1); `docs/ARCHITECTURE.md` ("What milestone 5 adds") describes it.

- `<drug>/drug.json`: the drug's Exposure Targets, each with its source, and its practical Regimens (intervals, dose step, smallest and largest dose, infusion rule).
- `<drug>/<first author>-<year>.json`: one Published Model, with its source and where in the paper each part comes from, its population and ranges, its covariates (inputs, or Derived Covariates by a named formula with the paper's options), documented defaults, units, the PK parameters a patient's estimates are reported for (with units), the nlmixr2 Model text with every parameter fixed, the paper's results it must reproduce, and notes on every choice made in transcribing it.

Every file is checked when the library is read, and every Model text goes through ADR-0007's checker. `pkh library <drug> --reproduce` computes each paper result in R and compares it with the paper's; the tests do the same for every Published Model, so one that does not reproduce its paper is not shipped. The library changes only through reviewed pull requests.

## Practical Regimens

A drug's intervals are those its targets can be judged at. An Exposure Target over the last 24 hours (`last-24h`, as Regimen Simulation defines it) is the daily AUC for intervals of 24 hours or less, but only the tail of a longer interval: so vancomycin, whose AUC24 target is a daily average, lists 8, 12 and 24 hours and not 48 hours, until a target can be written as the AUC over the interval per 24 hours.

## Choosing papers

A Published Model is transcribed from the paper's full text, and the library prefers papers whose full text is open access, so that anyone can check every number against its source.

## Contents

- **Vancomycin** (M5-1): Buelga et al. 2005 and Purwonugroho et al. 2012; AUC24 400 to 600 mg·h/L (Rybak et al. 2020).
- **Gentamicin** (M5-3): Matthews et al. 2004 (697 adults dosed once daily in Christchurch, two compartments, renal function from age, sex, weight and serum creatinine) and Rosario et al. 1998 (210 adults with cancer in Glasgow, two compartments, Cockcroft-Gault with creatinine raised to 60 µmol/L, body surface area and albumin); targets AUC24 70 to 100 mg·h/L and a peak of at least 10 mg/L (Kirkpatrick et al. 1999); intervals of 24, 36 and 48 h.
- **Tobramycin and amikacin**: not yet in the library. No open-access paper found so far gives a separate adult Model for either with the detail needed (Matthews et al. 2004 analysed tobramycin, 3% of its patients, together with gentamicin).

## Papers considered and not used

- **Vancomycin, Goti et al. 2018** (Ther Drug Monit 40(2):212–221, PMID 29470227) and **Thomson et al. 2009** (J Antimicrob Chemother 63(5):1050–1057, PMID 19299472), named in the milestone 5 spec: their full texts are not open access, so their transcriptions could not be checked against the papers here. Buelga et al. 2005 and Purwonugroho et al. 2012, both in PubMed Central, are used instead.
- **Vancomycin, Revilla et al. 2010** (Br J Clin Pharmacol 70(2):201–212): its clearance uses measured creatinine clearance, which is not an input here.
- **Vancomycin, Roberts et al. 2011** (Antimicrob Agents Chemother 55(6):2704–2709): its clearance uses 24-hour urinary creatinine clearance normalised to body surface area, which is not an input here, and its dosing results are for continuous infusion.
- **Gentamicin, Kirkpatrick et al. 1999** (Br J Clin Pharmacol 47(6):637–643, PMC2014263), named in the milestone 5 spec: open access, but it reports no population model to transcribe. Its clearance and volume are Bayesian estimates summarised as means by renal function group (Table 1), and its regressions of clearance on adjusted creatinine clearance and of volume on dosing weight appear only as plots (Figures 2 and 3), without their slopes and intercepts or any variability model. Its dosing goals (AUC24 70 to 100 mg·h/L with a peak above 10 mg/L) are the gentamicin targets. Matthews et al. 2004, from the same group and hospital, is used instead.
- **Gentamicin, Xuan et al. 2004** (Int J Antimicrob Agents 23(3):291–295, PMID 15164971), named in the milestone 5 spec: its full text is not open access, and its abstract gives clearance and central volume but not the intercompartmental clearance and peripheral volume of its two-compartment model. Rosario et al. 1998, in PubMed Central, is used instead.
- **Gentamicin, Bos et al. 2019** (Antimicrob Agents Chemother 63(4):e02328-18, PMC6437512): open access, but the form of its creatinine clearance effect is given only in a supplement, and its 48 severely ill adults in Mozambique (median weight 51 kg) are a narrow population for a library default.
- **Gentamicin, Smit et al. 2019** (Clin Pharmacokinet 58(10):1333–1343, PMC6768900): healthy volunteers and morbidly obese adults, all with normal renal function, so its Model has no renal covariate.
