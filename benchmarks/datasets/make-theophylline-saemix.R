# Writes theophylline-saemix.csv: the theophylline data as the saemix paper
# fitted it (theo.saemix; Comets, Lavenu and Lavielle, J Stat Softw 80(3),
# 2017, section 4.2), whose estimates are validation arm 2's reference
# (../poppk/README.md). Derived from R's datasets::Theoph (Boeckmann, Sheiner
# and Beal, NONMEM Users Guide Part V, 1994) exactly as the paper describes:
# the observations at time 0 removed and each dose given in mg (Dose in mg/kg
# x Wt in kg, unrounded, as theo.saemix holds it). theophylline.csv keeps the
# time-0 observations and rounds the dose, so it is not this dataset.
#
# NONMEM-style layout pk-harness imports (ROADMAP D35): one dose row per
# subject at TIME 0, then the observations. Units: TIME h, DV mg/L, AMT mg,
# WT kg. Run from this folder: Rscript make-theophylline-saemix.R
d <- datasets::Theoph
d$ID <- as.integer(as.character(d$Subject))
d <- d[d$Time > 0, ]
d <- d[order(d$ID, d$Time), ]
rows <- list()
for (id in sort(unique(d$ID))) {
  s <- d[d$ID == id, ]
  rows[[length(rows) + 1]] <- data.frame(
    ID = id, TIME = 0, DV = ".", AMT = format(s$Dose[1] * s$Wt[1], digits = 15),
    EVID = 1, MDV = 1, CMT = 1, WT = s$Wt[1]
  )
  rows[[length(rows) + 1]] <- data.frame(
    ID = id, TIME = s$Time, DV = format(s$conc, trim = TRUE), AMT = 0,
    EVID = 0, MDV = 0, CMT = 1, WT = s$Wt
  )
}
write.csv(do.call(rbind, rows), "theophylline-saemix.csv", row.names = FALSE, quote = FALSE)
