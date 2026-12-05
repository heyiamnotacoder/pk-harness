# Writes one-compartment-oral.csv: one simulated subject from the closed form
# of a one-compartment model with first-order absorption, as in pk-harness's
# analytical NCA tests (M1-3, packages/core/tests/nca.test.ts):
# C(t) = Dose * ka / (V/F * (ka - k)) * (exp(-k t) - exp(-ka t)), with
# Dose 100 mg, ka 3 /h, k 0.1 /h and V/F 10 L, sampled at 15 times to 48 h.
# So t1/2 = ln 2 / k, AUC0-inf = Dose / (k * V/F) = 100 h*mg/L and
# CL/F = k * V/F = 1 L/h. Units: TIME h, DV mg/L, AMT mg. Run from this
# folder: Rscript make-one-compartment-oral.R
ka <- 3
k <- 0.1
times <- c(0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 36, 48)
conc <- 100 * ka / (10 * (ka - k)) * (exp(-k * times) - exp(-ka * times))
rows <- rbind(
  data.frame(ID = 1, TIME = 0, DV = ".", AMT = 100, EVID = 1, MDV = 1),
  data.frame(ID = 1, TIME = times, DV = format(conc, digits = 17, trim = TRUE), AMT = 0, EVID = 0, MDV = 0)
)
write.csv(rows, "one-compartment-oral.csv", row.names = FALSE, quote = FALSE)
