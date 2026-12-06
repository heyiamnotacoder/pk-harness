# Fitting a Custom Model (D16, ADR-0007) with nlmixr2.
#
# The text is checked again here, whatever Node checked before, and fitted
# only as the function made from its checked tree (custom-model.R). Its
# parameters are the Model's own: they are reported by the names the text
# gives them, on the scale they are estimated on, with nlmixr2's
# back-transformed value beside each. Doses are in the dose basis, as for a
# Specification, so that concentration = amount / volume needs no scale
# factor, and they enter the first compartment the model defines.

#' Fit a Custom Model to the Dataset.
#'
#' @param params list(data, code, columns, units = list(time, concentration,
#'   dose, doseBasis), blq, estimation = list(method, seed)): `columns` are
#'   the Dataset's covariate columns, which the model may name; `data` holds
#'   the standard columns and those the model names.
#' @noRd
fit_custom_model <- function(params) {
  inspected <- inspect_custom_model(params$code, unlist(params$columns) %||% character(0))
  if (length(inspected$refusals) > 0L) stop(custom_refusal_message(inspected$refusals), call. = FALSE)
  require_fitting()
  prepared <- fit_data(params, stats::setNames(inspected$columns, inspected$columns))
  frame <- prepared$frame
  # A duration or rate the model assigns applies to every dose (RATE -2 or -1).
  if ("dur" %in% inspected$properties) {
    frame$RATE <- ifelse(frame$EVID == 1, -2, 0)
  } else if ("rate" %in% inspected$properties) {
    frame$RATE <- ifelse(frame$EVID == 1, -1, 0)
  }
  fit <- run_fit(custom_model_function(inspected$body), frame, params$estimation)
  custom_fit_results(fit, inspected, params, prepared)
}

custom_refusal_message <- function(refusals) {
  lines <- vapply(refusals, function(r) sprintf("- line %d: %s", r$line, r$reason), "")
  paste(c("This Custom Model cannot be fitted:", lines), collapse = "\n")
}

custom_fit_results <- function(fit, inspected, params, counts) {
  rows <- estimate_rows(fit)
  ini <- fit$ui$iniDf
  thetas <- ini[!is.na(ini$ntheta), , drop = FALSE]
  parameters <- lapply(seq_len(nrow(thetas)), function(i) {
    name <- thetas$name[[i]]
    r <- rows[rows$name == name, , drop = FALSE]
    value <- function(column) if (nrow(r) == 1L) finite_or_null(r[[column]]) else NULL
    cv <- value("cv")
    list(
      name = name,
      label = if (is.na(thetas$label[[i]])) NULL else thetas$label[[i]],
      estimate = finite_or_null(thetas$est[[i]]),
      backTransformed = value("back"),
      fixed = isTRUE(thetas$fix[[i]]),
      se = value("se"),
      rse = if (is.null(value("rse"))) NULL else abs(value("rse")),
      ciLower = value("lower"),
      ciUpper = value("upper"),
      variability = if (is.null(cv)) NULL else list(cv = cv, shrinkage = value("shrinkage"))
    )
  })

  etas <- ini[!is.na(ini$neta1), , drop = FALSE]
  variances <- etas[etas$neta1 == etas$neta2, , drop = FALSE]
  shrinkage <- fit$shrink
  random_effects <- lapply(variances$name, function(name) {
    shrunk <- if (!is.null(shrinkage) && name %in% names(shrinkage) && "sd shrinkage (%)" %in% rownames(shrinkage)) {
      finite_or_null(shrinkage["sd shrinkage (%)", name])
    } else NULL
    list(
      name = name,
      variance = finite_or_null(variances$est[variances$name == name]),
      fixed = isTRUE(variances$fix[variances$name == name]),
      shrinkage = shrunk
    )
  })
  omega <- fit$omega
  pairs <- etas[etas$neta1 != etas$neta2, , drop = FALSE]
  correlations <- lapply(seq_len(nrow(pairs)), function(i) {
    a <- variances$name[variances$neta1 == pairs$neta1[[i]]]
    b <- variances$name[variances$neta1 == pairs$neta2[[i]]]
    list(randomEffects = list(a, b), correlation = omega[a, b] / sqrt(omega[a, a] * omega[b, b]))
  })

  table <- fit_table(fit)
  first <- which(!duplicated(table$ID))
  values <- intersect(inspected$individual, names(table))
  at <- function(column, i) finite_or_null(table[[column]][[i]])
  individual <- lapply(first, function(i) {
    list(
      id = table$ID[[i]],
      values = stats::setNames(lapply(values, at, i = i), values),
      randomEffects = stats::setNames(lapply(variances$name, at, i = i), variances$name)
    )
  })

  header <- c(
    "# A Custom Model: written in nlmixr2's model language, checked against",
    "# pk-harness's allow-list, not built from a Model Specification."
  )
  c(
    list(
      parameters = parameters,
      randomEffects = random_effects,
      correlations = correlations,
      individual = individual,
      modelCode = fitted_code(fit, params, header)
    ),
    fit_summary(fit, table, counts)
  )
}
