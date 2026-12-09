# Published Model library

The cited population Models that Dose Individualization uses (milestone 5, D17, D39, D43), and per drug its therapeutic targets with their sources and its practical Regimens. The format is defined by the `published` module of `@pkh/core` (format 1); `docs/ARCHITECTURE.md` ("What milestone 5 adds") describes it.

- `<drug>/drug.json`: the drug's Exposure Targets, each with its source, and its practical Regimens (intervals, dose step, smallest and largest dose, infusion rule).
- `<drug>/<first author>-<year>.json`: one Published Model, with its source and where in the paper each part comes from, its population and ranges, its covariates (inputs, or Derived Covariates by a named formula with the paper's options), documented defaults, units, the PK parameters a patient's estimates are reported for (with units), the nlmixr2 Model text with every parameter fixed, the paper's results it must reproduce, and notes on every choice made in transcribing it.

Every file is checked when the library is read, and every Model text goes through ADR-0007's checker. `pkh library <drug> --reproduce` computes each paper result in R and compares it with the paper's; the tests do the same for every Published Model, so one that does not reproduce its paper is not shipped. The library changes only through reviewed pull requests.

## Practical Regimens

A drug's intervals are those its targets can be judged at. An Exposure Target over the last 24 hours (`last-24h`, as Regimen Simulation defines it) is the daily AUC for intervals of 24 hours or less, but only the tail of a longer interval: so vancomycin, whose AUC24 target is a daily average, lists 8, 12 and 24 hours and not 48 hours, until a target can be written as the AUC over the interval per 24 hours.

## Choosing papers

A Published Model is transcribed from the paper's full text, and the library prefers papers whose full text is open access, so that anyone can check every number against its source.

## Papers considered and not used

- **Vancomycin, Goti et al. 2018** (Ther Drug Monit 40(2):212–221, PMID 29470227) and **Thomson et al. 2009** (J Antimicrob Chemother 63(5):1050–1057, PMID 19299472), named in the milestone 5 spec: their full texts are not open access, so their transcriptions could not be checked against the papers here. Buelga et al. 2005 and Purwonugroho et al. 2012, both in PubMed Central, are used instead.
- **Vancomycin, Revilla et al. 2010** (Br J Clin Pharmacol 70(2):201–212): its clearance uses measured creatinine clearance, which is not an input here.
- **Vancomycin, Roberts et al. 2011** (Antimicrob Agents Chemother 55(6):2704–2709): its clearance uses 24-hour urinary creatinine clearance normalised to body surface area, which is not an input here, and its dosing results are for continuous infusion.
