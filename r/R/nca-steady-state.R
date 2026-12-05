# Steady-state NCA: each subject's last dose, over the dosing interval
# [dose, dose + tau]. Called by nca() (nca.R) when a tau is given.
#
# Per subject: Cmax, Tmax and Cmin observed within the interval; Ctau, the
# concentration at its end; AUCtau, Cavg = AUCtau/tau; fluctuation
# 100·(Cmax − Cmin)/Cavg and swing 100·(Cmax − Cmin)/Cmin (both %); terminal
# half-life and λz; the accumulation index 1/(1 − e^(−λz·tau)); CLss = Dose/AUCtau
# (CLss/F after extravascular doses) and Vz = CLss/λz (Vz/F).
#
# The curve over the interval follows Phoenix WinNonlin's steady-state rules:
#   - λz is fitted on every observation after the last dose, including any
#     after the interval;
#   - without a concentration at the dose time, the curve starts from the
#     lowest concentration observed within the interval (extravascular doses
#     and infusions), or from C0 back-extrapolated from the first two
#     concentrations after the dose (IV bolus, falling back to the first);
#   - after an IV bolus a concentration at the dose time is the pre-dose
#     trough, never C0: it counts for Cmin but does not start the curve;
#   - Ctau and AUCtau are interpolated between samples when no sample falls at
#     tau, and extrapolated with λz from the observed Clast beyond the last
#     measurable one (flagged "auctau-extrapolated"), as AUCinf (observed) is;
#   - unless a concentration of 0 follows the last measurable one (a BLQ
#     record handled as zero, or a measured 0): then the curve falls linearly
#     to that 0 and stays there, without λz;
#   - with no concentration above zero in the interval, Ctau and AUCtau are 0.
steady_state_parameters <- c(
  "cmax", "tmax", "cmin", "ctau", "auctau", "cavg", "fluctuation", "swing",
  "halfLife", "lambdaZ", "accumulationIndex", "cl", "vz"
)

steady_state_nca <- function(observations, doses, tau, analysis) {
  # PKNCA fits λz on everything after the last dose.
  intervals <- data.frame(ID = doses$ID, start = doses$TIME, end = Inf, half.life = TRUE)
  results <- run_pknca(observations, doses, intervals, analysis)
  lapply(sort(unique(observations$ID)), function(id) {
    mine <- observations$ID == id
    dose_time <- doses$TIME[doses$ID == id]
    value <- result_values(results, id)
    with_pknca_options(analysis$options, steady_state_result(
      id,
      value,
      conc = observations$DV[mine],
      time = observations$TIME[mine] - dose_time,
      tau = tau,
      dose = doses$AMT[doses$ID == id],
      analysis = analysis
    ))
  })
}

steady_state_result <- function(id, value, conc, time, tau, dose, analysis) {
  lambda_z <- value("lambda.z")
  estimated <- !is.na(lambda_z)
  within <- within_tau(time, tau)
  cmax <- PKNCA::pk.calc.cmax(conc[within])
  cmin <- PKNCA::pk.calc.cmin(conc[within])

  curve <- interval_curve(conc, time, cmin, identical(analysis$route, "iv-bolus"))
  clast <- PKNCA::pk.calc.clast.obs(curve$conc, curve$time)
  tlast <- PKNCA::pk.calc.tlast(curve$conc, curve$time)
  past_tlast <- !is.na(tlast) && tau > tlast
  # Every point of the curve after Tlast is a 0.
  falls_to_zero <- past_tlast && any(curve$time > tlast)
  extrapolated <- past_tlast && !falls_to_zero
  if (is.na(tlast)) {
    # No concentration above zero: nothing to integrate.
    ctau <- 0
    auctau <- 0
  } else if (falls_to_zero) {
    to_zero <- ctau_auctau_falling_to_zero(curve, tlast, clast, tau)
    ctau <- to_zero$ctau
    auctau <- to_zero$auctau
  } else if (extrapolated && !estimated) {
    # Past the last measurable concentration, the curve needs λz.
    ctau <- NA_real_
    auctau <- NA_real_
  } else {
    lz <- if (estimated) lambda_z else NA_real_
    ctau <- PKNCA::interp.extrap.conc(
      curve$conc, curve$time, time.out = tau, lambda.z = lz, clast = clast, auc.type = "AUCinf"
    )
    auctau <- PKNCA::pk.calc.aucint(
      curve$conc, curve$time, interval = c(0, tau), clast = clast, lambda.z = lz, auc.type = "AUCinf"
    )
  }
  cavg <- PKNCA::pk.calc.cav(auctau, 0, tau)
  cl <- PKNCA::pk.calc.cl(dose, auctau)
  fit <- lambda_z_fit(value, id %in% analysis$user_ids)
  flags <- c(
    fit_flags(estimated, fit, analysis$criteria),
    if (extrapolated && !is.na(auctau)) "auctau-extrapolated"
  )
  list(
    id = id,
    cmax = cmax,
    tmax = PKNCA::pk.calc.tmax(conc[within], time[within]),
    cmin = cmin,
    ctau = ctau,
    auctau = auctau,
    cavg = cavg,
    fluctuation = PKNCA::pk.calc.deg.fluc(cmax, cmin, cavg),
    swing = if (cmin > 0) PKNCA::pk.calc.swing(cmax, cmin) else NA_real_,
    halfLife = if (estimated) value("half.life") else NA_real_,
    lambdaZ = if (estimated) lambda_z else NA_real_,
    accumulationIndex = if (estimated) 1 / (1 - exp(-lambda_z * tau)) else NA_real_,
    cl = cl,
    vz = if (estimated) PKNCA::pk.calc.vz(cl, lambda_z) else NA_real_,
    lambdaZFit = fit,
    flags = as.list(flags)
  )
}

# Ctau and AUCtau when the curve falls from Clast at Tlast (before tau) to a
# concentration of 0: a straight line to that 0, which may come after tau.
ctau_auctau_falling_to_zero <- function(curve, tlast, clast, tau) {
  measured <- curve$time <= tlast
  tzero <- min(curve$time[curve$time > tlast])
  if (tau >= tzero) {
    return(list(ctau = 0, auctau = PKNCA::pk.calc.auc.all(curve$conc, curve$time)))
  }
  ctau <- clast * (tzero - tau) / (tzero - tlast)
  list(
    ctau = ctau,
    auctau = PKNCA::pk.calc.auc.last(curve$conc[measured], curve$time[measured]) +
      PKNCA::pk.calc.auc.all(c(clast, ctau), c(tlast, tau), interval = c(tlast, tau), method = "linear")
  )
}

# The concentration-time curve the interval's areas are computed on, with a
# point at the dose time (time 0) as described above.
interval_curve <- function(conc, time, cmin, iv_bolus) {
  if (iv_bolus) {
    after <- time > 0
    c0 <- PKNCA::pk.calc.c0(conc[after], time[after], time.dose = 0, method = c("logslope", "c1"))
    return(data.frame(conc = c(c0, conc[after]), time = c(0, time[after])))
  }
  if (any(time == 0)) return(data.frame(conc = conc, time = time))
  data.frame(conc = c(cmin, conc), time = c(0, time))
}

# Each subject's last dose.
last_doses <- function(doses) {
  doses <- doses[order(doses$ID, doses$TIME), ]
  doses[!duplicated(doses$ID, fromLast = TRUE), ]
}

# Whether times after the dose fall within the dosing interval, allowing for
# the rounding in TIME minus the dose time.
within_tau <- function(time, tau) time <= tau + 1e-9 * max(1, tau)

# The observations from each subject's last dose on.
observations_since_last_dose <- function(observations, doses) {
  observations[time_since_last_dose(observations, doses) >= 0, ]
}

# Each observation's time after its subject's last dose.
time_since_last_dose <- function(observations, doses) {
  observations$TIME - doses$TIME[match(observations$ID, doses$ID)]
}

# Every subject with observations needs at least one after the dose time and
# within the dosing interval, once BLQ records are handled: a pre-dose sample
# alone describes no interval.
check_interval_sampled <- function(observations, doses, tau, subjects) {
  since_dose <- time_since_last_dose(observations, doses)
  in_interval <- observations$ID[since_dose > 0 & within_tau(since_dose, tau)]
  empty <- setdiff(subjects, in_interval)
  if (length(empty) > 0L) {
    stop(sprintf(
      "Subject %s has no concentrations within tau after its last dose.",
      paste(empty, collapse = ", ")
    ))
  }
}
