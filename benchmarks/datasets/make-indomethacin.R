# Writes indomethacin.csv: R's datasets::Indometh (Kwan, Breault, Umbenhauer,
# McMahon and Duggan, J Pharmacokinet Biopharm 4:255-280, 1976; 6 subjects,
# single intravenous bolus) in the NONMEM-style layout pk-harness imports
# (ROADMAP D35).
#
# One dose row per subject at TIME 0 with AMT 25 mg, the dose the WinNonlin
# reference results in ../reference/ were computed with, then the observations
# as published. Units: TIME h, DV mg/L, AMT mg. Run from this folder:
# Rscript make-indomethacin.R
d <- datasets::Indometh
d$ID <- as.integer(as.character(d$Subject))
d <- d[order(d$ID, d$time), ]
rows <- list()
for (id in sort(unique(d$ID))) {
  s <- d[d$ID == id, ]
  rows[[length(rows) + 1]] <- data.frame(
    ID = id, TIME = 0, DV = ".", AMT = 25, EVID = 1, MDV = 1, CMT = 1
  )
  rows[[length(rows) + 1]] <- data.frame(
    ID = id, TIME = s$time, DV = format(s$conc, trim = TRUE), AMT = 0,
    EVID = 0, MDV = 0, CMT = 1
  )
}
write.csv(do.call(rbind, rows), "indomethacin.csv", row.names = FALSE, quote = FALSE)
