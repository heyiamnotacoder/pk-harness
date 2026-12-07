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
  lr_test(reduced$objectiveFunction, full$objectiveFunction, nesting$degreesOfFreedom)
}

# The likelihood-ratio test of a reduced Model against the full one, which
# adds degrees_of_freedom estimated parameters: the statistic is the reduced
# OFV minus the full OFV (the difference in −2 log-likelihood), and the
# p-value its upper chi-squared tail. NULL when either OFV is missing.
lr_test <- function(reduced_ofv, full_ofv, degrees_of_freedom) {
  if (is.null(reduced_ofv) || is.null(full_ofv)) return(NULL)
  statistic <- reduced_ofv - full_ofv
  list(
    statistic = statistic,
    degreesOfFreedom = degrees_of_freedom,
    pValue = stats::pchisq(statistic, df = degrees_of_freedom, lower.tail = FALSE)
  )
}

# Likelihood-ratio tests of several pairs of nested Models at once: one step
# of a covariate search (covariate-search, D41).
#
# params:
#   tests   a list of {reduced, full, degreesOfFreedom}: the two Models'
#           objective functions (either may be null) and the parameters the
#           full one adds.
#
# Returns one {statistic, degreesOfFreedom, pValue} per test, in order, or
# null for a test without both objective functions.
likelihood_ratio_tests <- function(params) {
  lapply(params$tests, function(test) {
    lr_test(test$reduced, test$full, test$degreesOfFreedom)
  })
}
