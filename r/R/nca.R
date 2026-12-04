# Single-dose non-compartmental analysis with PKNCA.
#
# params:
#   data           the Dataset's columns in the standard NONMEM-style layout
#                  (ID, TIME, DV, AMT, EVID, MDV), one JSON array per column.
#                  Observations are the rows with EVID 0 and MDV 0; doses are the
#                  rows with EVID 1. Each subject has exactly one dose.
#   route          "extravascular" or "iv-bolus".
#   aucMethod      "linear" (linear trapezoidal) or "linear-up-log-down".
#   lambdaZPoints  optional list of {id, times}: the times after the dose of the
#                  observations to fit λz on for that subject. Other subjects
#                  use PKNCA's automatic rule.
#   units          {dose, doseBasis}: the dose unit and the concentration's mass
#                  or amount unit. Doses are converted to doseBasis, so CL and Vz
#                  come out in the concentration's volume unit.
#
# Returns, per subject, Cmax, Tmax, AUClast, AUCinf (observed), AUC%extrapolated,
# terminal half-life, λz, CL (CL/F) and Vz (Vz/F), the λz fit and its quality
# flags; PKNCA's fit criteria; and summary statistics across subjects. Times in
# the results (Tmax, the λz fit's first and last time) are times after the dose.
# Values that cannot be computed are null.
nca <- function(params) {
  rows <- nca_rows(params$data)
  observations <- rows[rows$EVID == 0 & rows$MDV == 0, c("ID", "TIME", "DV")]
  doses <- rows[rows$EVID == 1, c("ID", "TIME", "AMT")]
  check_single_doses(observations, doses)
  doses$AMT <- convert_quantity(doses$AMT, params$units$dose, params$units$doseBasis)

  iv_bolus <- identical(params$route, "iv-bolus")
  user_points <- params$lambdaZPoints %||% list()
  observations$LAMBDA_Z <- lambda_z_points(observations, doses, user_points)
  # Without a concentration at the dose time, the curve starts from zero there.
  # After an IV bolus, PKNCA's IV AUCs then replace that first segment with one
  # from the back-extrapolated C0. The zero is added here rather than through
  # PKNCA's start_conc0 imputation, which misaligns include_half.life points.
  observations <- with_zero_at_dose(observations, doses)
  conc <- if (any(!is.na(observations$LAMBDA_Z))) {
    PKNCA::PKNCAconc(observations, DV ~ TIME | ID, include_half.life = "LAMBDA_Z")
  } else {
    PKNCA::PKNCAconc(observations, DV ~ TIME | ID)
  }
  dose <- PKNCA::PKNCAdose(
    doses, AMT ~ TIME | ID,
    route = if (iv_bolus) "intravascular" else "extravascular"
  )

  # One interval per subject, from its dose onwards.
  auc <- if (iv_bolus) c(last = "aucivlast", inf = "aucivinf.obs") else c(last = "auclast", inf = "aucinf.obs")
  intervals <- data.frame(
    ID = doses$ID, start = doses$TIME, end = Inf,
    cmax = TRUE, tmax = TRUE, half.life = TRUE
  )
  intervals[[auc[["last"]]]] <- TRUE
  intervals[[auc[["inf"]]]] <- TRUE

  options <- list(
    auc.method = if (identical(params$aucMethod, "linear")) "linear" else "lin up/log down",
    # After an IV bolus the first sample is already on the decline, so it may
    # belong to the terminal phase (as in Phoenix WinNonlin); after
    # extravascular doses PKNCA's default excludes Cmax from the fit.
    allow.tmax.in.half.life = iv_bolus
  )
  nca_data <- PKNCA::PKNCAdata(conc, dose, intervals = intervals, options = options)
  # PKNCA 0.12 computes the back-extrapolated segment of its IV AUCs with the
  # global auc.method rather than the one given to PKNCAdata, so set it globally
  # too while this analysis runs.
  results <- with_pknca_options(options, as.data.frame(PKNCA::pk.nca(nca_data)))

  criteria <- list(
    minAdjRSquared = PKNCA::PKNCA.options("min.hl.r.squared"),
    minSpanRatio = PKNCA::PKNCA.options("min.span.ratio"),
    maxAucPctExtrap = PKNCA::PKNCA.options("max.aucinf.pext")
  )
  user_ids <- vapply(user_points, function(p) as.numeric(p$id), numeric(1))
  subjects <- lapply(sort(unique(observations$ID)), function(id) {
    value <- function(parameter) {
      found <- results$PPORRES[results$ID == id & results$PPTESTCD == parameter]
      if (length(found) == 0L || is.na(found[1L])) NA_real_ else found[1L]
    }
    subject_result(id, value, auc, sum(doses$AMT[doses$ID == id]), id %in% user_ids, criteria)
  })

  list(
    fitCriteria = criteria,
    subjects = subjects,
    summary = summarise_parameters(subjects)
  )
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
nca_parameters <- c("cmax", "tmax", "auclast", "aucinf", "aucPctExtrap", "halfLife", "lambdaZ", "cl", "vz")

subject_result <- function(id, value, auc, dose, user_selected, criteria) {
  lambda_z <- value("lambda.z")
  auclast <- value(auc[["last"]])
  aucinf <- if (is.na(lambda_z)) NA_real_ else value(auc[["inf"]])
  estimated <- !is.na(lambda_z) && !is.na(aucinf)
  pct_extrap <- if (estimated) PKNCA::pk.calc.aucpext(auclast, aucinf) else NA_real_
  cl <- if (estimated) PKNCA::pk.calc.cl(dose, aucinf) else NA_real_
  vz <- if (estimated) PKNCA::pk.calc.vz(cl, lambda_z) else NA_real_
  fit <- list(
    selection = if (user_selected) "user" else "automatic",
    points = if (is.na(value("lambda.z.n.points"))) NA_integer_ else as.integer(value("lambda.z.n.points")),
    firstTime = value("lambda.z.time.first"),
    lastTime = value("lambda.z.time.last"),
    adjRSquared = value("adj.r.squared"),
    spanRatio = value("span.ratio")
  )
  flags <- if (!estimated) {
    "lambda-z-not-estimated"
  } else {
    c(
      if (isTRUE(fit$adjRSquared < criteria$minAdjRSquared)) "adj-r-squared-low",
      if (isTRUE(fit$spanRatio < criteria$minSpanRatio)) "span-ratio-short",
      if (isTRUE(pct_extrap > criteria$maxAucPctExtrap)) "auc-extrapolation-high"
    )
  }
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

# n, mean, SD, geometric mean, arithmetic and geometric CV%, median and range of each
# parameter across the subjects that have a value. Every subject with a value
# counts, flagged or not; the flags are reported per subject.
summarise_parameters <- function(subjects) {
  stats <- lapply(nca_parameters, function(parameter) {
    values <- vapply(subjects, function(s) s[[parameter]], numeric(1))
    summarise_values(values[!is.na(values)])
  })
  stats::setNames(stats, nca_parameters)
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
  as.data.frame(lapply(stats::setNames(required, required), function(column) as.numeric(data[[column]])))
}

check_single_doses <- function(observations, doses) {
  counts <- table(doses$ID)
  repeated <- names(counts)[counts > 1L]
  if (length(repeated) > 0L) {
    stop(sprintf(
      "Subject %s has %d doses. This NCA covers single doses; multiple-dose and steady-state NCA come later.",
      repeated[1L], counts[[repeated[1L]]]
    ))
  }
  undosed <- setdiff(unique(observations$ID), doses$ID)
  if (length(undosed) > 0L) {
    stop(sprintf("Subject %s has concentrations but no dose record.", paste(undosed, collapse = ", ")))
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
    measurable <- !is.na(observations$DV[mine]) & observations$DV[mine] > 0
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
