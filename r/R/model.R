# A Model Specification (D16, format 1) as an nlmixr2 model function.
#
# Node has checked the Specification's schema, its units' dimensions and its
# fit to the Dataset (the TypeScript `model` module); here it becomes nlmixr2
# code. Every number in that code is in the Model's own units: time in TIME's
# unit, amounts in the dose basis (DV's mass or molar unit) and volumes in DV's
# volume unit, so that concentration = amount / volume needs no scale factor.
# Typical values are estimated on the log scale and between-subject
# variability is exponential. Covariate columns appear as cov1, cov2, ... so
# that no name from the user's file becomes code.

# The nlmixr2 name of each parameter's individual value; its typical value is
# "t" + name and its random effect "eta." + name. CL, V, Q, VP, Q2, VP2 and KA
# are the names linCmt() solves analytically.
value_names <- c(
  CL = "cl", VMAX = "vmax", KM = "km", VC = "v", Q = "q", VP = "vp",
  Q2 = "q2", VP2 = "vp2", KA = "ka", D1 = "d1", TLAG = "tlag"
)

theta_name <- function(parameter) paste0("t", value_names[[parameter]])
eta_name <- function(parameter) paste0("eta.", value_names[[parameter]])

# The name of a covariate effect's θ, and of each level's θ for a categorical one.
effect_name <- function(effect, index) {
  sprintf("beta_%s_cov%d", value_names[[effect$parameter]], index)
}

# Whether the structure is solved analytically: linear elimination with
# first-order absorption or none.
analytical <- function(structure) {
  identical(structure$elimination, "linear") && !identical(structure$absorption, "zero-order")
}

# The compartment doses enter.
dose_compartment <- function(structure) {
  if (identical(structure$absorption, "first-order")) "depot" else "central"
}

# The model() lines that predict the concentration cp from the individual values.
structural_lines <- function(structure) {
  lag <- if (isTRUE(structure$lag)) sprintf("alag(%s) <- tlag", dose_compartment(structure)) else character(0)
  if (analytical(structure)) return(c(lag, "cp <- linCmt()"))
  absorbed <- identical(structure$absorption, "first-order")
  elimination <- if (identical(structure$elimination, "linear")) {
    "cl / v * central"
  } else {
    "vmax * (central / v) / (km + central / v)"
  }
  into <- if (absorbed) "ka * depot" else character(0)
  out <- elimination
  lines <- if (absorbed) "d/dt(depot) <- -ka * depot" else character(0)
  if (structure$compartments >= 2) {
    lines <- c(lines, "d/dt(periph1) <- q / v * central - q / vp * periph1")
    into <- c(into, "q / vp * periph1")
    out <- c(out, "q / v * central")
  }
  if (structure$compartments == 3) {
    lines <- c(lines, "d/dt(periph2) <- q2 / v * central - q2 / vp2 * periph2")
    into <- c(into, "q2 / vp2 * periph2")
    out <- c(out, "q2 / v * central")
  }
  central <- sprintf(
    "d/dt(central) <- %s",
    paste(c(if (length(into) > 0L) paste(into, collapse = " + ") else "0", paste("-", out)), collapse = " ")
  )
  zero_order <- if (identical(structure$absorption, "zero-order")) "dur(central) <- d1" else character(0)
  c(lines, central, zero_order, lag, "cp <- central / v")
}

# A covariate effect on its parameter's individual value. Power, exponential
# and categorical effects are terms added on the log scale, inside exp()
# beside the typical value's θ and the random effect: the same Model as the
# factors (cov/ref)^θ, exp(θ(cov - ref)) and exp(θ) per level, written so that
# nlmixr2 mu-references them. SAEM estimates a mu-referenced covariate θ with
# its typical value in each step; written as a factor outside exp() it can
# fail to converge (validation arm 2, theophylline). A linear effect,
# 1 + θ(cov - ref), has no log-scale form and stays a factor. `effect$data` is
# the data column the covariate was renamed to (cov1, cov2, ...). Returns the
# effect's log-scale term or its factor.
covariate_code <- function(effect, index) {
  column <- effect$data
  beta <- effect_name(effect, index)
  reference <- format_number(effect$reference)
  term <- function(code) list(term = code, factor = NULL)
  switch(effect$form,
    power = term(sprintf("%s * log(%s / %s)", beta, column, reference)),
    exponential = term(sprintf("%s * (%s - %s)", beta, column, reference)),
    categorical = term(paste(vapply(seq_along(effect$levels), function(l) {
      sprintf("%s_l%d * (%s == %s)", beta, l, column, format_number(effect$levels[[l]]))
    }, ""), collapse = " + ")),
    linear = list(term = NULL, factor = sprintf("(1 + %s * (%s - %s))", beta, column, reference))
  )
}

format_number <- function(x) format(x, digits = 15, scientific = FALSE, trim = TRUE)

ini_value <- function(value, fixed) {
  if (isTRUE(fixed)) sprintf("fix(%s)", format_number(value)) else format_number(value)
}

# The variance of a random effect with this CV%: log(1 + CV²); and back.
variance_of_cv <- function(cv) log(1 + (cv / 100)^2)
cv_of_variance <- function(variance) 100 * sqrt(exp(variance) - 1)

# The ini() lines for the random effects: one per uncorrelated parameter and a
# block for the correlated ones, whose correlations start at 0.1 (0 for pairs
# in the block that were not asked to correlate).
random_effect_lines <- function(variances, correlations) {
  correlated <- intersect(names(variances), unique(unlist(correlations)))
  lines <- vapply(setdiff(names(variances), correlated), function(p) {
    sprintf("%s ~ %s", eta_name(p), format_number(variances[[p]]))
  }, "")
  if (length(correlated) == 0L) return(unname(lines))
  paired <- function(a, b) any(vapply(correlations, function(pair) setequal(pair, c(a, b)), TRUE))
  entries <- unlist(lapply(seq_along(correlated), function(i) {
    vapply(seq_len(i), function(j) {
      a <- correlated[[i]]
      b <- correlated[[j]]
      if (i == j) return(variances[[a]])
      if (paired(a, b)) 0.1 * sqrt(variances[[a]] * variances[[b]]) else 0
    }, 0)
  }))
  block <- sprintf(
    "%s ~ c(%s)",
    paste(vapply(correlated, eta_name, ""), collapse = " + "),
    paste(vapply(entries, format_number, ""), collapse = ", ")
  )
  c(unname(lines), block)
}

#' The nlmixr2 model code of a Specification whose initial values are resolved.
#'
#' @param model list(structure, parameters, variances, correlations,
#'   covariates, residual): `parameters` holds each parameter's initial value
#'   in the Model's units and whether it is fixed; `variances` the initial
#'   variance of each random effect, by parameter; `covariates` the effects
#'   with their reference, levels (categorical) and initial θ resolved;
#'   `residual` the error type and its initial SDs.
#' @noRd
model_code <- function(model) {
  ini <- character(0)
  for (parameter in names(model$parameters)) {
    p <- model$parameters[[parameter]]
    ini <- c(ini, sprintf("%s <- %s", theta_name(parameter), ini_value(log(p$value), p$fixed)))
  }
  for (index in seq_along(model$covariates)) {
    effect <- model$covariates[[index]]
    names <- if (identical(effect$form, "categorical")) {
      sprintf("%s_l%d", effect_name(effect, index), seq_along(effect$levels))
    } else {
      effect_name(effect, index)
    }
    ini <- c(ini, sprintf("%s <- %s", names, ini_value(effect$initial, effect$fixed)))
  }
  residual <- model$residual
  if (!is.null(residual$additive)) ini <- c(ini, sprintf("add.sd <- %s", format_number(residual$additive)))
  if (!is.null(residual$proportional)) ini <- c(ini, sprintf("prop.sd <- %s", format_number(residual$proportional)))
  ini <- c(ini, random_effect_lines(model$variances, model$correlations))

  individual <- vapply(names(model$parameters), function(parameter) {
    eta <- if (parameter %in% names(model$variances)) sprintf(" + %s", eta_name(parameter)) else ""
    own <- Filter(function(index) model$covariates[[index]]$parameter == parameter, seq_along(model$covariates))
    code <- lapply(own, function(index) covariate_code(model$covariates[[index]], index))
    terms <- vapply(Filter(Negate(is.null), lapply(code, `[[`, "term")), function(t) paste0(" + ", t), "")
    factors <- vapply(Filter(Negate(is.null), lapply(code, `[[`, "factor")), function(f) paste0(" * ", f), "")
    sprintf(
      "%s <- exp(%s%s%s)%s", value_names[[parameter]], theta_name(parameter),
      paste(terms, collapse = ""), eta, paste(factors, collapse = "")
    )
  }, "")
  error <- switch(residual$type,
    additive = "cp ~ add(add.sd)",
    proportional = "cp ~ prop(prop.sd)",
    combined = "cp ~ add(add.sd) + prop(prop.sd)"
  )
  paste(c(
    "function() {",
    "  ini({",
    paste0("    ", ini),
    "  })",
    "  model({",
    paste0("    ", c(unname(individual), structural_lines(model$structure), error)),
    "  })",
    "}"
  ), collapse = "\n")
}
