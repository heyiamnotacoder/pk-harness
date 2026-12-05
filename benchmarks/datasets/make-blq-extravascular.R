# Writes blq-extravascular.csv: NonCompart 0.8.5's analytic BLQ fixture
# (.oqFixtureBLQ in R/OQNCA.R, GPL-3; see ../reference/README.md), one subject,
# 100 mg extravascular, in the NONMEM-style layout pk-harness imports (D35).
#
# Cmax 12 at 2 h; a terminal phase 16 * 2^(-t/8) at 4, 16 and 24 h, with a
# sample below the limit of quantification (BLQ) embedded at 8 h; BLQ samples
# at the dose time and trailing at 36 and 48 h. BLQ samples are written "<1"
# (BLQ, LLOQ 1 mg/L). Units: TIME h, DV mg/L, AMT mg. Run from this folder:
# Rscript make-blq-extravascular.R
samples <- data.frame(
  TIME = c(0, 1, 2, 4, 8, 16, 24, 36, 48),
  DV = c("<1", "5", "12", format(16 / sqrt(2), digits = 17), "<1", "4", "2", "<1", "<1")
)
rows <- rbind(
  data.frame(ID = 1, TIME = 0, DV = ".", AMT = 100, EVID = 1, MDV = 1),
  data.frame(ID = 1, TIME = samples$TIME, DV = samples$DV, AMT = 0, EVID = 0, MDV = 0)
)
write.csv(rows, "blq-extravascular.csv", row.names = FALSE, quote = FALSE)
