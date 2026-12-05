# Writes simulated-oral.csv: a larger simulated Dataset for the response-time
# benchmark (issue #12), so that NCA timings cover a large study as well as
# theophylline's 12 subjects.
#
# 500 subjects, a single oral dose of 320 mg at TIME 0, and 13 samples each
# (TIME 0, 0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24 and 36 h; 0 before the dose)
# from a one-compartment model with first-order absorption, with
# theophylline-like typical values
# (ka 1.5 /h, CL 2.8 L/h, V 32 L), log-normal between-subject variability
# (30 % CV on ka, 25 % on CL and V) and 10 % proportional residual error.
# Weights are drawn from 50-100 kg and carried as a covariate, unused by the
# model. Fixed seed, so the file is the same on every run. Units: TIME h,
# DV mg/L, AMT mg, WT kg. Run from this folder: Rscript make-simulated-oral.R
set.seed(12)
n <- 500
dose <- 320
times <- c(0, 0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 36)
ka <- 1.5 * exp(rnorm(n, 0, 0.3))
cl <- 2.8 * exp(rnorm(n, 0, 0.25))
v <- 32 * exp(rnorm(n, 0, 0.25))
wt <- round(runif(n, 50, 100), 1)
rows <- vector("list", n)
for (i in seq_len(n)) {
  ke <- cl[i] / v[i]
  conc <- dose * ka[i] / (v[i] * (ka[i] - ke)) * (exp(-ke * times) - exp(-ka[i] * times))
  conc <- conc * (1 + rnorm(length(times), 0, 0.1))
  rows[[i]] <- data.frame(
    ID = i,
    TIME = c(0, times),
    DV = c(".", as.character(signif(conc, 4))),
    AMT = c(dose, rep(0, length(times))),
    EVID = c(1, rep(0, length(times))),
    MDV = c(1, rep(0, length(times))),
    CMT = 1,
    WT = wt[i]
  )
}
write.csv(do.call(rbind, rows), "simulated-oral.csv", row.names = FALSE, quote = FALSE)
