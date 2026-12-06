# Comparing two fitted Models (compare-models, D14).
#
# params:
#   first, second      each {objectiveFunction, aic, bic, estimatedParameters}
#                      from the Models' fitted summaries; any of the first
#                      three may be null when the fit gave none.
#   nesting            null when the Models are not known to be nested, else
#                      {reduced: "first" or "second", degreesOfFreedom}: the
#                      reduced Model is the other one plus covariate effects
#                      that estimate degreesOfFreedom parameters.
#
# Returns `change`, second minus first, for each value (null when either is
# null), and `likelihoodRatio`, null unless the Models are nested and both have
# an objective function: the statistic (reduced OFV minus full OFV, the
# difference in −2 log-likelihood), its degrees of freedom and the p-value from
# the chi-squared distribution.
compare_models <- function(params) {
  first <- params$first
  second <- params$second
  change <- function(name) {
    if (is.null(first[[name]]) || is.null(second[[name]])) return(NULL)
    second[[name]] - first[[name]]
  }
  list(
    change = list(
      objectiveFunction = change("objectiveFunction"),
      aic = change("aic"),
      bic = change("bic"),
      estimatedParameters = change("estimatedParameters")
    ),
    likelihoodRatio = likelihood_ratio(first, second, params$nesting)
  )
}

likelihood_ratio <- function(first, second, nesting) {
  if (is.null(nesting)) return(NULL)
  models <- list(first = first, second = second)
  reduced <- models[[nesting$reduced]]
  full <- models[[setdiff(names(models), nesting$reduced)]]
  if (is.null(reduced$objectiveFunction) || is.null(full$objectiveFunction)) return(NULL)
  statistic <- reduced$objectiveFunction - full$objectiveFunction
  df <- nesting$degreesOfFreedom
  list(
    statistic = statistic,
    degreesOfFreedom = df,
    pValue = stats::pchisq(statistic, df = df, lower.tail = FALSE)
  )
}
