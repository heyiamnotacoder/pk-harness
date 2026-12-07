# Writes simulated-two-compartment.csv: a Population PK Dataset simulated
# with known true parameters, validation arm 2's simulated reference
# (../poppk/README.md, where the true values are listed with this script as
# their source).
#
# Design after Schoemaker et al., CPT Pharmacometrics Syst Pharmacol
# 8:923-930 (2019), the rich single-dose scenario that compared nlmixr with
# NONMEM and Monolix: four dose levels (10, 30, 60 and 120 mg) of 30 subjects
# each, one oral dose, 19 samples over 72 h; two compartments with
# first-order absorption and linear elimination, CL 4 L/h, VC 70 L, Q 4 L/h,
# VP 40 L, KA 1 /h. Added here, to cover more of the Specification: body
# weight on CL as a power covariate, (WT/70)^0.75, with weights log-normal
# around 70 kg (CV 20%); between-subject variability of 30% CV
# (log-normal, variance log(1 + 0.3^2)) on CL, VC and KA, none on Q and VP;
# 20% proportional residual error, as in the paper.
#
# Simulated with rxode2 from a fixed seed, so the file is the same on every
# run with the same rxode2 version. NONMEM-style layout pk-harness imports
# (ROADMAP D35). Units: TIME h, DV mg/L, AMT mg, WT kg.
# Run from this folder: Rscript make-simulated-two-compartment.R
suppressMessages(library(rxode2))
set.seed(61)
rxSetSeed(61)

doses <- c(10, 30, 60, 120)
per_dose <- 30
times <- c(0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 10, 12, 16, 24, 30, 36, 48, 60, 72)
n <- per_dose * length(doses)
omega2 <- log(1 + 0.3^2)

subjects <- data.frame(
  id = seq_len(n),
  dose = rep(doses, each = per_dose),
  WT = round(70 * exp(rnorm(n, 0, sqrt(log(1 + 0.2^2)))), 1),
  eta.cl = rnorm(n, 0, sqrt(omega2)),
  eta.v = rnorm(n, 0, sqrt(omega2)),
  eta.ka = rnorm(n, 0, sqrt(omega2))
)

model <- rxode2({
  cl <- 4 * (WT / 70)^0.75 * exp(eta.cl)
  v <- 70 * exp(eta.v)
  ka <- 1 * exp(eta.ka)
  q <- 4
  vp <- 40
  cp <- linCmt()
})

events <- do.call(rbind, lapply(seq_len(n), function(i) {
  rbind(
    data.frame(id = i, time = 0, amt = subjects$dose[i], evid = 1),
    data.frame(id = i, time = times, amt = 0, evid = 0)
  )
}))
sim <- as.data.frame(rxSolve(model, params = subjects, events = events, keep = "WT", returnType = "data.frame"))
sim <- sim[order(sim$id, sim$time), ]
dv <- sim$cp * (1 + rnorm(nrow(sim), 0, 0.2))
if (any(dv <= 0)) stop("A simulated concentration is not positive; choose another seed.")

rows <- lapply(seq_len(n), function(i) {
  s <- sim[sim$id == i, ]
  rbind(
    data.frame(ID = i, TIME = 0, DV = ".", AMT = subjects$dose[i], EVID = 1, MDV = 1, CMT = 1, WT = subjects$WT[i]),
    data.frame(ID = i, TIME = s$time, DV = format(signif(dv[sim$id == i], 4), trim = TRUE), AMT = 0, EVID = 0, MDV = 0, CMT = 1, WT = subjects$WT[i])
  )
})
write.csv(do.call(rbind, rows), "simulated-two-compartment.csv", row.names = FALSE, quote = FALSE)
