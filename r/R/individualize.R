# Dose Individualization (M5-2, D39, D43): one patient's Dosing Range from a
# Published Model.
#
# Node sends the Model text from the library (checked like a Custom Model and
# built from the checked tree, never evaluated: ADR-0007), its covariates'
# definitions and parameters, the source population's ranges, the patient
# (inputs with documented defaults filled in, doses and levels at a day and
# clock time), the Exposure Targets, the practical intervals, the dose grid
# and infusion rule, and optionally how many samples to draw for the
# probability of meeting the targets. Every number is computed here.
#
# Without levels the patient's parameters are the Model's typical values for
# their covariates (η = 0, a priori). With levels, η is the maximum a
# posteriori estimate with θ, Ω and σ fixed (nlmixr2est's posthoc), and its
# uncertainty the posterior's normal approximation (FOCEi's inverse Hessian).
# For each interval, every dose on the grid is simulated to steady state for
# this patient, without residual error, and its exposure judged against
# every target as Regimen Simulation judges it (simulate.R).

# Steady state: the trough after a dose changes by less than this share from
# the trough after the dose before, within at most this many doses.
steady_trough_change <- 0.01
steady_maximum_doses <- 30L

#' One patient's Dosing Range from a Published Model.
#'
#' @param params list(code, units = list(time, concentration, amount),
#'   covariates (definitions by name), parameters (by name: list(unit,
#'   modelUnit)), ranges = list(list(of, kind = "input" | "covariate",
#'   minimum, maximum, unit, basis, reported)), patient = list(inputs, doses =
#'   list(list(amount, start = list(day, clock), infusionDuration)), levels =
#'   list(list(concentration | belowLimit, time = list(day, clock)))),
#'   targets (as simulate_regimen takes them), intervals (quantities),
#'   grid = list(minimum, maximum, step), infusion = list(minimumDuration,
#'   maximumRate), uncertainty (NULL or list(samples)), seed).
#' @noRd
individualize_dose <- function(params) {
  require_fitting()
  units <- params$units
  definitions <- params$covariates
  patient <- params$patient
  covariates <- covariate_values(definitions, patient$inputs)
  model <- published_model(params$code, names(definitions))
  history <- patient_history(patient, units)

  estimate <- if (length(history$levels) == 0L) {
    list(approach = "a-priori", eta = NULL, covariance = NULL)
  } else {
    map_estimate(model, history, covariates)
  }
  etas <- rownames(model$ui$omega) %||% character(0)
  typical <- model$params
  individual <- typical
  if (!is.null(estimate$eta)) individual[etas] <- estimate$eta[etas]

  targets <- lapply(params$targets, target_in_model_units, units = units)
  samples <- uncertainty_samples(params$uncertainty, params$seed, model, estimate, individual)
  intervals <- lapply(params$intervals, function(interval) {
    dosing_range(model, interval, params, targets, individual, samples, covariates)
  })
  warnings <- unique(unlist(lapply(intervals, `[[`, "warnings")))

  list(
    approach = estimate$approach,
    covariates = covariates,
    extrapolation = I(extrapolation_warnings(params$ranges, patient$inputs, covariates, definitions)),
    parameters = lapply(names(params$parameters), function(name) {
      parameter <- params$parameters[[name]]
      at <- function(values) {
        solved <- solve_patient(model, rxode2::et(0), values, covariates)
        if (!name %in% names(solved)) stop(sprintf("The Published Model computes no %s.", name), call. = FALSE)
        convert_unit(solved[[name]][[1L]], parameter$modelUnit, parameter$unit)
      }
      list(name = name, typical = at(typical), individual = at(individual))
    }),
    eta = if (is.null(estimate$eta)) NULL else as.list(estimate$eta[etas]),
    levels = level_predictions(model, history, typical, individual, covariates, units),
    intervals = lapply(intervals, function(i) i[c("steadyStateDoses", "doses")]),
    warnings = I(c(estimate$warnings, warnings) %||% character(0))
  )
}

# Hours since the first dose given, from a day of treatment and a clock time.
treatment_hours <- function(time) {
  parts <- as.integer(strsplit(time$clock, ":", fixed = TRUE)[[1]])
  (time$day - 1) * 24 + parts[[1]] + parts[[2]] / 60
}

# The patient's doses and levels in the Model's units, timed from the first dose.
patient_history <- function(patient, units) {
  if (length(patient$doses) == 0L && length(patient$levels) > 0L) {
    stop("Levels need the doses given before them: give the patient's doses.", call. = FALSE)
  }
  starts <- vapply(patient$doses, function(d) treatment_hours(d$start), 0)
  first <- if (length(starts) > 0L) min(starts) else 0
  hours <- function(time) convert_unit(treatment_hours(time) - first, "h", units$time)
  doses <- lapply(patient$doses, function(d) list(
    time = hours(d$start),
    amount = convert_quantity(d$amount$value, d$amount$unit, units$amount),
    duration = if (is.null(d$infusionDuration)) NULL else convert_unit(d$infusionDuration$value, d$infusionDuration$unit, units$time)
  ))
  levels <- lapply(patient$levels, function(l) {
    time <- hours(l$time)
    if (time < 0) stop(sprintf("The level at day %d, %s comes before the first dose.", l$time$day, l$time$clock), call. = FALSE)
    observed <- l$concentration %||% l$belowLimit
    list(
      time = time,
      value = convert_unit(observed$value, observed$unit, units$concentration),
      unit = observed$unit,
      censored = is.null(l$concentration)
    )
  })
  list(doses = doses, levels = levels)
}

# The patient's η by maximum a posteriori with θ, Ω and σ fixed: nlmixr2est's
# posthoc estimation on the patient's doses and levels, a level below the
# limit of quantification censored at its limit (M3).
map_estimate <- function(model, history, covariates) {
  has_duration <- any(vapply(history$doses, function(d) !is.null(d$duration), TRUE))
  doses <- do.call(rbind, lapply(history$doses, function(d) data.frame(
    TIME = d$time, AMT = d$amount, EVID = 1L, DV = 0, CENS = 0L,
    DUR = if (is.null(d$duration)) 0 else d$duration
  )))
  levels <- do.call(rbind, lapply(history$levels, function(l) data.frame(
    TIME = l$time, AMT = 0, EVID = 0L, DV = l$value, CENS = if (l$censored) 1L else 0L, DUR = 0
  )))
  data <- rbind(doses, levels)
  data <- data[order(data$TIME, -data$EVID), , drop = FALSE]
  if (!has_duration) data$DUR <- NULL
  if (!any(data$CENS == 1L)) data$CENS <- NULL
  data <- cbind(data.frame(ID = 1L), data, as.data.frame(covariates))
  warnings <- character(0)
  fit <- tryCatch(
    withCallingHandlers(
      suppressMessages(nlmixr2est::nlmixr2(
        model$ui, data, est = "posthoc",
        control = nlmixr2est::foceiControl(print = 0L, covMethod = "", calcTables = FALSE)
      )),
      warning = function(w) {
        warnings <<- c(warnings, sprintf("nlmixr2 warned while estimating the patient's parameters: %s", without_numbers(conditionMessage(w))))
        invokeRestart("muffleWarning")
      }
    ),
    error = function(e) stop(sprintf("nlmixr2 could not estimate the patient's parameters: %s", without_numbers(conditionMessage(e))), call. = FALSE)
  )
  names <- setdiff(names(fit$eta), "ID")
  eta <- stats::setNames(as.numeric(fit$eta[1L, names]), names)
  list(
    approach = "bayesian",
    eta = eta,
    covariance = fit$env$phiC[[1L]],
    warnings = unique(warnings)
  )
}

# The samples of the patient's parameters for the probability of meeting the
# targets: η from Ω a priori, or from the posterior's normal approximation
# at the MAP estimate; NULL without uncertainty.
uncertainty_samples <- function(uncertainty, seed, model, estimate, individual) {
  if (is.null(uncertainty)) return(NULL)
  omega <- model$ui$omega
  if (is.null(omega)) return(NULL)
  etas <- rownames(omega)
  centre <- if (is.null(estimate$eta)) rep(0, length(etas)) else estimate$eta[etas]
  sigma <- if (is.null(estimate$covariance)) omega else estimate$covariance[etas, etas, drop = FALSE]
  root <- tryCatch(chol(sigma), error = function(e) NULL)
  if (is.null(root)) {
    stop("The patient's parameter uncertainty is not positive definite, so it cannot be sampled.", call. = FALSE)
  }
  set.seed(seed)
  n <- uncertainty$samples
  draws <- matrix(stats::rnorm(n * length(etas)), nrow = n) %*% root
  frame <- as.data.frame(matrix(rep(individual, each = n), nrow = n, dimnames = list(NULL, names(individual))))
  for (k in seq_along(etas)) frame[[etas[[k]]]] <- centre[[k]] + draws[, k]
  frame
}

# The Model solved for one or more sets of parameters (rows), with the
# patient's covariates, on one thread.
solve_patient <- function(model, events, values, covariates) {
  frame <- if (is.data.frame(values)) values else as.data.frame(as.list(values))
  for (name in names(covariates)) frame[[name]] <- covariates[[name]]
  tryCatch(
    suppressWarnings(suppressMessages(rxode2::rxSolve(
      model$solver, events, params = frame, cores = 1L, returnType = "data.frame", addDosing = FALSE
    ))),
    error = function(e) stop(sprintf("rxode2 could not solve the Published Model: %s", without_numbers(conditionMessage(e))), call. = FALSE)
  )
}

# Each level's observed value with the typical and the individual prediction,
# in the level's own unit.
level_predictions <- function(model, history, typical, individual, covariates, units) {
  if (length(history$levels) == 0L) return(list())
  times <- vapply(history$levels, `[[`, 0, "time")
  events <- rxode2::et()
  for (d in history$doses) {
    events <- if (is.null(d$duration)) rxode2::et(events, time = d$time, amt = d$amount) else rxode2::et(events, time = d$time, amt = d$amount, dur = d$duration)
  }
  events <- rxode2::et(events, times)
  predicted <- function(values) {
    solved <- solve_patient(model, events, values, covariates)
    solved[[model$prediction]][match(times, solved$time)]
  }
  typical_values <- predicted(typical)
  individual_values <- predicted(individual)
  lapply(seq_along(history$levels), function(k) {
    level <- history$levels[[k]]
    to <- function(x) convert_unit(x, units$concentration, level$unit)
    list(
      observed = if (level$censored) NULL else to(level$value),
      belowLimit = if (level$censored) to(level$value) else NULL,
      typical = to(typical_values[[k]]),
      individual = to(individual_values[[k]])
    )
  })
}

# Each value of the patient's outside the source population's range, in words.
extrapolation_warnings <- function(ranges, inputs, covariates, definitions) {
  warnings <- character(0)
  for (range in ranges) {
    value <- if (identical(range$kind, "covariate")) {
      v <- covariates[[range$of]]
      unit <- definitions[[range$of]]$unit
      if (!is.null(range$unit) && !is.null(unit)) convert_unit(v, unit, range$unit) else v
    } else {
      input <- inputs[[range$of]]
      if (is.null(input)) next
      if (is.list(input)) input_in(input, range$of, range$unit %||% input$unit) else next
    }
    unit <- if (is.null(range$unit)) "" else paste0(" ", range$unit)
    show <- function(x) format(signif(x, 4), trim = TRUE)
    side <- if (!is.null(range$minimum) && value < range$minimum) {
      sprintf("below the source population's %s%s", show(range$minimum), unit)
    } else if (!is.null(range$maximum) && value > range$maximum) {
      sprintf("above the source population's %s%s", show(range$maximum), unit)
    } else NULL
    if (!is.null(side)) {
      warnings <- c(warnings, sprintf(
        "%s %s%s is %s (%s; reported %s): the Dosing Range is extrapolated.",
        range$of, show(value), unit, side, range$basis, range$reported
      ))
    }
  }
  warnings
}

# Every dose on the grid for one interval at steady state: whether it meets
# each target, its exposure, and with samples the probability of meeting every
# target for each dose from the lowest to the highest that meets them.
dosing_range <- function(model, interval, params, targets, individual, samples, covariates) {
  units <- params$units
  tau <- convert_unit(interval$value, interval$unit, units$time)
  grid <- params$grid
  step <- convert_quantity(grid$step$value, grid$step$unit, units$amount)
  smallest <- convert_quantity(grid$minimum$value, grid$minimum$unit, units$amount)
  largest <- convert_quantity(grid$maximum$value, grid$maximum$unit, units$amount)
  amounts <- seq(smallest, largest + step * 1e-9, by = step)
  infusion <- params$infusion
  shortest <- convert_unit(infusion$minimumDuration$value, infusion$minimumDuration$unit, units$time)
  rate <- if (is.null(infusion$maximumRate)) NULL else convert_unit(infusion$maximumRate$value, infusion$maximumRate$unit, paste0(units$amount, "/", units$time))
  day <- convert_unit(24, "h", units$time)
  # A target over the last 24 hours needs that many hours of doses before its end.
  least <- if (any(vapply(params$targets, function(t) identical(t$window$kind, "last-24h"), TRUE))) ceiling(day / tau - 1e-9) else 1L

  warnings <- character(0)
  doses <- lapply(amounts, function(amount) {
    duration <- max(shortest, if (is.null(rate)) 0 else amount / rate)
    if (duration > tau * (1 + 1e-9)) {
      warnings <<- c(warnings, sprintf("A dose of %s %s every %s %s would infuse for longer than its interval, so it is left out.", format(signif(amount, 6)), units$amount, format(signif(tau, 6)), units$time))
      return(NULL)
    }
    count <- steady_state_doses(model, tau, amount, duration, individual, covariates, least)
    if (!count$reached) warnings <<- c(warnings, sprintf("Steady state was not reached within %d doses every %s %s; the Dosing Range is judged at the %dth.", steady_maximum_doses, format(signif(tau, 6)), units$time, steady_maximum_doses))
    regimen <- list(name = "dose", dose = list(value = amount, unit = units$amount), interval = list(value = tau, unit = units$time), infusionDuration = list(value = duration, unit = units$time), doses = count$doses)
    judged <- judge_regimen(model, regimen, params$targets, targets, units, individual, covariates)
    list(amount = amount, duration = duration, count = count$doses, regimen = regimen, judged = judged)
  })
  doses <- Filter(Negate(is.null), doses)
  meets <- vapply(doses, function(d) all(vapply(d$judged, function(t) identical(t$status, "met"), TRUE)), TRUE)
  probabilities <- rep(list(NULL), length(doses))
  if (!is.null(samples) && any(meets)) {
    span <- seq(min(which(meets)), max(which(meets)))
    for (k in span) probabilities[[k]] <- attainment_probability(model, doses[[k]]$regimen, params$targets, targets, units, samples, covariates)
  }
  list(
    steadyStateDoses = if (length(doses) > 0L) max(vapply(doses, `[[`, 0L, "count")) else NULL,
    doses = lapply(seq_along(doses), function(k) {
      d <- doses[[k]]
      list(
        dose = list(value = convert_quantity(d$amount, units$amount, grid$step$unit), unit = grid$step$unit),
        infusionDuration = list(value = d$duration, unit = units$time),
        steadyStateDoses = d$count,
        targets = lapply(d$judged, function(t) t[c("name", "status", "exposure")]),
        probability = probabilities[[k]]
      )
    }),
    warnings = unique(warnings)
  )
}

# How many doses this patient needs for the trough after a dose to change by
# less than steady_trough_change from the one before, at least `least`.
steady_state_doses <- function(model, tau, amount, duration, individual, covariates, least) {
  n <- steady_maximum_doses
  epsilon <- 1e-7 * tau
  events <- rxode2::et(amt = amount, ii = tau, addl = n - 1L, dur = duration)
  events <- rxode2::et(events, seq_len(n) * tau - epsilon)
  solved <- solve_patient(model, events, individual, covariates)
  troughs <- solved[[model$prediction]]
  change <- abs(diff(troughs)) / pmax(abs(troughs[-n]), .Machine$double.eps)
  settled <- which(change < steady_trough_change) + 1L
  settled <- settled[settled >= least]
  if (length(settled) == 0L) list(doses = n, reached = FALSE) else list(doses = settled[[1L]], reached = TRUE)
}

# One Regimen's exposure for each target at its last interval, for this
# patient: met, or below or above the target, with the exposure in the
# target's unit.
judge_regimen <- function(model, regimen, written, targets, units, individual, covariates) {
  schedule <- regimen_schedule(regimen, units, regimen$doses * regimen$interval$value, model)
  duration <- regimen$doses * regimen$interval$value
  windows <- lapply(written, target_window, schedule = schedule, units = units, duration = duration)
  grid <- simulation_grid(schedule, windows, duration)
  events <- simulation_events(schedule, grid, model$dosing, model$prediction, 1L)
  solved <- solve_patient(model, events, individual, covariates)
  conc <- matrix(solved[[model$prediction]], nrow = 1L)
  lapply(seq_along(targets), function(k) {
    target <- targets[[k]]
    window <- grid$columns[[k]]
    evaluated <- evaluate_target(target, conc[, window, drop = FALSE], grid$times[window])
    met <- all(evaluated$attained[1L, ])
    exposure <- evaluated$exposure
    above <- !met && !is.null(exposure) && !is.null(target[["maximum"]]) && exposure[[1L]] > target[["maximum"]]
    list(
      name = target$name,
      status = if (isTRUE(met)) "met" else if (isTRUE(above)) "above" else "below",
      exposure = if (is.null(exposure)) NULL else if (is.null(target$exposureScale)) exposure[[1L]] else exposure[[1L]] * target$exposureScale
    )
  })
}

# The share of the samples whose exposure meets every target on a Regimen.
attainment_probability <- function(model, regimen, written, targets, units, samples, covariates) {
  duration <- regimen$doses * regimen$interval$value
  schedule <- regimen_schedule(regimen, units, duration, model)
  windows <- lapply(written, target_window, schedule = schedule, units = units, duration = duration)
  grid <- simulation_grid(schedule, windows, duration)
  n <- nrow(samples)
  events <- simulation_events(schedule, grid, model$dosing, model$prediction, n)
  solved <- solve_patient(model, events, samples, covariates)
  values <- solved[[model$prediction]]
  values[!is.finite(values)] <- NA_real_
  conc <- matrix(values, nrow = n, byrow = TRUE)
  met <- rep(TRUE, n)
  for (k in seq_along(targets)) {
    window <- grid$columns[[k]]
    attained <- evaluate_target(targets[[k]], conc[, window, drop = FALSE], grid$times[window])$attained
    met <- met & apply(attained, 1L, all)
  }
  mean(met, na.rm = TRUE)
}
