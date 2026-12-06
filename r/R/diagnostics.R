# Diagnosing a fitted Model (M3-2, D34).
#
# Node sends what fit_model was sent (the Dataset's records, the Specification
# as fitted, its parameters, covariate columns and units, the BLQ handling)
# with the fitted Model's code (the Run's model.R, holding the final
# estimates), the VPC options and which plots to rasterise. Here the data are
# prepared as for the fit, the Model is evaluated at its final estimates
# (FOCEi with no outer iteration: θ, Ω and σ stay as fitted and each
# subject's \u03b7 is estimated again, so for a FOCEi fit the objective function is
# the fit's own), nlmixr2 adds CWRES and NPDE, and the Model is simulated for
# the VPC. Both simulations are seeded, so a diagnosis repeats exactly.
#
# Returns the Diagnostic Summary (aggregates only: no record's value, and no
# bin of fewer than `minimum_bin` observations) and the plots for the user as
# SVG text, with a PNG (base64) of each plot Node names when the rsvg package
# can rasterise it. Records censored at the LLOQ are left out of the
# residuals, NPDE and prediction errors; the VPC keeps them at the LLOQ and
# censors the simulated observations there too.

# Percentiles the VPC compares, the prediction interval it draws (as quantiles
# of the simulated observations) and the confidence level of each simulated
# percentile.
vpc_percentiles <- c(5, 50, 95)
vpc_interval <- c(0.05, 0.95)
vpc_confidence <- c(0.025, 0.975)

# The fewest observations a bin of the summary holds: sparser bins are merged
# with a neighbour, so that no bin's statistic is one record's value.
minimum_bin <- 5L

# Subjects per page of individual fits.
subjects_per_page <- 12L

#' Diagnose a fitted Model.
#'
#' @param params list(data, specification, parameters, covariateColumns,
#'   units = list(time, concentration, dose, doseBasis), blq, modelCode,
#'   vpc = list(simulations, seed, bins, breaks), rasterise): `rasterise`
#'   names the plots to return as PNG too.
#' @noRd
diagnose_model <- function(params) {
  # The fit's model.R names the covariates cov1, cov2, ... as its data does.
  covariates <- sprintf("cov%d", seq_along(unlist(params$covariateColumns)))
  inspected <- inspect_custom_model(params$modelCode, covariates)
  if (length(inspected$refusals) > 0L) stop(custom_refusal_message(inspected$refusals), call. = FALSE)
  require_fitting()
  prepared <- specification_data(params, params$specification$structure)
  vpc <- params$vpc
  fit <- evaluate_model(custom_model_function(inspected$body), prepared$frame, vpc)
  table <- as.data.frame(fit)
  table$ID <- as.numeric(as.character(table$ID))
  censored <- if (is.null(table$CENS)) rep(FALSE, nrow(table)) else table$CENS != 0
  observed <- table[!censored, , drop = FALSE]
  # nlmixr2 imputes a censored record's DV for its NPDE and keeps the record's
  # LLOQ as upperLim. Plots and the VPC show censored records at their LLOQ;
  # the VPC censors the simulated observations at the lowest one.
  if (any(censored)) table$DV[censored] <- table$upperLim[censored]
  lloq <- if (any(censored)) min(table$DV[censored]) else NULL
  simulated <- simulate_observations(fit, vpc, nrow(table), lloq)
  vpc_records <- data.frame(TIME = table$TIME, DV = table$DV, censored = censored)
  bins <- merge_sparse(time_bins(table$TIME, vpc), table$TIME)
  vpc_bins <- vpc_table(vpc_records, simulated, bins, lloq)
  random_effects <- random_effects_of(fit, params$parameters)
  summary <- list(
    counts = list(
      subjects = length(unique(table$ID)),
      observations = nrow(observed),
      censored = sum(censored)
    ),
    residuals = residual_summary(observed, bins),
    npde = npde_summary(observed$NPDE),
    shrinkage = shrinkage_summary(fit, random_effects),
    predictionError = list(
      population = prediction_error(observed$PRED, observed$DV),
      individual = prediction_error(observed$IPRED, observed$DV)
    ),
    vpc = vpc_summary(vpc_bins, vpc, lloq)
  )
  plots <- diagnostic_plots(table, observed, vpc_bins, random_effects, params)
  list(summary = summary, plots = rasterise(plots, unlist(params$rasterise)))
}

# The fitted Model at its final estimates, from the function made from
# model.R's checked tree (ADR-0007): the file is never evaluated.
evaluate_model <- function(model, frame, vpc) {
  control <- nlmixr2est::foceiControl(print = 0, maxOuterIterations = 0L, covMethod = "")
  table <- nlmixr2est::tableControl(npde = TRUE, nsim = vpc$simulations, seed = vpc$seed)
  tryCatch(
    suppressMessages(nlmixr2est::nlmixr2(model, frame, est = "focei", control = control, table = table)),
    error = function(e) {
      stop(sprintf("nlmixr2 could not evaluate the fitted Model: %s", without_numbers(conditionMessage(e))), call. = FALSE)
    }
  )
}

# The VPC's simulated observations: one row per simulation and observation
# record, censored at the LLOQ when the fit censored records.
simulate_observations <- function(fit, vpc, records, lloq) {
  sim <- suppressMessages(nlmixr2est::vpcSim(fit, n = vpc$simulations, seed = vpc$seed))
  if (nrow(sim) != records * vpc$simulations) {
    stop("The VPC simulation did not give one value per observation and simulation.", call. = FALSE)
  }
  value <- if (is.null(lloq)) sim$sim else pmax(sim$sim, lloq)
  data.frame(sim = sim$sim.id, time = sim$time, value = value)
}

# Time bins: the given breaks; else the given number of bins of about equal
# counts; else one bin per sampling time when there are at most 12, and 8 bins
# of about equal counts otherwise. Returned as the breaks, lowest first.
time_bins <- function(times, vpc) {
  if (length(vpc$breaks) > 0L) {
    breaks <- sort(unique(as.numeric(vpc$breaks)))
    return(unique(c(min(times, breaks[1]), breaks, max(times, breaks[length(breaks)]))))
  }
  distinct <- sort(unique(times))
  if (is.null(vpc$bins) && length(distinct) <= 12L) {
    if (length(distinct) == 1L) return(rep(distinct, 2))
    middles <- (distinct[-1] + distinct[-length(distinct)]) / 2
    return(c(distinct[1], middles, distinct[length(distinct)]))
  }
  count <- vpc$bins %||% 8L
  unique(stats::quantile(times, seq(0, 1, length.out = count + 1L), names = FALSE, type = 7))
}

# The breaks with bins of fewer than `minimum_bin` values merged into their
# smaller neighbour, the sparsest bin first, until none is left or one bin is.
merge_sparse <- function(breaks, values) {
  repeat {
    counts <- tabulate(bin_of(values, breaks), nbins = length(breaks) - 1L)
    sparse <- which(counts < minimum_bin)
    if (length(sparse) == 0L || length(counts) <= 1L) return(breaks)
    k <- sparse[which.min(counts[sparse])]
    left <- if (k > 1L) counts[k - 1L] else Inf
    right <- if (k < length(counts)) counts[k + 1L] else Inf
    # Removing break k joins bin k to the one before it; break k + 1, to the one after.
    breaks <- breaks[-(if (left <= right) k else k + 1L)]
  }
}

bin_of <- function(values, breaks) {
  findInterval(values, breaks, rightmost.closed = TRUE, all.inside = TRUE)
}

# Per time bin: the observations' percentiles, the simulated percentiles'
# medians and confidence intervals, the prediction interval of the simulated
# observations, and, when the fit censored records, the share below the LLOQ
# of the observations and of the simulated observations. Censored
# observations count at the LLOQ, as the simulated ones below it do.
vpc_table <- function(records, simulated, breaks, lloq) {
  record_bin <- bin_of(records$TIME, breaks)
  simulated_bin <- bin_of(simulated$time, breaks)
  rows <- lapply(seq_len(length(breaks) - 1L), function(k) {
    values <- records$DV[record_bin == k]
    if (length(values) == 0L) return(NULL)
    in_bin <- simulated[simulated_bin == k, , drop = FALSE]
    per_sim <- vapply(
      split(in_bin$value, in_bin$sim),
      function(v) stats::quantile(v, vpc_percentiles / 100, names = FALSE, type = 7),
      numeric(length(vpc_percentiles))
    )
    per_sim <- matrix(per_sim, nrow = length(vpc_percentiles))
    interval <- stats::quantile(in_bin$value, vpc_interval, names = FALSE, type = 7)
    list(
      lower = breaks[k], upper = breaks[k + 1L],
      time = stats::median(records$TIME[record_bin == k]),
      observations = length(values),
      outside = mean(values < interval[1] | values > interval[2]),
      belowLloq = if (is.null(lloq)) NULL else list(
        observed = mean(records$censored[record_bin == k]),
        simulated = mean(in_bin$value <= lloq)
      ),
      interval = interval,
      observed = stats::quantile(values, vpc_percentiles / 100, names = FALSE, type = 7),
      simulated = lapply(seq_along(vpc_percentiles), function(i) {
        c(
          stats::quantile(per_sim[i, ], vpc_confidence[1], names = FALSE),
          stats::median(per_sim[i, ]),
          stats::quantile(per_sim[i, ], vpc_confidence[2], names = FALSE)
        )
      })
    )
  })
  Filter(Negate(is.null), rows)
}

# What the Agent sees of the VPC: per bin, its time range and count, the share
# of observations outside the prediction interval, whether each observed
# percentile lies within its simulated confidence interval and, when records
# were censored, the shares below the LLOQ; no observed value.
vpc_summary <- function(bins, vpc, lloq) {
  observations <- sum(vapply(bins, `[[`, 0, "observations"))
  outside <- sum(vapply(bins, function(b) b$outside * b$observations, 0))
  list(
    simulations = vpc$simulations,
    seed = vpc$seed,
    predictionInterval = 100 * diff(vpc_interval),
    confidenceInterval = 100 * diff(vpc_confidence),
    censoredAtLloq = !is.null(lloq),
    outside = if (observations > 0) outside / observations else NULL,
    bins = lapply(bins, function(b) list(
      lower = b$lower, upper = b$upper, observations = b$observations, outside = b$outside,
      belowLloq = b$belowLloq,
      percentiles = lapply(seq_along(vpc_percentiles), function(i) list(
        percentile = vpc_percentiles[[i]],
        withinConfidenceInterval = b$observed[[i]] >= b$simulated[[i]][1] && b$observed[[i]] <= b$simulated[[i]][3]
      ))
    ))
  )
}

# CWRES: their mean and SD, the share beyond ±2, and the trend against time
# (in the VPC's time bins) and against the population prediction (in up to 6
# bins of about equal counts, lowest first): a straight line's slope and its
# p-value, and each bin's mean with a one-way analysis of variance across
# bins, which also finds trends that are not straight.
residual_summary <- function(observed, time_breaks) {
  cwres <- observed$CWRES
  usable <- is.finite(cwres)
  if (!any(usable)) return(NULL)
  observed <- observed[usable, , drop = FALSE]
  cwres <- cwres[usable]
  count <- max(1L, min(6L, length(cwres) %/% minimum_bin))
  prediction_breaks <- unique(stats::quantile(observed$PRED, seq(0, 1, length.out = count + 1L), names = FALSE))
  list(
    observations = length(cwres),
    mean = mean(cwres),
    sd = stats::sd(cwres),
    beyond2 = mean(abs(cwres) > 2),
    time = residual_trend(cwres, observed$TIME, time_breaks),
    # Bins of the population prediction are given in order, without their
    # ranges: the outer ones would be records' predictions.
    prediction = residual_trend(cwres, observed$PRED, prediction_breaks, ranges = FALSE)
  )
}

residual_trend <- function(cwres, x, breaks, ranges = TRUE) {
  line <- if (length(unique(x)) > 1L) summary(stats::lm(cwres ~ x))$coefficients else NULL
  breaks <- merge_sparse(breaks, x)
  bin <- bin_of(x, breaks)
  used <- sort(unique(bin))
  anova <- if (length(used) > 1L && length(cwres) > length(used)) {
    stats::anova(stats::lm(cwres ~ factor(bin)))[["Pr(>F)"]][1]
  } else NA_real_
  list(
    slope = if (is.null(line)) NULL else finite_or_null(line[2, 1]),
    slopePValue = if (is.null(line)) NULL else finite_or_null(line[2, 4]),
    binsPValue = finite_or_null(anova),
    bins = lapply(used, function(k) c(
      if (ranges) list(lower = breaks[k], upper = breaks[k + 1L]),
      list(observations = sum(bin == k), mean = mean(cwres[bin == k]))
    ))
  )
}

# NPDE tests as the npde package reports them: mean 0 (t-test), variance 1
# (two-sided chi-squared test), normality (Shapiro–Wilk, on the first 5000
# values when there are more), and a global p-value: three times the
# smallest, capped at 1 (Bonferroni).
npde_summary <- function(npde) {
  npde <- npde[is.finite(npde)]
  n <- length(npde)
  if (n < 3L) return(NULL)
  variance <- stats::var(npde)
  chi <- (n - 1) * variance
  p <- c(
    mean = stats::t.test(npde)$p.value,
    variance = min(1, 2 * min(stats::pchisq(chi, n - 1), stats::pchisq(chi, n - 1, lower.tail = FALSE))),
    normality = stats::shapiro.test(npde[seq_len(min(n, 5000L))])$p.value
  )
  list(
    observations = n,
    mean = mean(npde),
    variance = variance,
    meanPValue = p[["mean"]],
    variancePValue = p[["variance"]],
    normalityPValue = p[["normality"]],
    globalPValue = min(1, 3 * min(p))
  )
}

# The parameters with between-subject variability, by their \u03b7's name, with
# each subject's estimated \u03b7 (one value per subject).
random_effects_of <- function(fit, parameters) {
  table <- as.data.frame(fit)
  first <- !duplicated(table$ID)
  with_eta <- Filter(function(p) eta_name(p) %in% rownames(fit$omega), parameters)
  lapply(stats::setNames(with_eta, with_eta), function(p) table[[eta_name(p)]][first])
}

# \u03b7 and ε shrinkage as nlmixr2 reports them (SD-based, %), as fit-model does:
# 100 × (1 − SD of the \u03b7 estimates / ω), and 100 × (1 − SD of IWRES).
shrinkage_summary <- function(fit, random_effects) {
  shrink <- fit$shrink
  row <- "sd shrinkage (%)"
  of <- function(column) {
    if (is.null(shrink) || !(column %in% colnames(shrink))) NULL else finite_or_null(shrink[row, column])
  }
  list(
    eta = unname(lapply(names(random_effects), function(p) list(parameter = p, shrinkage = of(eta_name(p))))),
    epsilon = of("IWRES")
  )
}

# Bias and precision of predictions: the median and the median absolute value
# of 100 × (prediction − observation) / observation over observations above 0, in %.
prediction_error <- function(predicted, observed) {
  used <- is.finite(predicted) & is.finite(observed) & observed > 0
  if (!any(used)) return(NULL)
  error <- 100 * (predicted[used] - observed[used]) / observed[used]
  list(bias = stats::median(error), precision = stats::median(abs(error)))
}

plot_style <- list(blue = "#1f5fa8", orange = "#d9822b", grey = "#7f7f7f")

# The plots for the user, as list(name, title, svg).
diagnostic_plots <- function(table, observed, vpc_bins, random_effects, params) {
  units <- params$units
  axes <- list(
    time = sprintf("Time (%s)", units$time),
    concentration = sprintf("Concentration (%s)", units$concentration),
    pred = sprintf("PRED (%s)", units$concentration),
    ipred = sprintf("IPRED (%s)", units$concentration)
  )
  points <- function(x, y) list(x = x, y = y, colour = plot_style$blue, line = FALSE)
  plots <- list(
    list(
      name = "observed-vs-predicted", title = "Observed against predicted concentrations",
      svg = svg_plot(list(
        list(title = "Population predictions", xlab = axes$pred, ylab = axes$concentration,
             series = list(points(observed$PRED, observed$DV)), identity = TRUE),
        list(title = "Individual predictions", xlab = axes$ipred, ylab = axes$concentration,
             series = list(points(observed$IPRED, observed$DV)), identity = TRUE)
      ), note = "Each point is an observation; the line is observed = predicted.")
    ),
    list(
      name = "residuals", title = "Conditional weighted residuals",
      svg = svg_plot(list(
        residual_panel(observed$TIME, observed$CWRES, "CWRES against time", axes$time, points),
        residual_panel(observed$PRED, observed$CWRES, "CWRES against population prediction", axes$pred, points)
      ), note = "Dashed lines at \u00b12; a Model without misspecification scatters evenly around 0.")
    ),
    list(
      name = "random-effects", title = "Distributions of the random effects",
      svg = random_effects_plot(random_effects)
    ),
    list(
      name = "vpc", title = "Visual predictive check",
      svg = vpc_plot(observed, vpc_bins, params$vpc, axes)
    )
  )
  c(plots, individual_plots(table, axes))
}

residual_panel <- function(x, cwres, title, xlab, points) {
  used <- is.finite(cwres)
  list(
    title = title, xlab = xlab, ylab = "CWRES",
    series = list(points(x[used], cwres[used])),
    hlines = list(list(y = 0), list(y = -2, dashed = TRUE), list(y = 2, dashed = TRUE)),
    empty = "No CWRES"
  )
}

random_effects_plot <- function(random_effects) {
  panels <- lapply(names(random_effects), function(p) {
    values <- random_effects[[p]]
    breaks <- pretty(values, n = 10)
    counts <- tabulate(bin_of(values, breaks), nbins = length(breaks) - 1L)
    list(
      title = sprintf("\u03b7 of %s", p), xlab = sprintf("\u03b7 (%s)", p), ylab = "Subjects",
      rects = list(left = breaks[-length(breaks)], right = breaks[-1], top = counts, colour = plot_style$blue)
    )
  })
  if (length(panels) == 0L) {
    panels <- list(list(title = "Random effects", xlab = "\u03b7", ylab = "Subjects", series = list(),
                        empty = "The Model has no between-subject variability"))
  }
  svg_plot(panels, note = "Each subject's estimated random effect (\u03b7); one panel per parameter with variability.",
           columns = min(length(panels), 3L))
}

vpc_plot <- function(observed, bins, vpc, axes) {
  x <- vapply(bins, `[[`, 0, "time")
  band <- function(i, colour) list(
    x = x,
    lower = vapply(bins, function(b) b$simulated[[i]][1], 0),
    upper = vapply(bins, function(b) b$simulated[[i]][3], 0),
    colour = colour
  )
  line <- function(i, dashed = FALSE) list(
    x = x, y = vapply(bins, function(b) b$observed[[i]], 0), colour = "black", points = FALSE, dashed = dashed
  )
  values <- c(observed$DV, unlist(lapply(bins, function(b) unlist(b$simulated))))
  panel <- list(
    title = "Visual predictive check", xlab = axes$time, ylab = axes$concentration,
    log = length(values) > 0L && all(values > 0),
    bands = list(band(1, plot_style$blue), band(2, plot_style$orange), band(3, plot_style$blue)),
    series = list(
      list(x = observed$TIME, y = observed$DV, colour = plot_style$grey, line = FALSE),
      line(1, dashed = TRUE), line(2), line(3, dashed = TRUE)
    ),
    empty = "No observations"
  )
  svg_plot(list(panel), panel_width = 720, note = sprintf(
    "Lines: observed 5th, 50th and 95th percentiles; shaded: 95%% CIs of the simulated ones (%d simulations, seed %d).",
    as.integer(vpc$simulations), as.integer(vpc$seed)
  ))
}

# Each subject's observations with its individual (solid) and population
# (dashed) predictions, 12 subjects to a page.
individual_plots <- function(table, axes) {
  ids <- unique(table$ID)
  pages <- split(ids, ceiling(seq_along(ids) / subjects_per_page))
  lapply(seq_along(pages), function(page) {
    panels <- lapply(pages[[page]], function(id) {
      rows <- table[table$ID == id, , drop = FALSE]
      rows <- rows[order(rows$TIME), , drop = FALSE]
      list(
        title = sprintf("Subject %s", format(id, trim = TRUE)), xlab = axes$time, ylab = axes$concentration,
        series = list(
          list(x = rows$TIME, y = rows$PRED, colour = plot_style$orange, points = FALSE, dashed = TRUE),
          list(x = rows$TIME, y = rows$IPRED, colour = plot_style$blue, points = FALSE),
          list(x = rows$TIME, y = rows$DV, colour = "black", line = FALSE)
        )
      )
    })
    list(
      name = sprintf("individual-fits-%02d", page),
      title = sprintf("Individual fits, page %d of %d", page, length(pages)),
      svg = svg_plot(panels, panel_width = 320, height = 280, columns = 4L,
                     note = "Points: observations; solid: individual predictions; dashed: population predictions.")
    )
  })
}

# Each plot with its PNG as base64 when Node named it and rsvg is installed;
# png is NULL otherwise.
rasterise <- function(plots, names) {
  available <- requireNamespace("rsvg", quietly = TRUE)
  lapply(plots, function(plot) {
    png <- if (available && plot$name %in% names) {
      jsonlite::base64_enc(rsvg::rsvg_png(charToRaw(enc2utf8(plot$svg))))
    } else NULL
    c(plot, list(png = png))
  })
}
