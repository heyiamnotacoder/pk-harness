# Writes theophylline.csv: R's datasets::Theoph (Boeckmann, Sheiner and Beal,
# NONMEM Users Guide Part V, 1994; 12 subjects, single oral dose) in the
# NONMEM-style layout pk-harness imports (ROADMAP D35).
#
# One dose row per subject at TIME 0 with AMT = Dose (mg/kg) x Wt (kg), rounded
# to 0.01 mg, then the observations as published. Units: TIME h, DV mg/L,
# AMT mg, WT kg. Run from this folder: Rscript make-theophylline.R
d <- datasets::Theoph
d$ID <- as.integer(as.character(d$Subject))
d <- d[order(d$ID, d$Time), ]
rows <- list()
for (id in sort(unique(d$ID))) {
  s <- d[d$ID == id, ]
  rows[[length(rows) + 1]] <- data.frame(
    ID = id, TIME = 0, DV = ".", AMT = format(round(s$Dose[1] * s$Wt[1], 2)),
    EVID = 1, MDV = 1, CMT = 1, WT = s$Wt[1]
  )
  rows[[length(rows) + 1]] <- data.frame(
    ID = id, TIME = s$Time, DV = format(s$conc, trim = TRUE), AMT = 0,
    EVID = 0, MDV = 0, CMT = 1, WT = s$Wt
  )
}
write.csv(do.call(rbind, rows), "theophylline.csv", row.names = FALSE, quote = FALSE)
