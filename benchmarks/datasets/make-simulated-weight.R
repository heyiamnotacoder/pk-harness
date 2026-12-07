# Writes simulated-weight.csv: a simulated Dataset with a known body-weight
# effect on clearance, for the Model-building tasks of the Agent reliability
# benchmark (validation arm 3, second part; issue #62). The Model it was
# simulated from is the expert's final Model of its task.
#
# 40 subjects, a single oral dose of 500 mg at TIME 0, and 9 samples each
# (0.5, 1, 2, 3, 4, 6, 8, 12 and 24 h) from a one-compartment model with
# first-order absorption and linear elimination:
#   CL = 4 L/h x (WT / 70)^0.75, log-normal between-subject variability 25 % CV
#   V  = 40 L, log-normal between-subject variability 20 % CV
#   ka = 1 /h, no between-subject variability
# and 10 % proportional residual error. Weights are log-normal around 70 kg
# (20 % CV). Fixed seed, so the file is the same on every run. Units: TIME h,
# DV mg/L, AMT mg, WT kg. Run from this folder: Rscript make-simulated-weight.R
set.seed(62)
n <- 40
dose <- 500
times <- c(0.5, 1, 2, 3, 4, 6, 8, 12, 24)
wt <- round(70 * exp(rnorm(n, 0, 0.2)), 1)
cl <- 4 * (wt / 70)^0.75 * exp(rnorm(n, 0, 0.25))
v <- 40 * exp(rnorm(n, 0, 0.2))
ka <- 1
rows <- vector("list", n)
for (i in seq_len(n)) {
  ke <- cl[i] / v[i]
  conc <- dose * ka / (v[i] * (ka - ke)) * (exp(-ke * times) - exp(-ka * times))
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
write.csv(do.call(rbind, rows), "simulated-weight.csv", row.names = FALSE, quote = FALSE)
