# Published Models (milestone 5, D17, D39, D43): the patient's Derived
# Covariates by the formulas their papers used, and the paper's results a
# Published Model must reproduce.
#
# Node sends the Model text from the library (checked like a Custom Model and
# made from the checked tree, never evaluated: ADR-0007), its covariates'
# definitions, and the patient inputs in canonical unit symbols. Every number
# is computed here.

# Creatinine's molar mass, g/mol: µmol/L to mg/dL is a division by 88.4.
creatinine_molar_mass <- 113.12

# A patient input as a number in `unit`: quantities are converted, a
# creatinine concentration in molar units through creatinine's molar mass.
input_in <- function(input, name, unit) {
  if (is.null(input)) stop(sprintf("The patient has no %s.", name), call. = FALSE)
  if (name == "serumCreatinine") return(creatinine_in(input, unit))
  convert_unit(input$value, input$unit, unit)
}

# Whether a concentration unit counts moles, such as umol/L.
is_molar <- function(unit) strsplit(unit, "/", fixed = TRUE)[[1]][[1]] %in% names(unit_scales$amount)

# A creatinine concentration in `unit`, from and to mass or molar units.
creatinine_in <- function(quantity, unit) {
  from <- quantity$unit
  if (is_molar(from) == is_molar(unit)) return(convert_unit(quantity$value, from, unit))
  if (is_molar(from)) {
    grams_per_litre <- convert_unit(quantity$value, from, "mol/L") * creatinine_molar_mass
    return(convert_unit(grams_per_litre, "g/L", unit))
  }
  moles_per_litre <- convert_unit(quantity$value, from, "g/L") / creatinine_molar_mass
  convert_unit(moles_per_litre, "mol/L", unit)
}

# Ideal body weight, kg (Devine 1974).
ideal_body_weight <- function(inputs) {
  inches <- input_in(inputs$height, "height", "cm") / 2.54
  base <- if (identical(inputs$sex, "female")) 45.5 else 50
  base + 2.3 * (inches - 60)
}

# Lean body weight, kg (Janmahasatian et al. 2005).
lean_body_weight <- function(inputs) {
  weight <- input_in(inputs$weight, "weight", "kg")
  metres <- input_in(inputs$height, "height", "cm") / 100
  bmi <- weight / metres^2
  if (identical(inputs$sex, "female")) 9270 * weight / (8780 + 244 * bmi) else 9270 * weight / (6680 + 216 * bmi)
}

# Body surface area, m² (Du Bois and Du Bois 1916).
body_surface_area <- function(inputs) {
  weight <- input_in(inputs$weight, "weight", "kg")
  height <- input_in(inputs$height, "height", "cm")
  0.007184 * weight^0.425 * height^0.725
}

formula_weight <- function(kind, inputs) {
  switch(kind,
    total = input_in(inputs$weight, "weight", "kg"),
    ideal = ideal_body_weight(inputs),
    lean = lean_body_weight(inputs),
    stop(sprintf("Unknown weight '%s'.", kind), call. = FALSE)
  )
}

# Creatinine clearance, mL/min (Cockcroft and Gault 1976), with the paper's
# weight, creatinine floor and cap.
cockcroft_gault <- function(derivation, inputs) {
  age <- input_in(inputs$age, "age", "y")
  creatinine <- input_in(inputs$serumCreatinine, "serumCreatinine", "mg/dL")
  floor <- derivation$creatinineFloor
  if (!is.null(floor)) creatinine <- max(creatinine, creatinine_in(floor, "mg/dL"))
  clearance <- (140 - age) * formula_weight(derivation$weight, inputs) / (72 * creatinine)
  if (identical(inputs$sex, "female")) clearance <- clearance * 0.85
  cap <- derivation$maximum
  if (!is.null(cap)) clearance <- min(clearance, convert_unit(cap$value, cap$unit, "mL/min"))
  clearance
}

# One Derived Covariate in its formula's own unit.
derived_value <- function(derivation, inputs) {
  switch(derivation$formula,
    "cockcroft-gault" = list(value = cockcroft_gault(derivation, inputs), unit = "mL/min"),
    "ideal-body-weight" = list(value = ideal_body_weight(inputs), unit = "kg"),
    "lean-body-weight" = list(value = lean_body_weight(inputs), unit = "kg"),
    "body-surface-area" = list(value = body_surface_area(inputs), unit = "m2"),
    stop(sprintf("Unknown formula '%s'.", derivation$formula), call. = FALSE)
  )
}

# Every covariate of a Model, by name, in the unit the Model uses it in.
covariate_values <- function(definitions, inputs) {
  values <- lapply(names(definitions), function(name) {
    definition <- definitions[[name]]
    if (!is.null(definition$derived)) {
      derived <- derived_value(definition$derived, inputs)
      return(convert_unit(derived$value, derived$unit, definition$unit))
    }
    input <- inputs[[definition$input]]
    if (!is.null(definition$values)) {
      key <- if (is.logical(input)) tolower(as.character(input)) else input
      return(as.numeric(definition$values[[key]]))
    }
    input_in(input, definition$input, definition$unit)
  })
  stats::setNames(values, names(definitions))
}

# The Model built from its checked text, with each η at zero: typical values.
published_model <- function(code, covariates) {
  inspected <- inspect_custom_model(code, covariates)
  if (length(inspected$refusals) > 0L) {
    stop(paste("The Published Model's text did not pass the Custom Model check:", custom_refusal_message(inspected$refusals)), call. = FALSE)
  }
  unused <- setdiff(covariates, inspected$columns)
  if (length(unused) > 0L) {
    stop(sprintf("The Published Model's text does not use its covariate %s.", paste(unused, collapse = ", ")), call. = FALSE)
  }
  ui <- tryCatch(
    suppressMessages(rxode2::rxode2(custom_model_function(inspected$body))),
    error = function(e) stop(sprintf("rxode2 could not build the Published Model: %s", without_numbers(conditionMessage(e))), call. = FALSE)
  )
  etas <- rownames(ui$omega) %||% character(0)
  list(
    ui = ui,
    solver = suppressMessages(ui$simulationModel),
    prediction = unique(ui$predDf$var),
    params = c(ui$theta, stats::setNames(rep(0, length(etas)), etas))
  )
}

solve_typical <- function(model, events, covariates) {
  frame <- as.data.frame(c(list(id = 1L), covariates))
  tryCatch(
    suppressWarnings(suppressMessages(rxode2::rxSolve(
      model$solver, events, params = model$params, iCov = frame,
      cores = 1L, returnType = "data.frame", addDosing = FALSE
    ))),
    error = function(e) stop(sprintf("rxode2 could not solve the Published Model: %s", without_numbers(conditionMessage(e))), call. = FALSE)
  )
}

# A result at steady state for a typical patient: AUC over 24 hours, the peak
# or the trough, in the check's unit.
steady_state_exposure <- function(model, check, covariates, units) {
  regimen <- check$regimen
  interval <- convert_unit(regimen$interval$value, regimen$interval$unit, units$time)
  dose <- convert_quantity(regimen$dose$value, regimen$dose$unit, units$amount)
  infusion <- if (is.null(regimen$infusionDuration)) 0 else convert_unit(regimen$infusionDuration$value, regimen$infusionDuration$unit, units$time)
  times <- seq(0, interval, length.out = 2001L)
  events <- rxode2::et(amt = dose, ii = interval, ss = 1, dur = if (infusion > 0) infusion else NULL, cmt = 1)
  events <- rxode2::et(events, times)
  solved <- solve_typical(model, events, covariates)
  conc <- solved[[model$prediction[[1]]]]
  if (identical(check$metric, "auc24")) {
    auc <- sum(diff(times) * (utils::head(conc, -1L) + utils::tail(conc, -1L)) / 2)
    per_day <- convert_unit(24, "h", units$time) / interval
    return(convert_auc(auc * per_day, units, check$aucUnit))
  }
  value <- if (identical(check$metric, "cmax")) max(conc) else conc[[length(conc)]]
  convert_unit(value, units$concentration, check$unit)
}

# An AUC from the Model's concentration × time units to the check's.
convert_auc <- function(value, units, to) {
  convert_unit(convert_unit(value, units$concentration, to$concentration), units$time, to$time)
}

#' The paper's results a Published Model must reproduce, computed.
#'
#' @param params list(code, units, covariates (definitions by name), checks =
#'   list of list(kind, name | metric + regimen, at = list(inputs |
#'   covariates), value, unit, modelUnit (for a covariate or parameter: the
#'   unit the Model computes it in), aucUnit, tolerance)).
#' @noRd
reproduce_published_model <- function(params) {
  require_fitting()
  definitions <- params$covariates
  model <- published_model(params$code, names(definitions))
  lapply(params$checks, function(check) {
    covariates <- if (!is.null(check$at$covariates)) check$at$covariates else covariate_values(definitions, check$at$inputs)
    # A covariate or parameter is in the Model's unit (`modelUnit`), converted to the paper's.
    computed <- switch(check$kind,
      covariate = convert_unit(covariates[[check$name]], check$modelUnit, check$unit),
      parameter = {
        solved <- solve_typical(model, rxode2::et(0), covariates)
        if (!check$name %in% names(solved)) stop(sprintf("The Published Model computes no %s.", check$name), call. = FALSE)
        convert_unit(solved[[check$name]][[1]], check$modelUnit, check$unit)
      },
      exposure = steady_state_exposure(model, check, covariates, params$units)
    )
    difference <- abs(computed - check$value) / abs(check$value)
    list(computed = computed, relativeDifference = difference, passed = difference <= check$tolerance)
  })
}
