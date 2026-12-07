# Writes phenobarbital.csv: R's nlme::Phenobarb (Grasela and Donn, Dev
# Pharmacol Ther 8:374-383, 1985; 59 preterm neonates, repeated intravenous
# doses, sparse concentrations), the data NONMEM's classic PHENOBARB example
# fits (pheno.dta), whose NONMEM estimates are validation arm 2's reference
# (../poppk/README.md). nlme::Phenobarb holds the same records as pheno.dta
# value for value.
#
# NONMEM-style layout pk-harness imports (ROADMAP D35), each record as
# published: dose rows (EVID 1) and observation rows (EVID 0). Phenobarb
# labels the dose ug/kg, but its values are the amounts pheno.dta gives in
# mg (25 mg for a 1.4 kg neonate is the usual loading dose of about 20 mg/kg).
# LOWAPGR is 1 when the 5-minute Apgar score is below 5, the indicator the
# NONMEM model's volume depends on (IF(APGR.LT.5)). Units: TIME h, DV mg/L
# (ug/mL), AMT mg, WT kg; APGR and LOWAPGR have none.
# Run from this folder: Rscript make-phenobarbital.R
d <- as.data.frame(nlme::Phenobarb)
d$ID <- as.integer(as.character(d$Subject))
d$APGR <- as.integer(as.character(d$Apgar))
d <- d[order(d$ID, d$time), ]
dose <- !is.na(d$dose)
out <- data.frame(
  ID = d$ID,
  TIME = d$time,
  DV = ifelse(dose, ".", format(d$conc, trim = TRUE)),
  AMT = ifelse(dose, format(d$dose, trim = TRUE), "0"),
  EVID = ifelse(dose, 1L, 0L),
  MDV = ifelse(dose, 1L, 0L),
  CMT = 1L,
  WT = d$Wt,
  APGR = d$APGR,
  LOWAPGR = as.integer(d$APGR < 5)
)
write.csv(out, "phenobarbital.csv", row.names = FALSE, quote = FALSE)
