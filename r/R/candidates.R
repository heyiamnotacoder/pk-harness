# Fitting Candidate Models in parallel (M3-5, D32).
#
# Node sends the records and the fitting settings once, and each candidate's
# request as fit_model takes it (its Specification, parameters, covariate
# columns and units). Each candidate is fitted by fit_model (fit.R) in a
# worker of its own: forked from this process on macOS and Linux, a PSOCK
# cluster of new R processes on Windows, with no more workers than the
# machine has cores. A candidate that fails is reported with its error while
# the others' results come back. Cancelling is Node's: it stops this process
# with every worker it started (see the rbridge module).

# The fitting settings every candidate shares.
shared_fit_settings <- c("data", "units", "blq", "estimation")

# How many candidates are fitted at once: one per candidate, at most one per
# core this process may use (its CPU affinity, where the system tells).
fit_workers <- function(candidates) {
  cores <- parallel::detectCores()
  if (is.na(cores) || cores < 1L) cores <- 1L
  allowed <- tryCatch(length(parallel::mcaffinity()), error = function(e) 0L)
  if (allowed > 0L) cores <- min(cores, allowed)
  as.integer(max(1L, min(candidates, cores)))
}

# Forked workers, except on Windows, which cannot fork. PKH_FIT_CLUSTER
# ("fork" or "psock") chooses, so that the PSOCK path is tested on Linux too.
fit_cluster_kind <- function() {
  chosen <- Sys.getenv("PKH_FIT_CLUSTER")
  if (chosen %in% c("fork", "psock")) return(chosen)
  if (.Platform$OS.type == "windows") "psock" else "fork"
}

# One candidate's fit, never an error: what fit_model returned, or why it failed.
fit_candidate <- function(request) {
  tryCatch({
    # One thread per worker: the workers already use the cores, and a forked
    # process must not start the OpenMP threads its parent may have.
    rxode2::setRxThreads(1L)
    list(status = "succeeded", result = fit_model(request))
  }, error = function(e) list(status = "failed", error = conditionMessage(e)))
}

# What a worker returned, or a failure when the worker itself stopped.
candidate_outcome <- function(outcome) {
  if (is.list(outcome) && isTRUE(outcome$status %in% c("succeeded", "failed"))) {
    return(outcome)
  }
  list(status = "failed", error = "The R process fitting this candidate stopped unexpectedly.")
}

# Silent: whatever a worker prints must not reach Node, which reads this
# process's stdout as the protocol.
fit_forked <- function(requests, workers) {
  parallel::mclapply(requests, fit_candidate, mc.cores = workers, mc.preschedule = FALSE, mc.silent = TRUE)
}

fit_psock <- function(requests, workers) {
  cluster <- parallel::makePSOCKcluster(workers)
  on.exit(parallel::stopCluster(cluster), add = TRUE)
  # The engine's code and constants, from pkharness's namespace or, in a
  # standalone script, from the script's own environment.
  home <- environment(fit_candidate)
  parallel::clusterExport(cluster, ls(home), envir = home)
  worker <- function(request) fit_candidate(request)
  environment(worker) <- globalenv()
  # A worker process that stops takes the cluster with it: every candidate
  # is then reported failed with the reason.
  tryCatch(
    parallel::clusterApplyLB(cluster, requests, worker),
    error = function(e) lapply(requests, function(request) NULL)
  )
}

# How much each candidate's AIC is above the lowest; NULL without an AIC.
delta_aic <- function(outcomes) {
  aic <- vapply(outcomes, function(o) {
    value <- if (identical(o$status, "succeeded")) o$result$aic else NULL
    if (is.null(value)) NA_real_ else value
  }, 0)
  if (all(is.na(aic))) return(rep(list(NULL), length(outcomes)))
  lapply(aic - min(aic, na.rm = TRUE), function(d) if (is.na(d)) NULL else d)
}

#' Fit Candidate Models in parallel.
#'
#' @param params list(data, units, blq, estimation, candidates = list of
#'   list(name, specification, parameters, covariateColumns, modelUnits,
#'   reportUnits)).
#' @return One list(name, status, result and deltaAic, or error) per
#'   candidate, in order.
#' @noRd
fit_models <- function(params) {
  require_fitting()
  candidates <- params$candidates
  if (length(candidates) == 0L) stop("Give at least one Candidate Model to fit.")
  requests <- lapply(candidates, function(candidate) {
    c(params[shared_fit_settings], candidate[setdiff(names(candidate), "name")])
  })
  workers <- fit_workers(length(requests))
  outcomes <- if (identical(fit_cluster_kind(), "psock")) {
    fit_psock(requests, workers)
  } else {
    fit_forked(requests, workers)
  }
  outcomes <- lapply(outcomes, candidate_outcome)
  Map(function(candidate, outcome, delta) {
    c(list(name = candidate$name), outcome, if (identical(outcome$status, "succeeded")) list(deltaAic = delta))
  }, candidates, outcomes, delta_aic(outcomes), USE.NAMES = FALSE)
}
