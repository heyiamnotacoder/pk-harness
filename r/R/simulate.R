# Regimen Simulation (M4-1, D42) with rxode2.
#
# Node sends the fitted Model's code (its Run's model.R, with the final
# estimates), the units it was fitted in, the Regimens, the simulated
# duration, the Exposure Targets, the population and, for parameter
# uncertainty, the fit's covariance matrix. The code is checked like a Custom
# Model and the model made from the checked tree, never by evaluating the text
# (ADR-0007). Each replicate trial (one without uncertainty) draws θ from a
# multivariate normal around the estimates with the covariance matrix (on the
# estimation scale; Ω stays at its estimate), and rxode2 draws each subject's
# random effects. Residual error is not simulated: the concentration is the
# Model's prediction. One seed drives every draw, and every Regimen is
# simulated with the same subjects and θ, so differences between Regimens are
# not sampling noise; rxode2 solves on one thread, so a simulation repeats
# exactly.
#
# Exposure is computed on a grid of times: across the duration for the
# concentration bands, and densely within each target window, plus every
# dose time, the moment before it and every infusion end, so that the jumps
# of IV boluses and the peaks of infusions fall on the grid. Returned are
# aggregates only: the probability of target attainment per Regimen and target
# (and MIC), the exposure metric's percentiles, the concentration's
# percentiles over time, and warnings in words.

band_points <- 100L
window_points <- 240L
exposure_percentiles <- c(5, 25, 50, 75, 95)
attainment_interval <- c(0.05, 0.95)
# The concentration bands pool the replicate trials: every subject of a single
# trial, and an equal share of each trial's subjects up to this many in all.
pooled_band_subjects <- 100000L
# Troughs that still change by more than this share per dose at the last
# dose mean the Regimen may not have reached steady state.
steady_state_change <- 0.1

#' Simulate Regimens from a fitted Model.
#'
#' @param params list(modelCode, covariates = list(list(model, column)),
#'   structure (a Specification's, or NULL for a Custom Model), units =
#'   list(time, concentration, amount), regimens, duration, targets,
#'   population = list(subjects, covariates = list(kind, ...)), uncertainty
#'   (NULL or list(replicates)), covariance (CSV text or NULL), seed).
#' @noRd
simulate_regimen <- function(params) {
  require_fitting()
  model <- simulation_model(params)
  units <- params$units
  duration <- convert_unit(params$duration$value, params$duration$unit, units$time)
  schedules <- lapply(params$regimens, regimen_schedule, units = units, duration = duration, model = model)
  windows <- lapply(schedules, function(s) lapply(params$targets, target_window, schedule = s, units = units, duration = duration))
  problems <- c(
    unlist(lapply(schedules, `[[`, "problems")),
    unique(unlist(lapply(windows, function(w) lapply(w, `[[`, "problem"))))
  )
  if (length(problems) > 0L) {
    stop(paste(c("These Regimens cannot be simulated as asked:", paste("-", problems)), collapse = "\n"), call. = FALSE)
  }

  set.seed(params$seed)
  subjects <- params$population$subjects
  covariates <- simulated_covariates(params$population$covariates, params$covariates, subjects)
  thetas <- replicate_thetas(model$ui, params$uncertainty, params$covariance)
  # Every Regimen starts from this state, so that each simulates the same subjects.
  state <- get(".Random.seed", envir = globalenv())
  targets <- lapply(params$targets, target_in_model_units, units = units)

  results <- lapply(seq_along(schedules), function(k) {
    assign(".Random.seed", state, envir = globalenv())
    simulate_schedule(model, schedules[[k]], windows[[k]], targets, subjects, covariates$frame, thetas, duration)
  })
  list(
    regimens = lapply(seq_along(results), function(k) {
      list(name = schedules[[k]]$name, doses = schedules[[k]]$doses, targets = results[[k]]$targets)
    }),
    bands = bands_csv(results, schedules),
    excludedSubjects = covariates$excluded,
    warnings = I(unique(unlist(lapply(results, `[[`, "warnings"))) %||% character(0))
  )
}

# The Model rebuilt from its checked code, its prediction and how doses enter it.
simulation_model <- function(params) {
  columns <- vapply(params$covariates, function(c) c$model, "")
  checked_model(params$modelCode, columns, params$structure, "The fitted Model's code (model.R)", "the fitted Model")
}

# A Model built from code checked like a Custom Model (ADR-0007), never by
# evaluating the text: its UI, compiled solver, prediction and how doses
# enter it (from the Specification's structure, or the code). `what` and
# `model` name it in errors.
checked_model <- function(code, columns, structure, what, model) {
  inspected <- inspect_custom_model(code, columns)
  if (length(inspected$refusals) > 0L) {
    stop(paste(
      sprintf("%s did not pass the Custom Model check, so it is not used:", what),
      custom_refusal_message(inspected$refusals)
    ), call. = FALSE)
  }
  ui <- tryCatch(
    suppressMessages(rxode2::rxode2(custom_model_function(inspected$body))),
    error = function(e) stop(sprintf("rxode2 could not build %s: %s", model, without_numbers(conditionMessage(e))), call. = FALSE)
  )
  prediction <- unique(ui$predDf$var)
  if (length(prediction) != 1L) {
    stop(sprintf("%s predicts more than one quantity; only Models with one prediction can be simulated.", what), call. = FALSE)
  }
  dosing <- if (!is.null(structure)) {
    list(
      compartment = dose_compartment(structure),
      modelled = if (identical(structure$absorption, "zero-order")) "duration" else NULL
    )
  } else {
    list(
      compartment = inspected$doseCompartment,
      modelled = if ("dur" %in% inspected$properties) "duration" else if ("rate" %in% inspected$properties) "rate" else NULL,
      absorbing = !is.null(inspected$doseCompartment) && !inspected$doseCompartment %in% predicted_from(ui, prediction)
    )
  }
  solver <- suppressMessages(ui$simulationModel)
  list(ui = ui, solver = solver, prediction = prediction, dosing = dosing, columns = inspected$columns)
}

# The names the Model's prediction is computed from, following the
# assignments it goes through: a dose compartment among them is observed
# directly; one outside them (a depot) absorbs its doses.
predicted_from <- function(ui, prediction) {
  assignments <- Filter(function(e) is.call(e) && as.character(e[[1L]]) %in% c("<-", "=") && is.name(e[[2L]]), ui$lstExpr)
  definitions <- stats::setNames(lapply(assignments, function(e) all.vars(e[[3L]])), vapply(assignments, function(e) as.character(e[[2L]]), ""))
  seen <- character(0)
  pending <- prediction
  while (length(pending) > 0L) {
    name <- pending[[1L]]
    pending <- pending[-1L]
    if (name %in% seen) next
    seen <- c(seen, name)
    pending <- c(pending, unlist(definitions[names(definitions) == name]))
  }
  seen
}

# A Regimen's doses in the Model's units: times, amounts and infusion lengths.
regimen_schedule <- function(regimen, units, duration, model) {
  name <- regimen$name
  interval <- convert_unit(regimen$interval$value, regimen$interval$unit, units$time)
  dose <- convert_quantity(regimen$dose$value, regimen$dose$unit, units$amount)
  loading <- if (is.null(regimen[["loadingDose"]])) dose else convert_quantity(regimen[["loadingDose"]]$value, regimen[["loadingDose"]]$unit, units$amount)
  infusion <- if (is.null(regimen[["infusionDuration"]])) NULL else convert_unit(regimen[["infusionDuration"]]$value, regimen[["infusionDuration"]]$unit, units$time)
  # By default, a dose every interval for as many full intervals as fit.
  count <- regimen[["doses"]] %||% floor(duration / interval + 1e-9)
  problems <- character(0)
  if (count < 1) {
    problems <- c(problems, sprintf("Regimen %s: its interval is longer than the simulated duration.", name))
  } else if ((count - 1) * interval > duration * (1 + 1e-9)) {
    problems <- c(problems, sprintf("Regimen %s: its last dose comes after the simulated duration; simulate longer or give fewer doses.", name))
  }
  if (!is.null(infusion) && infusion > interval * (1 + 1e-9)) {
    problems <- c(problems, sprintf("Regimen %s: its infusions last longer than its dosing interval.", name))
  }
  if (!is.null(infusion) && isTRUE(model$dosing$absorbing)) {
    problems <- c(problems, sprintf("Regimen %s gives infusions, but the Model doses into a compartment that absorbs them (%s): infusions are for IV Models.", name, model$dosing$compartment))
  }
  if (!is.null(infusion) && !is.null(model$dosing$modelled)) {
    problems <- c(problems, sprintf("Regimen %s gives infusions, but the Model sets each dose's %s itself: leave infusionDuration out.", name, model$dosing$modelled))
  }
  times <- if (count >= 1) interval * seq(0, count - 1) else numeric(0)
  list(
    name = name, interval = interval, times = times,
    amounts = if (length(times) > 0L) c(loading, rep(dose, length(times) - 1L)) else numeric(0),
    infusion = infusion, doses = as.integer(max(count, 0)), problems = problems
  )
}

# A target's window for one Regimen, in the Model's time: list(from, to, problem).
target_window <- function(target, schedule, units, duration) {
  window <- target$window
  end <- if (length(schedule$times) > 0L) max(schedule$times) + schedule$interval else schedule$interval
  if (identical(window$kind, "last-interval")) {
    from <- end - schedule$interval
    to <- end
  } else if (identical(window$kind, "last-24h")) {
    from <- end - convert_unit(24, "h", units$time)
    to <- end
  } else {
    from <- convert_unit(window$from$value, window$from$unit, units$time)
    to <- convert_unit(window$to$value, window$to$unit, units$time)
  }
  problem <- if (from < -1e-9 * duration) {
    sprintf("Regimen %s: the window of target %s starts before the first dose; give more doses or another window.", schedule$name, target$name)
  } else if (to <= from) {
    sprintf("Target %s: its window ends before it starts.", target$name)
  } else if (to > duration * (1 + 1e-9)) {
    sprintf("Regimen %s: the window of target %s ends after the simulated duration; simulate longer.", schedule$name, target$name)
  } else NULL
  list(from = max(from, 0), to = to, problem = problem)
}

# A target's thresholds in the Model's units, and the factors that turn the
# Model's exposure into the units the target reports it in.
target_in_model_units <- function(target, units) {
  concentration <- function(q) convert_unit(q$value, q$unit, units$concentration)
  # An AUC in the target's units: its value per unit of the Model's AUC.
  auc_size <- function(conc, time) convert_unit(1, units$concentration, conc) * convert_unit(1, units$time, time)
  bound <- function(q) {
    if (is.null(q)) return(NULL)
    if (is.null(q$time)) concentration(q) else q$value / auc_size(q$concentration, q$time)
  }
  exposure <- target[["exposureUnit"]]
  scale <- if (is.null(exposure)) NULL else if (is.null(exposure$time)) {
    convert_unit(1, units$concentration, exposure$concentration)
  } else auc_size(exposure$concentration, exposure$time)
  list(
    name = target$name,
    metric = target$metric,
    unbound = target[["unboundFraction"]] %||% 1,
    minimum = bound(target[["minimum"]]),
    maximum = bound(target[["maximum"]]),
    threshold = if (is.null(target[["concentration"]])) NULL else concentration(target[["concentration"]]),
    mics = if (is.null(target[["mics"]])) NULL else vapply(target[["mics"]], concentration, 0),
    micValues = if (is.null(target[["mics"]])) NULL else vapply(target[["mics"]], function(m) m$value, 0),
    minimumRatio = target[["minimumRatio"]],
    minimumPercent = target[["minimumPercent"]],
    # AUC/MIC is in hours: the Model's AUC per MIC, its time in hours.
    hours = convert_unit(1, units$time, "h"),
    exposureScale = scale
  )
}

# Each simulated subject's covariates, named as in the Model: drawn from the
# Dataset's subjects (each subject's first values, kept together) or stated.
simulated_covariates <- function(population, names, subjects) {
  if (is.null(population) || identical(population$kind, "none")) return(list(frame = NULL, excluded = 0L))
  model_names <- vapply(names, function(c) c$model, "")
  if (identical(population$kind, "stated")) {
    frame <- data.frame(id = seq_len(subjects))
    for (stated in population$values) {
      value <- if (is.null(stated$unit)) stated$value else convert_unit(stated$value, stated$unit, stated$columnUnit)
      frame[[stated$model]] <- rep(value, subjects)
    }
    return(list(frame = frame, excluded = 0L))
  }
  data <- population$data
  ids <- data$ID
  first <- !duplicated(ids)
  values <- lapply(names, function(c) fill_within_subject(data[[c$column]], ids)[first])
  complete <- Reduce(`&`, lapply(values, function(v) !is.na(v)))
  if (!any(complete)) stop("No subject of the Dataset has every covariate the Model uses.", call. = FALSE)
  drawn <- sample(which(complete), subjects, replace = TRUE)
  frame <- data.frame(id = seq_len(subjects))
  for (k in seq_along(names)) frame[[model_names[[k]]]] <- values[[k]][drawn]
  list(frame = frame, excluded = sum(!complete))
}

# θ for each replicate trial: the estimates, or draws around them from the
# covariance matrix of the estimated θ (on their estimation scale).
replicate_thetas <- function(ui, uncertainty, covariance) {
  estimates <- ui$theta
  if (is.null(uncertainty)) return(list(estimates))
  matrix <- as.matrix(utils::read.csv(text = covariance, row.names = 1, check.names = FALSE))
  residual <- ui$iniDf$name[!is.na(ui$iniDf$err)]
  # Every estimated θ but the residual error's is drawn; fixed ones stay.
  theta_rows <- ui$iniDf[!is.na(ui$iniDf$ntheta), , drop = FALSE]
  drawn <- setdiff(theta_rows$name[!theta_rows$fix], residual)
  unknown <- setdiff(drawn, rownames(matrix))
  if (length(drawn) == 0L || length(unknown) > 0L) {
    stop(sprintf("The fit's covariance matrix has no row for %s, so parameter uncertainty cannot be drawn from it.", paste(unknown, collapse = ", ")), call. = FALSE)
  }
  sigma <- matrix[drawn, drawn, drop = FALSE]
  root <- tryCatch(chol(sigma), error = function(e) NULL)
  if (is.null(root)) {
    stop("The fit's covariance matrix is not positive definite, so parameter uncertainty cannot be drawn from it.", call. = FALSE)
  }
  replicates <- uncertainty$replicates
  noise <- matrix(stats::rnorm(replicates * length(drawn)), nrow = replicates) %*% root
  lapply(seq_len(replicates), function(r) {
    theta <- estimates
    theta[drawn] <- estimates[drawn] + noise[r, ]
    theta
  })
}

# The times concentrations are solved at for a Regimen, and each window's
# columns among them. At a dose time rxode2 gives the concentration after the
# dose, so the moment before each dose is added too, and a window that ends
# at a dose ends just before it.
simulation_grid <- function(schedule, windows, duration) {
  epsilon <- 1e-7 * duration
  doses <- schedule$times
  ends <- if (is.null(schedule$infusion)) numeric(0) else doses + schedule$infusion
  bands <- seq(0, duration, length.out = band_points)
  dense <- unlist(lapply(windows, function(w) seq(w$from, w$to, length.out = window_points)))
  before <- doses[doses > 0] - epsilon
  times <- sort(unique(c(bands, dense, doses, before, ends[ends <= duration])))
  # Merge times closer than epsilon / 10, which floating point makes of one.
  times <- times[c(TRUE, diff(times) > epsilon / 10)]
  near <- function(t) which.min(abs(times - t))
  columns <- lapply(windows, function(w) {
    inside <- which(times >= w$from - epsilon / 10 & times <= w$to + epsilon / 10)
    ends_at_dose <- any(abs(doses - w$to) < epsilon / 10) && w$to > 0
    if (ends_at_dose) inside <- setdiff(inside, near(w$to))
    inside
  })
  list(times = times, columns = columns, bands = vapply(bands, near, 0L))
}

# rxode2's event table for every subject: the doses, then the times to solve at.
simulation_events <- function(schedule, grid, dosing, prediction, subjects, steady = FALSE) {
  doses <- data.frame(time = schedule$times, amt = schedule$amounts, evid = 1L)
  # With `steady`, the first dose starts at steady state (rxode2's ss = 1).
  if (steady) {
    doses$ss <- c(1L, rep(0L, nrow(doses) - 1L))
    doses$ii <- c(schedule$interval, rep(0, nrow(doses) - 1L))
  }
  if (!is.null(schedule$infusion)) doses$dur <- schedule$infusion
  if (identical(dosing$modelled, "duration")) doses$rate <- -2
  if (identical(dosing$modelled, "rate")) doses$rate <- -1
  observations <- data.frame(time = grid$times, amt = NA_real_, evid = 0L)
  for (column in setdiff(names(doses), names(observations))) observations[[column]] <- NA_real_
  if (!is.null(dosing$compartment)) {
    doses$cmt <- dosing$compartment
    observations$cmt <- prediction
  }
  one <- rbind(doses, observations[names(doses)])
  events <- one[rep(seq_len(nrow(one)), subjects), , drop = FALSE]
  events$id <- rep(seq_len(subjects), each = nrow(one))
  rownames(events) <- NULL
  events
}

# Simulate one Regimen over every replicate trial: per target the subjects
# that met it per replicate, the pooled exposure values, and the bands.
simulate_schedule <- function(model, schedule, windows, targets, subjects, covariates, thetas, duration) {
  grid <- simulation_grid(schedule, windows, duration)
  events <- simulation_events(schedule, grid, model$dosing, model$prediction, subjects)
  attained <- lapply(targets, function(t) list())
  exposures <- lapply(targets, function(t) list())
  kept <- min(subjects, max(1L, pooled_band_subjects %/% length(thetas)))
  pooled <- list()
  warnings <- character(0)
  for (r in seq_along(thetas)) {
    solved <- solve_replicate(model, events, grid, subjects, covariates, thetas[[r]])
    warnings <- c(warnings, solved$warnings)
    concentrations <- solved$concentrations
    for (k in seq_along(targets)) {
      window <- grid$columns[[k]]
      evaluated <- evaluate_target(targets[[k]], concentrations[, window, drop = FALSE], grid$times[window])
      attained[[k]][[r]] <- evaluated$attained
      exposures[[k]][[r]] <- evaluated$exposure
    }
    pooled[[r]] <- concentrations[seq_len(kept), grid$bands, drop = FALSE]
    if (r == 1L) warnings <- c(warnings, steady_state_warning(schedule, grid, concentrations))
  }
  bands <- apply(do.call(rbind, pooled), 2L, stats::quantile, probs = exposure_percentiles / 100, names = FALSE, type = 7, na.rm = TRUE)
  list(
    targets = lapply(seq_along(targets), function(k) summarise_target(targets[[k]], attained[[k]], exposures[[k]])),
    bands = list(times = grid$times[grid$bands], values = bands),
    warnings = if (length(warnings) == 0L) character(0) else unique(sprintf("Regimen %s: %s", schedule$name, warnings))
  )
}

# Whether the median trough still changes by more than steady_state_change
# from the next-to-last dose to the last: then a window at the end may come
# before steady state. Needs three doses or more.
steady_state_warning <- function(schedule, grid, concentrations) {
  doses <- schedule$times
  if (length(doses) < 3L) return(character(0))
  # The grid time just before a dose is the trough before it.
  trough <- function(t) stats::median(concentrations[, which.min(abs(grid$times - t)) - 1L], na.rm = TRUE)
  last <- trough(doses[length(doses)])
  previous <- trough(doses[length(doses) - 1L])
  if (!is.finite(last) || !is.finite(previous) || previous <= 0) return(character(0))
  change <- (last - previous) / previous
  if (abs(change) <= steady_state_change) return(character(0))
  sprintf(
    "the median trough still %s by %d%% from one dose to the next at the last dose, so a window at the end may come before steady state; simulate more doses.",
    if (change > 0) "rises" else "falls", as.integer(round(100 * abs(change)))
  )
}

# One replicate trial: the concentration of each subject (rows) at each grid
# time (columns), and rxode2's warnings in words.
solve_replicate <- function(model, events, grid, subjects, covariates, theta) {
  # The compiled simulation model with Ω given solves as the UI would, faster.
  arguments <- list(object = model$solver, events = events, params = theta, cores = 1L, returnType = "data.frame", addDosing = FALSE)
  if (!is.null(model$ui$omega)) arguments$omega <- model$ui$omega
  if (!is.null(covariates)) arguments$iCov <- covariates
  warnings <- character(0)
  solved <- tryCatch(
    withCallingHandlers(
      suppressMessages(do.call(rxode2::rxSolve, arguments)),
      warning = function(w) {
        warnings <<- c(warnings, sprintf("rxode2 warned: %s", without_numbers(conditionMessage(w))))
        invokeRestart("muffleWarning")
      }
    ),
    error = function(e) stop(sprintf("rxode2 could not simulate the Model: %s", without_numbers(conditionMessage(e))), call. = FALSE)
  )
  values <- solved[[model$prediction]]
  if (length(values) != subjects * length(grid$times)) {
    stop("rxode2 did not give one concentration per subject and time.", call. = FALSE)
  }
  values[!is.finite(values)] <- NA_real_
  list(concentrations = matrix(values, nrow = subjects, byrow = TRUE), warnings = unique(warnings))
}

# The exposure metric of each subject over a window, and whether each met
# the target (one column per MIC for MIC targets). A subject whose
# concentrations rxode2 could not solve (not finite) is left out of both, for
# every kind of target alike.
evaluate_target <- function(target, concentrations, times) {
  conc <- concentrations * target$unbound
  unsolved <- rowSums(is.na(conc)) > 0L
  evaluated <- target_attainment(target, conc, times)
  evaluated$attained[unsolved, ] <- NA
  if (!is.null(evaluated$exposure)) evaluated$exposure[unsolved] <- NA_real_
  evaluated
}

target_attainment <- function(target, conc, times) {
  subjects <- nrow(conc)
  metric <- sub("-mic$", "", target$metric)
  if (identical(target$metric, "time-above")) {
    value <- percent_above(conc, times, target$threshold)
    return(list(attained = matrix(value >= target[["minimumPercent"]]), exposure = value))
  }
  if (identical(target$metric, "time-above-mic")) {
    attained <- vapply(target[["mics"]], function(mic) percent_above(conc, times, mic) >= target[["minimumPercent"]], logical(subjects))
    return(list(attained = matrix(attained, nrow = subjects), exposure = NULL))
  }
  value <- switch(metric,
    auc = window_auc(conc, times),
    cmax = apply(conc, 1L, max),
    cmin = apply(conc, 1L, min)
  )
  if (!is.null(target[["mics"]])) {
    # AUC/MIC in hours.
    ratio_value <- if (metric == "auc") value * target$hours else value
    attained <- vapply(target[["mics"]], function(mic) ratio_value / mic >= target[["minimumRatio"]], logical(subjects))
    return(list(attained = matrix(attained, nrow = subjects), exposure = value))
  }
  meets <- rep(TRUE, length(value))
  if (!is.null(target[["minimum"]])) meets <- meets & value >= target[["minimum"]]
  if (!is.null(target[["maximum"]])) meets <- meets & value <= target[["maximum"]]
  list(attained = matrix(meets), exposure = value)
}

# Linear trapezoids over the window, per subject.
window_auc <- function(conc, times) {
  m <- ncol(conc)
  if (m < 2L) return(rep(0, nrow(conc)))
  as.vector((conc[, -m, drop = FALSE] + conc[, -1L, drop = FALSE]) %*% diff(times)) / 2
}

# The percentage of the window each subject spends above a concentration,
# with linear interpolation where the concentration crosses it.
percent_above <- function(conc, times, threshold) {
  m <- ncol(conc)
  span <- times[m] - times[1L]
  if (m < 2L || span <= 0) return(rep(0, nrow(conc)))
  a <- conc[, -m, drop = FALSE] - threshold
  b <- conc[, -1L, drop = FALSE] - threshold
  # The share of each segment above: 1 or 0 when both ends are on one side,
  # the part up to the crossing otherwise; 0 when both ends sit on the threshold.
  share <- (pmax(a, 0) + pmax(b, 0)) / (abs(a) + abs(b))
  share[!is.na(a) & !is.na(b) & a == 0 & b == 0] <- 0
  100 * as.vector(share %*% diff(times)) / span
}

# The probability of target attainment, pooled over replicates, with the 5th
# and 95th percentiles of the per-replicate probability under uncertainty,
# and the exposure metric's percentiles in the target's units.
summarise_target <- function(target, attained, exposures) {
  columns <- ncol(attained[[1L]])
  replicates <- length(attained)
  attainment <- lapply(seq_len(columns), function(j) {
    per_replicate <- vapply(attained, function(a) mean(a[, j], na.rm = TRUE), 0)
    met <- sum(vapply(attained, function(a) sum(a[, j], na.rm = TRUE), 0))
    total <- sum(vapply(attained, function(a) sum(!is.na(a[, j])), 0))
    if (total == 0) stop("rxode2 gave no finite concentrations for any simulated subject.", call. = FALSE)
    interval <- if (replicates > 1L) stats::quantile(per_replicate, attainment_interval, names = FALSE, type = 7) else NULL
    list(
      mic = if (is.null(target$micValues)) NULL else target$micValues[[j]],
      probability = met / total,
      lower = interval[1L],
      upper = interval[2L]
    )
  })
  values <- unlist(exposures)
  exposure <- if (is.null(values) || length(values) == 0L) NULL else {
    scaled <- if (is.null(target$exposureScale)) values else values * target$exposureScale
    stats::setNames(
      as.list(stats::quantile(scaled, exposure_percentiles / 100, names = FALSE, type = 7, na.rm = TRUE)),
      paste0("p", exposure_percentiles)
    )
  }
  list(name = target$name, attainment = attainment, exposure = exposure)
}

# The concentration bands of every Regimen as the Run's concentrations.csv.
bands_csv <- function(results, schedules) {
  rows <- do.call(rbind, lapply(seq_along(results), function(k) {
    b <- results[[k]]$bands
    out <- data.frame(regimen = schedules[[k]]$name, time = signif(b$times, 8))
    for (i in seq_along(exposure_percentiles)) out[[paste0("p", exposure_percentiles[[i]])]] <- signif(b$values[i, ], 6)
    out
  }))
  connection <- textConnection("csv", "w", local = TRUE)
  utils::write.csv(rows, connection, row.names = FALSE, na = "")
  close(connection)
  paste0(paste(csv, collapse = "\n"), "\n")
}
