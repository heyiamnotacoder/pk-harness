# Initial values a Specification leaves out, derived from the Dataset in R
# (ADR-0001) and recorded with the fit with the method that gave them.
#
# Each subject's first dosing interval is summarised the way a quick NCA would:
# the dose, AUC to the last sample by the linear trapezoidal rule, Cmax, Tmax,
# the terminal slope from the last three positive concentrations, and the
# first time with a measurable concentration. Medians across subjects then
# give the initial values below. They only start the estimation: a poor guess
# costs iterations, not correctness.

initial_methods <- list(
  CL = "dose / AUC to infinity (AUC to the last sample plus Clast / lambda-z), median over subjects",
  VMAX = "2 x CL x KM, with CL and KM derived as for the linear Model, so that CL = VMAX / (2 KM) at C = KM",
  KM = "median Cmax",
  VC = "CL / lambda-z (median lambda-z over subjects), divided equally among the compartments",
  Q = "equal to CL",
  VP = "CL / lambda-z, divided equally among the compartments",
  Q2 = "equal to CL",
  VP2 = "CL / lambda-z, divided equally among the compartments",
  KA = "3 / median Tmax",
  D1 = "median Tmax",
  TLAG = "half the median time of the first measurable concentration"
)

# One row per subject: what its first dosing interval shows.
subject_summaries <- function(frame) {
  rows <- lapply(split(frame, frame$ID), function(s) {
    doses <- s[s$EVID == 1, , drop = FALSE]
    if (nrow(doses) == 0L) return(NULL)
    start <- min(doses$TIME)
    end <- if (nrow(doses) > 1L) sort(doses$TIME)[[2]] else Inf
    censored <- if (is.null(s$CENS)) rep(0, nrow(s)) else s$CENS
    o <- s[s$EVID == 0 & s$TIME >= start & s$TIME < end & !is.na(s$DV) & censored == 0, , drop = FALSE]
    o <- o[order(o$TIME), , drop = FALSE]
    t <- o$TIME - start
    c <- o$DV
    positive <- c > 0
    if (sum(positive) < 1L) return(NULL)
    auc <- if (length(t) > 1L) sum(diff(t) * (head(c, -1) + tail(c, -1)) / 2) else NA_real_
    tail3 <- tail(which(positive), 3L)
    lambda <- NA_real_
    if (length(tail3) == 3L) {
      slope <- stats::coef(stats::lm(log(c[tail3]) ~ t[tail3]))[[2]]
      if (is.finite(slope) && slope < 0) lambda <- -slope
    }
    peak <- which.max(c)
    data.frame(
      dose = doses$AMT[doses$TIME == start][[1]],
      auc = auc,
      clast = c[[max(which(positive))]],
      cmax = c[[peak]],
      tmax = t[[peak]],
      lambda = lambda,
      first = t[[min(which(positive))]]
    )
  })
  do.call(rbind, rows)
}

positive_median <- function(x, what) {
  value <- stats::median(x[is.finite(x) & x > 0])
  if (!is.finite(value)) {
    stop(sprintf("Could not derive %s from the Dataset; give its initial value in the Specification.", what))
  }
  value
}

#' Initial values of the parameters left out, in the Model's own units.
#'
#' @param parameters The parameters the structure needs.
#' @param frame The fit's data (fit_data()).
#' @return A named list: each derived parameter's value.
#' @noRd
derive_parameters <- function(parameters, frame) {
  s <- subject_summaries(frame)
  if (is.null(s) || nrow(s) == 0L) stop("No subject has a dose followed by a measurable concentration.")
  lambda <- positive_median(s$lambda, "the terminal slope (lambda-z)")
  auc_inf <- s$auc + s$clast / lambda
  cl <- positive_median(s$dose / auc_inf, "CL")
  compartments <- sum(c("VC", "VP", "VP2") %in% parameters)
  volume <- cl / lambda / compartments
  km <- positive_median(s$cmax, "KM")
  tmax <- positive_median(s$tmax, "Tmax")
  derived <- list(
    CL = cl, VMAX = 2 * cl * km, KM = km, VC = volume, Q = cl, VP = volume, Q2 = cl, VP2 = volume,
    KA = 3 / tmax, D1 = tmax, TLAG = positive_median(s$first, "the first measurable time") / 2
  )
  derived[parameters]
}

# Initial SDs of the residual error parts left out: 10% for the proportional
# part, and a tenth (alone) or a twentieth (with a proportional part) of the
# median observed concentration for the additive part.
residual_methods <- list(
  proportional = "0.1 (10%)",
  additive = "a tenth of the median observed concentration (a twentieth in a combined error model)"
)

derive_residual <- function(type, frame) {
  observed <- frame$DV[frame$EVID == 0 & !is.na(frame$DV) & frame$DV > 0]
  median_dv <- if (length(observed) > 0L) stats::median(observed) else 1
  list(
    additive = if (type == "combined") median_dv / 20 else median_dv / 10,
    proportional = 0.1
  )
}

# The initial θ of a covariate effect left out: 0.1 for power and categorical
# effects, and 0.1 per standard deviation of the covariate for linear and
# exponential ones, so that one SD changes the parameter by about 10%.
covariate_method <- list(
  power = "0.1",
  categorical = "0.1 for each category",
  linear = "0.1 / SD of the covariate over subjects",
  exponential = "0.1 / SD of the covariate over subjects"
)

derive_covariate_initial <- function(form, values) {
  if (form %in% c("power", "categorical")) return(0.1)
  spread <- stats::sd(values)
  if (!is.finite(spread) || spread == 0) 0.1 else 0.1 / spread
}
