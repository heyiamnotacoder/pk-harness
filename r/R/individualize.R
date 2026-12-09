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
# For each interval, every dose on the grid is simulated for this patient
# without residual error, starting at steady state (rxode2's ss = 1 on the
# first dose), and its exposure judged against every target as Regimen
# Simulation judges it (simulate.R).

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
  population <- patient_in_population(definitions, params$ranges, patient$inputs)
  covariates <- population$covariates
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
    dosing_range(model, interval, params, targets, individual, samples$values, covariates)
  })
  warnings <- unique(unlist(lapply(intervals, `[[`, "warnings")))

  list(
    approach = estimate$approach,
    covariates = covariates,
    extrapolation = I(population$warnings),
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
    intervals = lapply(intervals, function(i) i["doses"]),
    warnings = I(c(estimate$warnings, samples$warnings, warnings) %||% character(0))
  )
}

#' Each Published Model's extrapolation warnings for one patient, so that Node
#' can choose the Models whose population takes the patient (M5-4).
#'
#' @param params list(models = list(list(covariates (definitions by name),
#'   ranges (as individualize_dose takes them), inputs (with the Model's
#'   defaults)))).
#' @noRd
patient_extrapolation <- function(params) {
  lapply(params$models, function(model) {
    I(patient_in_population(model$covariates, model$ranges, model$inputs)$warnings)
  })
}

# The patient's covariates for a Published Model, and each value of theirs
# outside its source population's ranges, in words.
patient_in_population <- function(definitions, ranges, inputs) {
  covariates <- covariate_values(definitions, inputs)
  list(covariates = covariates, warnings = extrapolation_warnings(ranges, inputs, covariates, definitions))
}

# Hours since the first dose given, from a day of treatment and a clock time.
treatment_hours <- function(time) {
  parts <- as.integer(strsplit(time$clock, ":", fixed = TRUE)[[1]])
  (time$day - 1) * 24 + parts[[1]] + parts[[2]] / 60
}

# The patient's doses and levels in the Model's units, timed from the first
# dose. Node refuses levels without doses.
patient_history <- function(patient, units) {
  starts <- vapply(patient$doses, function(d) treatment_hours(d$start), 0)
  first <- if (length(starts) > 0L) min(starts) else 0
  since_first <- function(time) convert_unit(treatment_hours(time) - first, "h", units$time)
  doses <- lapply(patient$doses, function(d) list(
    time = since_first(d$start),
    amount = convert_quantity(d$amount$value, d$amount$unit, units$amount),
    duration = if (is.null(d$infusionDuration)) NULL else convert_unit(d$infusionDuration$value, d$infusionDuration$unit, units$time)
  ))
  levels <- lapply(patient$levels, function(l) {
    time <- since_first(l$time)
    if (time <= 0) stop(sprintf("The level at day %d, %s is not after the first dose, so it says nothing of the patient's parameters.", l$time$day, l$time$clock), call. = FALSE)
    observed <- l$concentration %||% l$belowLimit
    list(
      time = time,
      value = convert_unit(observed$value, observed$unit, units$concentration),
      unit = observed$unit,
      censored = is.null(l$concentration)
    )
  })
  # rxode2 gives a dose before an observation at the same time, so a level
  # drawn at a dose's time (a trough drawn as it is given) is taken just before.
  dose_times <- vapply(doses, `[[`, 0, "time")
  levels <- lapply(levels, function(l) {
    if (any(abs(dose_times - l$time) < 1e-9)) l$time <- l$time - 1e-6
    l
  })
  list(doses = doses, levels = levels)
}

# The patient's doses as events for rxode2 or nlmixr2: into the Model's dose
# compartment, with their infusion length, or the rate or length the Model
# sets itself.
dose_events <- function(model, doses) {
  events <- do.call(rbind, lapply(doses, function(d) data.frame(
    time = d$time, amt = d$amount, evid = 1L, dur = if (is.null(d$duration)) 0 else d$duration
  )))
  if (!any(events$dur > 0)) events$dur <- NULL
  if (identical(model$dosing$modelled, "duration")) events$rate <- -2
  if (identical(model$dosing$modelled, "rate")) events$rate <- -1
  if (!is.null(model$dosing$compartment)) events$cmt <- model$dosing$compartment
  events
}

# The patient's doses with observations at `times`.
patient_events <- function(model, doses, times, values = NULL) {
  events <- dose_events(model, doses)
  observations <- data.frame(time = times, amt = 0, evid = 0L)
  if (!is.null(values)) observations <- cbind(observations, values)
  for (column in setdiff(names(events), names(observations))) observations[[column]] <- 0
  if (!is.null(model$dosing$compartment)) observations$cmt <- model$prediction
  for (column in setdiff(names(observations), names(events))) events[[column]] <- 0
  all <- rbind(events, observations[names(events)])
  all <- all[order(all$time), , drop = FALSE]
  rownames(all) <- NULL
  all
}

# The patient's η by maximum a posteriori with θ, Ω and σ fixed: nlmixr2est's
# posthoc estimation on the patient's doses and levels, a level below the
# limit of quantification censored at its limit (M3), on one thread.
map_estimate <- function(model, history, covariates) {
  levels <- data.frame(
    dv = vapply(history$levels, `[[`, 0, "value"),
    cens = vapply(history$levels, function(l) if (l$censored) 1L else 0L, 0L)
  )
  data <- patient_events(model, history$doses, vapply(history$levels, `[[`, 0, "time"), levels)
  if (!any(data$cens == 1L)) data$cens <- NULL
  names(data) <- toupper(names(data))
  data <- cbind(data.frame(ID = 1L), data, as.data.frame(covariates))
  threads <- rxode2::getRxThreads()
  rxode2::setRxThreads(1L)
  on.exit(rxode2::setRxThreads(threads), add = TRUE)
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
# at the MAP estimate. Values are NULL without uncertainty, or when the Model
# has no Ω to sample, which a warning says.
uncertainty_samples <- function(uncertainty, seed, model, estimate, individual) {
  if (is.null(uncertainty)) return(list(values = NULL))
  omega <- model$ui$omega
  if (is.null(omega)) {
    return(list(values = NULL, warnings = "The Published Model has no between-subject variability (Ω) to sample, so no dose has a probability of meeting the targets."))
  }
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
  list(values = frame)
}

# Each level's observed value with the typical and the individual prediction,
# in the level's own unit.
level_predictions <- function(model, history, typical, individual, covariates, units) {
  if (length(history$levels) == 0L) return(list())
  times <- vapply(history$levels, `[[`, 0, "time")
  events <- patient_events(model, history$doses, times)
  predicted <- function(values) {
    # Observations come out in time order, as the levels are once sorted.
    solved <- solve_patient(model, events, values, covariates)
    finite_concentrations(solved[[model$prediction]])[rank(times, ties.method = "first")]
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
# target for each dose that meets them.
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
  # The first dose starts at steady state; the targets are judged after the
  # doses that follow it, as many as a target over the last 24 hours needs.
  day <- convert_unit(24, "h", units$time)
  last_day <- any(vapply(params$targets, function(t) identical(t$window$kind, "last-24h"), TRUE))
  count <- 1L + if (last_day) as.integer(ceiling(day / tau - 1e-9)) else 1L

  warnings <- character(0)
  doses <- lapply(amounts, function(amount) {
    duration <- max(shortest, if (is.null(rate)) 0 else amount / rate)
    if (duration > tau * (1 + 1e-9)) {
      warnings <<- c(warnings, sprintf("A dose of %s %s every %s %s would infuse for longer than its interval, so it is left out.", format(signif(amount, 6)), units$amount, format(signif(tau, 6)), units$time))
      return(NULL)
    }
    regimen <- list(name = "dose", dose = list(value = amount, unit = units$amount), interval = list(value = tau, unit = units$time), infusionDuration = list(value = duration, unit = units$time), doses = count)
    judged <- judge_regimen(model, regimen, params$targets, targets, units, individual, covariates)
    list(amount = amount, duration = duration, regimen = regimen, judged = judged)
  })
  doses <- Filter(Negate(is.null), doses)
  list(
    doses = lapply(doses, function(d) {
      meets <- all(vapply(d$judged, function(t) identical(t$status, "met"), TRUE))
      list(
        dose = list(value = convert_quantity(d$amount, units$amount, grid$step$unit), unit = grid$step$unit),
        infusionDuration = list(value = d$duration, unit = units$time),
        targets = lapply(d$judged, function(t) t[c("name", "status", "exposure")]),
        probability = if (meets && !is.null(samples)) attainment_probability(model, d$regimen, params$targets, targets, units, samples, covariates) else NULL
      )
    }),
    warnings = unique(warnings)
  )
}

# A Regimen that starts at steady state, solved for one or more sets of the
# patient's parameters: its grid, and one row of concentrations per set.
steady_state_concentrations <- function(model, regimen, written, units, values, covariates) {
  duration <- regimen$doses * regimen$interval$value
  schedule <- regimen_schedule(regimen, units, duration, model)
  windows <- lapply(written, target_window, schedule = schedule, units = units, duration = duration)
  problems <- c(schedule$problems, unlist(lapply(windows, `[[`, "problem")))
  if (length(problems) > 0L) stop(problems[[1L]], call. = FALSE)
  grid <- simulation_grid(schedule, windows, duration)
  n <- if (is.data.frame(values)) nrow(values) else 1L
  events <- simulation_events(schedule, grid, model$dosing, model$prediction, n, steady = TRUE)
  solved <- solve_patient(model, events, values, covariates)
  list(grid = grid, concentrations = matrix(finite_concentrations(solved[[model$prediction]]), nrow = n, byrow = TRUE))
}

# Concentrations rxode2 computed, every one a number.
finite_concentrations <- function(values) {
  if (!all(is.finite(values))) {
    stop("rxode2 computed a concentration that is not a number for this patient, so no dose can be judged.", call. = FALSE)
  }
  values
}

# One Regimen's exposure for each target at steady state, for this patient:
# met, or below or above the target, with the exposure in the target's unit.
judge_regimen <- function(model, regimen, written, targets, units, individual, covariates) {
  solved <- steady_state_concentrations(model, regimen, written, units, individual, covariates)
  grid <- solved$grid
  lapply(seq_along(targets), function(k) {
    target <- targets[[k]]
    window <- grid$columns[[k]]
    evaluated <- evaluate_target(target, solved$concentrations[, window, drop = FALSE], grid$times[window])
    met <- all(evaluated$attained[1L, ])
    exposure <- evaluated$exposure
    above <- !met && !is.null(exposure) && !is.null(target[["maximum"]]) && exposure[[1L]] > target[["maximum"]]
    list(
      name = target$name,
      status = if (met) "met" else if (above) "above" else "below",
      exposure = if (is.null(exposure)) NULL else if (is.null(target$exposureScale)) exposure[[1L]] else exposure[[1L]] * target$exposureScale
    )
  })
}

# The share of the samples whose exposure at steady state meets every target
# on a Regimen.
attainment_probability <- function(model, regimen, written, targets, units, samples, covariates) {
  solved <- steady_state_concentrations(model, regimen, written, units, samples, covariates)
  grid <- solved$grid
  met <- rep(TRUE, nrow(samples))
  for (k in seq_along(targets)) {
    window <- grid$columns[[k]]
    attained <- evaluate_target(targets[[k]], solved$concentrations[, window, drop = FALSE], grid$times[window])$attained
    met <- met & apply(attained, 1L, all)
  }
  mean(met)
}
