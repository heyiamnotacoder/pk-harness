# Fitting a Population PK Model with nlmixr2 (M3-1, D16).
#
# Node sends the Dataset's records, the Specification with the parameters its
# structure needs, the Model's units and how to fit it. Here the data are
# prepared for nlmixr2, the initial values the Specification left out are
# derived (initial-values.R), the model code is built (model.R) and fitted,
# and the results come back as aggregates, each subject's individual
# parameters, the fitted Model as code and the record-level predictions, the
# last two as text for the Run's own files. nlmixr2est and rxode2 are loaded
# only here, when a fit is first asked for.

fitting_packages <- c("nlmixr2est", "rxode2")

# The engine's methods that fit or simulate, whose standalone scripts need those packages.
fitting_methods <- c("fit_model", "fit_custom_model", "fit_models", "simulate_regimen")

require_fitting <- function() {
  # Compiled Models are kept between fits and sessions (see the rbridge
  # module). rxode2 reads rxTempDir once, when it first needs a folder, so it
  # is set before the packages load.
  cache <- Sys.getenv("PKH_MODEL_CACHE")
  if (nzchar(cache) && !nzchar(Sys.getenv("rxTempDir"))) {
    dir.create(cache, recursive = TRUE, showWarnings = FALSE)
    Sys.setenv(rxTempDir = cache)
  }
  missing <- fitting_packages[!vapply(fitting_packages, requireNamespace, TRUE, quietly = TRUE)]
  if (length(missing) > 0L) {
    stop(sprintf(
      "Model fitting needs the R packages %s, which are not installed. Run `pkh doctor`.",
      paste(missing, collapse = " and ")
    ))
  }
}

# nlmixr2's data: doses in the dose basis, observations without a value left
# out, BLQ records dropped or censored (M3: CENS = 1 with DV at the LLOQ), and
# the covariates, each under the name `covariates` gives it (its names are
# the frame's columns, its values the Dataset's).
fit_data <- function(params, covariates = character(0)) {
  data <- params$data
  n <- length(data$ID)
  column <- function(name, default) if (is.null(data[[name]])) rep(default, n) else data[[name]]
  amount <- column("AMT", NA_real_)
  evid <- column("EVID", NA_real_)
  evid <- ifelse(is.na(evid), ifelse(!is.na(amount) & amount > 0, 1, 0), evid)
  mdv <- column("MDV", 0)
  blq <- column("BLQ", 0)
  frame <- data.frame(
    ID = data$ID,
    TIME = data$TIME,
    DV = ifelse(evid == 0 & (is.na(mdv) | mdv == 0), column("DV", NA_real_), NA_real_),
    AMT = ifelse(evid == 1, convert_quantity(amount, params$units$dose, params$units$doseBasis), 0),
    EVID = ifelse(evid == 1, 1, 0),
    stringsAsFactors = FALSE
  )
  # An infusion's duration, on its dose record: Node sends DUR for infusions only,
  # with a duration on every dose.
  if (!is.null(data$DUR)) frame$DUR <- ifelse(frame$EVID == 1, column("DUR", NA_real_), NA_real_)
  below <- frame$EVID == 0 & !is.na(blq) & blq == 1
  if (identical(params$blq, "censored")) {
    frame$CENS <- ifelse(below, 1, 0)
    frame$DV <- ifelse(below, column("LLOQ", NA_real_), frame$DV)
  } else if (any(below)) {
    frame$DV[below] <- NA_real_
  }
  for (name in names(covariates)) {
    frame[[name]] <- fill_within_subject(data[[covariates[[name]]]], frame$ID)
  }
  keep <- frame$EVID == 1 | !is.na(frame$DV)
  list(
    frame = frame[keep, , drop = FALSE],
    dropped = if (identical(params$blq, "drop")) sum(below) else 0L,
    censored = if (identical(params$blq, "censored")) sum(below) else 0L
  )
}

# A Specification's data: doses into its dose compartment, observations of cp,
# zero-order doses with their duration modelled (RATE = -2), and covariates
# renamed cov1, cov2, ... in the order Node lists them.
specification_data <- function(params, structure) {
  columns <- unlist(params$covariateColumns) %||% character(0)
  prepared <- fit_data(params, stats::setNames(columns, sprintf("cov%d", seq_along(columns))))
  frame <- prepared$frame
  frame$CMT <- ifelse(frame$EVID == 1, dose_compartment(structure), "cp")
  if (identical(structure$absorption, "zero-order")) frame <- with_modelled_doses(frame, "duration")
  prepared$frame <- frame
  prepared
}

# Doses whose duration (RATE = -2) or rate (RATE = -1) the model gives.
with_modelled_doses <- function(frame, modelled = c("duration", "rate")) {
  rate <- if (match.arg(modelled) == "duration") -2 else -1
  frame$RATE <- ifelse(frame$EVID == 1, rate, 0)
  frame
}

# The correlation of two random effects in the fitted variance matrix.
eta_correlation <- function(omega, a, b) omega[a, b] / sqrt(omega[a, a] * omega[b, b])

# Each subject's values of these columns of the fit, from its first record.
first_values <- function(table, columns) {
  rows <- which(!duplicated(table$ID))
  lapply(rows, function(i) {
    stats::setNames(lapply(columns, function(column) {
      if (is.null(table[[column]])) NULL else finite_or_null(table[[column]][[i]])
    }), columns)
  })
}

# A covariate's records with no value take the subject's value before them, or
# after them when there is none before (Node has refused subjects with none).
fill_within_subject <- function(values, ids) {
  fill <- function(x) {
    known <- which(!is.na(x))
    if (length(known) == 0L) return(x)
    positions <- seq_along(x)
    before <- findInterval(positions, known)
    x[positions] <- x[known[pmax(before, 1L)]]
    x
  }
  unsplit(lapply(split(values, ids), fill), ids)
}

# Each subject's covariate value: its first non-missing one.
subject_values <- function(frame, data_column) {
  values <- tapply(frame[[data_column]], frame$ID, function(x) x[!is.na(x)][1])
  as.numeric(values)
}

# The Specification with every initial value resolved, in the Model's units,
# and the record of where each came from.
resolve_model <- function(params, frame) {
  spec <- params$specification
  model_units <- params$modelUnits
  needed <- params$parameters
  given <- Filter(function(p) !is.null(spec$parameters[[p]]$initial), needed)
  derived <- derive_parameters(setdiff(needed, given), needed, frame)
  parameters <- list()
  record <- list()
  for (p in needed) {
    initial <- spec$parameters[[p]]$initial
    value <- if (is.null(initial)) derived[[p]] else convert_unit(initial$value, initial$unit, model_units[[p]])
    parameters[[p]] <- list(value = value, fixed = isTRUE(spec$parameters[[p]]$fixed))
    record[[length(record) + 1L]] <- list(
      name = p, value = value, unit = model_units[[p]],
      derivedBy = if (is.null(initial)) initial_methods[[p]] else NULL
    )
  }
  variability <- Filter(function(p) !is.null(spec$parameters[[p]]$variability), needed)
  cvs <- stats::setNames(lapply(variability, function(p) spec$parameters[[p]]$variability$cv %||% 30), variability)
  variances <- lapply(cvs, variance_of_cv)
  variability_record <- lapply(variability, function(p) list(
    parameter = p, cv = cvs[[p]],
    derivedBy = if (is.null(spec$parameters[[p]]$variability$cv)) "30% CV, the default" else NULL
  ))

  covariates <- list()
  covariate_record <- list()
  for (effect in spec$covariates %||% list()) {
    data_column <- sprintf("cov%d", match(effect$column, params$covariateColumns))
    values <- subject_values(frame, data_column)
    reference <- effect$reference %||% "median"
    reference_derived <- identical(reference, "median")
    if (reference_derived) reference <- stats::median(values)
    levels <- NULL
    if (identical(effect$form, "categorical")) {
      codes <- sort(unique(values))
      if (!(reference %in% codes)) {
        stop(sprintf("No subject has the reference category %s of %s.", format_number(reference), effect$column))
      }
      levels <- setdiff(codes, reference)
      if (length(levels) == 0L) stop(sprintf("Every subject has the reference category of %s.", effect$column))
    }
    if (identical(effect$form, "power") && (any(values <= 0) || reference <= 0)) {
      stop(sprintf("A power effect of %s needs values above zero for every subject.", effect$column))
    }
    initial <- effect$initial %||% derive_covariate_initial(effect$form, values)
    covariates[[length(covariates) + 1L]] <- list(
      parameter = effect$parameter, column = effect$column, data = data_column, form = effect$form,
      reference = reference, levels = levels, initial = initial, fixed = isTRUE(effect$fixed)
    )
    covariate_record[[length(covariate_record) + 1L]] <- list(
      parameter = effect$parameter, column = effect$column, form = effect$form,
      reference = reference,
      referenceDerivedBy = if (reference_derived) "median over subjects" else NULL,
      levels = if (is.null(levels)) NULL else as.list(levels),
      initial = initial,
      derivedBy = if (is.null(effect$initial)) covariate_method[[effect$form]] else NULL
    )
  }

  error <- spec$residualError
  defaults <- derive_residual(error$type, frame)
  residual <- list(type = error$type)
  residual_record <- list()
  if (error$type %in% c("additive", "combined")) {
    given_additive <- error$additive
    residual$additive <- if (is.null(given_additive)) {
      defaults$additive
    } else {
      convert_unit(given_additive$value, given_additive$unit, params$units$concentration)
    }
    residual_record$additive <- list(
      value = residual$additive, unit = params$units$concentration,
      derivedBy = if (is.null(given_additive)) residual_methods$additive else NULL
    )
  }
  if (error$type %in% c("proportional", "combined")) {
    residual$proportional <- error$proportional %||% defaults$proportional
    residual_record$proportional <- list(
      value = residual$proportional,
      derivedBy = if (is.null(error$proportional)) residual_methods$proportional else NULL
    )
  }
  list(
    model = list(
      structure = spec$structure, parameters = parameters, variances = variances,
      correlations = spec$correlations %||% list(), covariates = covariates, residual = residual
    ),
    initialValues = list(
      parameters = record, variability = variability_record,
      correlation = if (length(spec$correlations %||% list()) > 0L) 0.1 else NULL,
      covariates = covariate_record, residualError = residual_record
    )
  )
}

# An engine message without numbers, so that no Dataset value can reach Node
# through it.
without_numbers <- function(message) {
  gsub("[-+]?[0-9]*\\.?[0-9]+([eE][-+]?[0-9]+)?", "#", message)
}

# A failed fit in words: known failures by name, others with nlmixr2's message
# without its numbers.
fit_failure <- function(message) {
  if (grepl("compil", message, ignore.case = TRUE)) {
    return("The Model would not compile: rxode2 needs a working C compiler (run `pkh doctor`).")
  }
  if (grepl("converge", message, ignore.case = TRUE)) {
    return("The fit did not converge: try other initial values, or a simpler Model.")
  }
  sprintf("nlmixr2 could not fit the Model: %s", without_numbers(message))
}

# Fit a model function with nlmixr2.
run_fit <- function(model, frame, estimation) {
  control <- if (identical(estimation$method, "saem")) {
    nlmixr2est::saemControl(print = 0, seed = estimation$seed)
  } else {
    nlmixr2est::foceiControl(print = 0)
  }
  tryCatch(
    suppressMessages(nlmixr2est::nlmixr2(model, frame, est = estimation$method, control = control)),
    error = function(e) stop(fit_failure(conditionMessage(e)), call. = FALSE)
  )
}

finite_or_null <- function(x) if (length(x) == 1L && is.finite(x)) x else NULL

# The estimates table, with each row's estimate on its reported scale.
estimate_rows <- function(fit) {
  table <- fit$parFixedDf
  column <- function(pattern) {
    found <- grep(pattern, names(table), fixed = TRUE, value = TRUE)
    if (length(found) == 0L) rep(NA_real_, nrow(table)) else table[[found[[1]]]]
  }
  data.frame(
    name = rownames(table),
    estimate = table$Estimate,
    back = column("Back-transformed"),
    se = column("SE"),
    rse = column("%RSE"),
    lower = column("CI Lower"),
    upper = column("CI Upper"),
    cv = column("BSV("),
    shrinkage = column("Shrink("),
    stringsAsFactors = FALSE
  )
}

fit_results <- function(fit, resolved, params, counts) {
  rows <- estimate_rows(fit)
  row <- function(name) rows[rows$name == name, , drop = FALSE]
  fixed_names <- names(which(vapply(resolved$model$parameters, function(p) isTRUE(p$fixed), TRUE)))
  report_units <- params$reportUnits
  model_units <- params$modelUnits

  # Every typical value is estimated as log(value) (model.R), so it is
  # back-transformed here rather than taken from nlmixr2's table, which
  # leaves a θ whose mu-reference carries covariate terms on the log scale
  # and gives its variability as an SD rather than a CV%.
  z <- stats::qnorm(0.975)
  omega <- fit$omega
  parameters <- lapply(params$parameters, function(p) {
    r <- row(theta_name(p))
    to <- function(x) finite_or_null(convert_unit(x, model_units[[p]], report_units[[p]]))
    list(
      name = p,
      estimate = to(exp(r$estimate)),
      unit = report_units[[p]],
      fixed = p %in% fixed_names,
      # θ and its SE on the log scale it is estimated on; 100 x SE
      # approximates the %RSE of the back-transformed estimate.
      logEstimate = finite_or_null(r$estimate),
      se = finite_or_null(r$se),
      rse = finite_or_null(100 * r$se),
      ciLower = to(exp(r$estimate - z * r$se)),
      ciUpper = to(exp(r$estimate + z * r$se)),
      variability = if (p %in% names(resolved$model$variances)) {
        list(cv = finite_or_null(cv_of_variance(omega[eta_name(p), eta_name(p)])), shrinkage = finite_or_null(r$shrinkage))
      } else NULL
    )
  })

  effects <- list()
  for (index in seq_along(resolved$model$covariates)) {
    effect <- resolved$model$covariates[[index]]
    base <- effect_name(effect, index)
    names <- if (is.null(effect$levels)) base else sprintf("%s_l%d", base, seq_along(effect$levels))
    for (k in seq_along(names)) {
      r <- row(names[[k]])
      effects[[length(effects) + 1L]] <- list(
        parameter = effect$parameter, column = effect$column, form = effect$form,
        reference = effect$reference,
        level = if (is.null(effect$levels)) NULL else effect$levels[[k]],
        estimate = finite_or_null(r$estimate), fixed = isTRUE(effect$fixed),
        se = finite_or_null(r$se), rse = finite_or_null(abs(r$rse)),
        ciLower = finite_or_null(r$lower), ciUpper = finite_or_null(r$upper)
      )
    }
  }

  residual <- list()
  if (!is.null(resolved$model$residual$additive)) {
    r <- row("add.sd")
    residual$additive <- list(
      estimate = finite_or_null(r$estimate), unit = params$units$concentration, rse = finite_or_null(abs(r$rse))
    )
  }
  if (!is.null(resolved$model$residual$proportional)) {
    r <- row("prop.sd")
    residual$proportional <- list(estimate = finite_or_null(r$estimate), rse = finite_or_null(abs(r$rse)))
  }

  omega <- fit$omega
  correlations <- lapply(resolved$model$correlations, function(pair) {
    a <- eta_name(pair[[1]])
    b <- eta_name(pair[[2]])
    list(parameters = pair, correlation = eta_correlation(omega, a, b))
  })

  table <- fit_table(fit)
  with_variability <- names(resolved$model$variances)
  ids <- first_values(table, "ID")
  values <- first_values(table, unname(value_names[unlist(params$parameters)]))
  etas <- first_values(table, vapply(with_variability, eta_name, ""))
  individual <- lapply(seq_along(ids), function(k) {
    list(
      id = ids[[k]]$ID,
      values = stats::setNames(lapply(params$parameters, function(p) {
        value <- values[[k]][[value_names[[p]]]]
        if (is.null(value)) NULL else convert_unit(value, model_units[[p]], report_units[[p]])
      }), params$parameters),
      randomEffects = stats::setNames(unname(etas[[k]]), with_variability)
    )
  })

  c(
    list(
      initialValues = resolved$initialValues,
      parameters = parameters,
      covariateEffects = effects,
      correlations = correlations,
      residualError = residual,
      individual = individual,
      modelCode = fitted_code(fit, params, specification_header(params))
    ),
    fit_summary(fit, table, counts)
  )
}

# The fit as a data frame, one row per record it used, with numeric IDs.
fit_table <- function(fit) {
  table <- as.data.frame(fit)
  table$ID <- as.numeric(as.character(table$ID))
  table
}

# What every fit reports, whatever its Model: the objective function, AIC and
# BIC, convergence, counts, and the predictions and covariance matrix for the
# Run's own files. `table` is the fit as a data frame, with numeric IDs.
fit_summary <- function(fit, table, counts) {
  covariance <- fit$cov
  succeeded <- !is.null(covariance) && all(is.finite(covariance))
  condition <- if (succeeded) {
    values <- eigen(stats::cov2cor(covariance), symmetric = TRUE, only.values = TRUE)$values
    max(values) / min(values)
  } else NULL

  likelihood <- stats::logLik(fit)
  list(
    objectiveFunction = finite_or_null(fit$objf),
    aic = finite_or_null(stats::AIC(fit)),
    bic = finite_or_null(stats::BIC(fit)),
    estimatedParameters = as.integer(attr(likelihood, "df")),
    convergence = list(
      covarianceStep = if (succeeded) "succeeded" else "failed",
      conditionNumber = finite_or_null(condition),
      warnings = as.list(without_numbers(fit$runInfo %||% character(0)))
    ),
    counts = list(
      subjects = length(unique(table$ID)),
      observations = nrow(table),
      censored = counts$censored,
      dropped = counts$dropped
    ),
    predictions = predictions_csv(table),
    covariance = if (succeeded) covariance_csv(covariance) else NULL
  )
}

# The covariance matrix of the estimated θ (on their estimation scale), for
# the Run's own covariance.csv: what simulation with parameter uncertainty needs.
covariance_csv <- function(covariance) {
  out <- data.frame(parameter = rownames(covariance), signif(covariance, 8), check.names = FALSE)
  connection <- textConnection("csv", "w", local = TRUE)
  utils::write.csv(out, connection, row.names = FALSE)
  close(connection)
  paste0(paste(csv, collapse = "\n"), "\n")
}

# The fitted Model as nlmixr2 code with its final estimates, for the Run's own
# model.R, under a header of comment lines about the data it was fitted to.
fitted_code <- function(fit, params, header = character(0)) {
  code <- deparse(as.function(fit$finalUi))
  paste(c(
    "# The fitted Model as nlmixr2 code, with its final estimates.",
    sprintf("# Time in %s, amounts in %s, concentrations in %s.",
            params$units$time, params$units$doseBasis, params$units$concentration),
    header,
    code
  ), collapse = "\n")
}

# A Specification's data has its covariates renamed: model.R says which is which.
specification_header <- function(params) {
  covariates <- unlist(params$covariateColumns)
  if (length(covariates) == 0L) return(character(0))
  sprintf("# cov%d is the Dataset column %s.", seq_along(covariates), covariates)
}

# Record-level predictions and residuals for the Run's own predictions.csv.
predictions_csv <- function(table) {
  columns <- intersect(c("ID", "TIME", "DV", "CENS", "PRED", "IPRED", "CWRES", "IWRES"), names(table))
  out <- as.data.frame(lapply(table[columns], function(x) if (is.numeric(x)) signif(x, 6) else x))
  connection <- textConnection("csv", "w", local = TRUE)
  utils::write.csv(out, connection, row.names = FALSE, na = "")
  close(connection)
  paste0(paste(csv, collapse = "\n"), "\n")
}

#' Fit a Model Specification to the Dataset.
#'
#' @param params list(data, specification, parameters, covariateColumns,
#'   units = list(time, concentration, dose, doseBasis), modelUnits,
#'   reportUnits, blq, estimation = list(method, seed)).
#' @noRd
fit_model <- function(params) {
  require_fitting()
  structure <- params$specification$structure
  prepared <- specification_data(params, structure)
  resolved <- resolve_model(params, prepared$frame)
  # The translation's own code, built from numbers and fixed names (model.R).
  model <- eval(parse(text = model_code(resolved$model)), envir = baseenv())
  fit <- run_fit(model, prepared$frame, params$estimation)
  fit_results(fit, resolved, params, prepared)
}
