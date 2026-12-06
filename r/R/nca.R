# Non-compartmental analysis with PKNCA, after a single dose or at steady state.
#
# params:
#   data              the Dataset's columns in the standard NONMEM-style layout
#                     (ID, TIME, DV, AMT, EVID, MDV, BLQ and LLOQ when the
#                     Dataset has records below the limit of quantification,
#                     and DUR for infusions), one JSON array per column.
#                     Observations are the rows with EVID 0 and MDV 0; doses
#                     are the rows with EVID 1. DUR is each infusion's
#                     duration in TIME units, on every dose record.
#   route             "extravascular", "iv-bolus" or "iv-infusion".
#   tau               null for single-dose NCA, where each subject has exactly one
#                     dose. Otherwise the dosing interval in TIME units: each
#                     subject's last dose is analysed at steady state over
#                     [dose, dose + tau] (nca-steady-state.R).
#   aucMethod         "linear" (linear trapezoidal) or "linear-up-log-down".
#   blqRule           {leading, embedded, trailing}: how BLQ records are
#                     handled in each position (nca-blq.R); null when the
#                     Dataset has none.
#   lambdaZPoints     optional list of {id, times}: the times after the (last)
#                     dose of the observations to fit λz on for that subject.
#                     Other subjects use PKNCA's automatic rule.
#   units             {dose, doseBasis}: the dose unit and the concentration's
#                     mass or amount unit. Doses are converted to doseBasis, so
#                     CL and Vz come out in the concentration's volume unit.
#
# After a single dose, returns per subject Cmax, Tmax, AUClast, AUCinf
# (observed), AUC%extrapolated, terminal half-life, λz, CL (CL/F) and Vz (Vz/F);
# at steady state, the parameters in nca-steady-state.R. Both also return the
# λz fit and its quality flags per subject, PKNCA's fit criteria, and summary
# statistics across subjects, and per subject the analysed infusion's
# duration (null unless the route is "iv-infusion"). Times in the results (Tmax, the λz fit's first
# and last time) are times after the dose. Values that cannot be computed are
# null.
nca <- function(params) {
  rows <- nca_rows(params$data)
  observations <- rows[rows$EVID == 0 & rows$MDV == 0, c("ID", "TIME", "DV", "BLQ", "LLOQ")]
  doses <- rows[rows$EVID == 1, c("ID", "TIME", "AMT", "DUR")]
  check_dosed(observations, doses)
  if (identical(params$route, "iv-infusion") && anyNA(doses$DUR)) {
    stop("nca: every infusion's dose record needs its duration (DUR).")
  }
  steady_state <- !is.null(params$tau)
  if (steady_state) {
    doses <- last_doses(doses)
    # BLQ positions are relative to the profile after the last dose.
    subjects <- unique(observations$ID)
    observations <- apply_blq_rule(observations_since_last_dose(observations, doses), doses, params$blqRule)
    check_interval_sampled(observations, doses, params$tau, subjects)
  } else {
    check_single_doses(doses)
    observations <- apply_blq_rule(observations, doses, params$blqRule)
  }
  doses$AMT <- convert_quantity(doses$AMT, params$units$dose, params$units$doseBasis)

  route <- params$route
  user_points <- params$lambdaZPoints %||% list()
  observations$LAMBDA_Z <- lambda_z_points(observations, doses, user_points)
  analysis <- list(
    route = route,
    options = list(
      auc.method = if (identical(params$aucMethod, "linear")) "linear" else "lin up/log down",
      # After an IV bolus the first sample is already on the decline, so it may
      # belong to the terminal phase (as in Phoenix WinNonlin); after
      # extravascular doses and infusions PKNCA's default excludes Cmax from the fit.
      allow.tmax.in.half.life = identical(route, "iv-bolus"),
      # BLQ records were handled by the user's rule (nca-blq.R); any 0 left is
      # a concentration of 0.
      conc.blq = "keep"
    ),
    criteria = list(
      minAdjRSquared = PKNCA::PKNCA.options("min.hl.r.squared"),
      minSpanRatio = PKNCA::PKNCA.options("min.span.ratio"),
      maxAucPctExtrap = PKNCA::PKNCA.options("max.aucinf.pext")
    ),
    user_ids = vapply(user_points, function(p) as.numeric(p$id), numeric(1))
  )

  subjects <- if (steady_state) {
    steady_state_nca(observations, doses, params$tau, analysis)
  } else {
    single_dose_nca(observations, doses, analysis)
  }
  parameters <- if (steady_state) steady_state_parameters else single_dose_parameters
  list(
    fitCriteria = analysis$criteria,
    subjects = lapply(subjects, with_infusion_duration, doses = doses, route = route),
    summary = summarise_parameters(subjects, parameters)
  )
}

single_dose_nca <- function(observations, doses, analysis) {
  iv_bolus <- identical(analysis$route, "iv-bolus")
  # Without a concentration at the dose time, the curve starts from zero there.
  # After an IV bolus, PKNCA's IV AUCs then replace that first segment with one
  # from the back-extrapolated C0. The zero is added here rather than through
  # PKNCA's start_conc0 imputation, which misaligns include_half.life points.
  observations <- with_zero_at_dose(observations, doses)

  # One interval per subject, from its dose onwards.
  auc <- if (iv_bolus) c(last = "aucivlast", inf = "aucivinf.obs") else c(last = "auclast", inf = "aucinf.obs")
  intervals <- data.frame(
    ID = doses$ID, start = doses$TIME, end = Inf,
    cmax = TRUE, tmax = TRUE, half.life = TRUE
  )
  intervals[[auc[["last"]]]] <- TRUE
  intervals[[auc[["inf"]]]] <- TRUE
  results <- run_pknca(observations, doses, intervals, analysis)

  lapply(sort(unique(observations$ID)), function(id) {
    single_dose_result(id, result_values(results, id), auc, sum(doses$AMT[doses$ID == id]), analysis)
  })
}

# PKNCA's results for the intervals, with the analysis's options.
run_pknca <- function(observations, doses, intervals, analysis) {
  # The terminal phase is fitted on measurable concentrations only: BLQ records
  # given LLOQ/2 are left out of the automatic fit (zeros always are).
  observations$EXCLUDE_LAMBDA_Z <- observations$BLQ == 1
  # User-chosen points, where given, take precedence over the exclusion.
  user_chosen <- if (any(!is.na(observations$LAMBDA_Z))) list(include_half.life = "LAMBDA_Z")
  conc <- do.call(PKNCA::PKNCAconc, c(
    list(observations, DV ~ TIME | ID, exclude_half.life = "EXCLUDE_LAMBDA_Z"),
    user_chosen
  ))
  dose <- if (identical(analysis$route, "extravascular")) {
    PKNCA::PKNCAdose(doses, AMT ~ TIME | ID, route = "extravascular")
  } else {
    doses$DURATION <- if (identical(analysis$route, "iv-infusion")) doses$DUR else 0
    PKNCA::PKNCAdose(doses, AMT ~ TIME | ID, route = "intravascular", duration = "DURATION")
  }
  nca_data <- PKNCA::PKNCAdata(conc, dose, intervals = intervals, options = analysis$options)
  # PKNCA 0.12 computes the back-extrapolated segment of its IV AUCs with the
  # global auc.method rather than the one given to PKNCAdata, so set it globally
  # too while this analysis runs.
  with_pknca_options(analysis$options, as.data.frame(PKNCA::pk.nca(nca_data)))
}

# A subject's results with its analysed dose's infusion duration: NA unless
# the doses are infusions.
with_infusion_duration <- function(subject, doses, route) {
  infused <- identical(route, "iv-infusion")
  subject$infusionDuration <- if (infused) doses$DUR[doses$ID == subject$id][1L] else NA_real_
  subject
}

# A function giving one subject's value of a PKNCA parameter, NA when absent.
result_values <- function(results, id) {
  function(parameter) {
    found <- results$PPORRES[results$ID == id & results$PPTESTCD == parameter]
    if (length(found) == 0L || is.na(found[1L])) NA_real_ else found[1L]
  }
}

# Evaluate expr with PKNCA's global options set, then restore them: the R
# process serves many requests.
with_pknca_options <- function(options, expr) {
  previous <- PKNCA::PKNCA.options()[names(options)]
  on.exit(do.call(PKNCA::PKNCA.options, previous), add = TRUE)
  do.call(PKNCA::PKNCA.options, options)
  expr
}

# The parameters reported per subject and summarised across subjects.
single_dose_parameters <- c("cmax", "tmax", "auclast", "aucinf", "aucPctExtrap", "halfLife", "lambdaZ", "cl", "vz")

single_dose_result <- function(id, value, auc, dose, analysis) {
  lambda_z <- value("lambda.z")
  auclast <- value(auc[["last"]])
  aucinf <- if (is.na(lambda_z)) NA_real_ else value(auc[["inf"]])
  estimated <- !is.na(lambda_z) && !is.na(aucinf)
  pct_extrap <- if (estimated) PKNCA::pk.calc.aucpext(auclast, aucinf) else NA_real_
  cl <- if (estimated) PKNCA::pk.calc.cl(dose, aucinf) else NA_real_
  vz <- if (estimated) PKNCA::pk.calc.vz(cl, lambda_z) else NA_real_
  fit <- lambda_z_fit(value, id %in% analysis$user_ids)
  flags <- c(
    fit_flags(estimated, fit, analysis$criteria),
    if (estimated && isTRUE(pct_extrap > analysis$criteria$maxAucPctExtrap)) "auc-extrapolation-high"
  )
  list(
    id = id,
    cmax = value("cmax"),
    tmax = value("tmax"),
    auclast = auclast,
    aucinf = aucinf,
    aucPctExtrap = pct_extrap,
    halfLife = if (estimated) value("half.life") else NA_real_,
    lambdaZ = if (estimated) lambda_z else NA_real_,
    cl = cl,
    vz = vz,
    lambdaZFit = fit,
    # A list, so that one flag still serialises as a JSON array.
    flags = as.list(flags)
  )
}

# The λz fit as PKNCA reports it.
lambda_z_fit <- function(value, user_selected) {
  list(
    selection = if (user_selected) "user" else "automatic",
    points = if (is.na(value("lambda.z.n.points"))) NA_integer_ else as.integer(value("lambda.z.n.points")),
    firstTime = value("lambda.z.time.first"),
    lastTime = value("lambda.z.time.last"),
    adjRSquared = value("adj.r.squared"),
    spanRatio = value("span.ratio")
  )
}

# Flags for a λz fit that is missing or falls short of PKNCA's criteria.
fit_flags <- function(estimated, fit, criteria) {
  if (!estimated) return("lambda-z-not-estimated")
  c(
    if (isTRUE(fit$adjRSquared < criteria$minAdjRSquared)) "adj-r-squared-low",
    if (isTRUE(fit$spanRatio < criteria$minSpanRatio)) "span-ratio-short"
  )
}

# n, mean, SD, geometric mean, arithmetic and geometric CV%, median and range of each
# parameter across the subjects that have a value. Every subject with a value
# counts, flagged or not; the flags are reported per subject.
summarise_parameters <- function(subjects, parameters) {
  stats <- lapply(parameters, function(parameter) {
    values <- vapply(subjects, function(s) s[[parameter]], numeric(1))
    summarise_values(values[!is.na(values)])
  })
  stats::setNames(stats, parameters)
}

summarise_values <- function(x) {
  n <- length(x)
  if (n == 0L) {
    return(list(n = 0L, mean = NA_real_, sd = NA_real_, geometricMean = NA_real_, cv = NA_real_,
                geometricCv = NA_real_, median = NA_real_, min = NA_real_, max = NA_real_))
  }
  m <- mean(x)
  s <- if (n >= 2L) stats::sd(x) else NA_real_
  positive <- all(x > 0)
  sd_log <- if (positive && n >= 2L) stats::sd(log(x)) else NA_real_
  list(
    n = n,
    mean = m,
    sd = s,
    geometricMean = if (positive) exp(mean(log(x))) else NA_real_,
    cv = if (!is.na(s) && m != 0) 100 * s / m else NA_real_,
    geometricCv = if (!is.na(sd_log)) 100 * sqrt(exp(sd_log^2) - 1) else NA_real_,
    median = stats::median(x),
    min = min(x),
    max = max(x)
  )
}

nca_rows <- function(data) {
  required <- c("ID", "TIME", "DV", "AMT", "EVID", "MDV")
  missing <- setdiff(required, names(data))
  if (length(missing) > 0L) {
    stop(sprintf("nca: the Dataset lacks column(s) %s.", paste(missing, collapse = ", ")))
  }
  rows <- as.data.frame(lapply(stats::setNames(required, required), function(column) as.numeric(data[[column]])))
  # Without BLQ records the Dataset has no BLQ and LLOQ columns.
  rows$BLQ <- if (is.null(data$BLQ)) 0 else as.numeric(data$BLQ)
  rows$LLOQ <- if (is.null(data$LLOQ)) NA_real_ else as.numeric(data$LLOQ)
  # Only infusions have a DUR column.
  rows$DUR <- if (is.null(data$DUR)) NA_real_ else as.numeric(data$DUR)
  rows
}

check_dosed <- function(observations, doses) {
  undosed <- setdiff(unique(observations$ID), doses$ID)
  if (length(undosed) > 0L) {
    stop(sprintf("Subject %s has concentrations but no dose record.", paste(undosed, collapse = ", ")))
  }
}

check_single_doses <- function(doses) {
  counts <- table(doses$ID)
  repeated <- names(counts)[counts > 1L]
  if (length(repeated) > 0L) {
    stop(sprintf(
      "Subject %s has %d doses. Give the dosing interval (tau) to analyse the last dose at steady state; without it, NCA covers a single dose.",
      repeated[1L], counts[[repeated[1L]]]
    ))
  }
}

# Add a zero concentration at the dose time for each subject without one. Its
# LAMBDA_Z is FALSE for subjects with user-chosen points, NA otherwise.
with_zero_at_dose <- function(observations, doses) {
  measured <- mapply(
    function(id, time) any(observations$ID == id & observations$TIME == time),
    doses$ID, doses$TIME
  )
  if (all(measured)) return(observations)
  added <- doses[!measured, c("ID", "TIME")]
  added$DV <- 0
  added$BLQ <- 0
  added$LLOQ <- NA_real_
  added$LAMBDA_Z <- ifelse(
    added$ID %in% observations$ID[!is.na(observations$LAMBDA_Z)], FALSE, NA
  )
  combined <- rbind(observations, added[, names(observations)])
  combined[order(combined$ID, combined$TIME), ]
}

# The LAMBDA_Z column PKNCA reads as include_half.life: TRUE for the points a
# user chose, FALSE for that subject's other points, NA for subjects left to the
# automatic rule. Users give times after the dose, as results report them.
lambda_z_points <- function(observations, doses, user_points) {
  include <- rep(NA, nrow(observations))
  for (point in user_points) {
    id <- as.numeric(point$id)
    times <- as.numeric(point$times)
    mine <- observations$ID == id
    if (!any(mine)) stop(sprintf("There is no subject %s with concentrations in the Dataset.", format(id)))
    after_dose <- observations$TIME[mine] - doses$TIME[doses$ID == id]
    measurable <- measurable_concentrations(observations[mine, ])
    absent <- times[!matches_any(times, after_dose[measurable])]
    if (length(absent) > 0L) {
      stop(sprintf(
        "Subject %s has no measurable concentration at time %s after the dose.",
        format(id), format(absent[1L])
      ))
    }
    include[mine] <- measurable & matches_any(after_dose, times)
  }
  include
}

# Which of x equal one of targets, allowing for the rounding in TIME minus the
# dose time.
matches_any <- function(x, targets) {
  vapply(x, function(value) any(abs(targets - value) <= 1e-9 * max(1, abs(value))), logical(1))
}
