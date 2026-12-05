# The Dataset Profile's statistics, sampling times and concentration–time plots.
#
# params:
#   statistics  a list of numeric arrays, one per column the Profile summarises,
#               already holding only the values to describe (pk-harness chooses
#               the records: concentrations without BLQ records, doses over dose
#               records, covariates one value per subject).
#   records     the Dataset's ID, TIME, DV, EVID, MDV and BLQ columns, one JSON
#               array per column, in record order. BLQ may be empty when the
#               Dataset has no BLQ column. Observations are the rows with EVID 0
#               and MDV 0; doses are the rows with EVID 1.
#   units       {time, concentration}: unit symbols for the plots' axes.
#
# Returns, per entry of `statistics`, n, mean, SD, geometric mean, arithmetic
# and geometric CV%, median and range (summarise_values in nca.R); the range of
# the observations' times and of their times after the subject's latest dose
# before them (in record order, so a sample recorded before a dose at the same
# time belongs to the earlier dose); and two SVG plots as text: the mean
# concentration (with SD bars) at each sampling time, and every subject's
# concentrations, each on linear and logarithmic axes. BLQ records are left out
# of the plots.
profile <- function(params) {
  rows <- profile_rows(params$records)
  list(
    statistics = lapply(params$statistics, function(values) summarise_values(as_numbers(values))),
    samplingTimes = sampling_times(rows),
    plots = list(
      mean = draw_svg(function() plot_mean(quantified(rows), params$units)),
      individual = draw_svg(function() plot_individuals(quantified(rows), params$units))
    )
  )
}

# A JSON array as numbers, with null as NA.
as_numbers <- function(values) {
  as.numeric(vapply(values, function(v) if (is.null(v)) NA_real_ else as.numeric(v), numeric(1)))
}

profile_rows <- function(records) {
  columns <- c("ID", "TIME", "DV", "EVID", "MDV")
  missing <- setdiff(columns, names(records))
  if (length(missing) > 0L) {
    stop(sprintf("profile: the Dataset lacks column(s) %s.", paste(missing, collapse = ", ")))
  }
  rows <- as.data.frame(lapply(stats::setNames(columns, columns), function(c) as_numbers(records[[c]])))
  blq <- as_numbers(records$BLQ)
  rows$BLQ <- if (length(blq) == nrow(rows)) blq else rep(0, nrow(rows))
  rows
}

is_observation <- function(rows) rows$EVID == 0 & rows$MDV == 0

# Observations with a concentration above the limit of quantification.
quantified <- function(rows) {
  rows[is_observation(rows) & !is.na(rows$DV) & rows$BLQ != 1, c("ID", "TIME", "DV")]
}

sampling_times <- function(rows) {
  observed <- is_observation(rows)
  last_dose <- list()
  after <- rep(NA_real_, nrow(rows))
  for (i in seq_len(nrow(rows))) {
    id <- as.character(rows$ID[i])
    if (rows$EVID[i] == 1) {
      last_dose[[id]] <- rows$TIME[i]
    } else if (observed[i] && !is.null(last_dose[[id]])) {
      after[i] <- rows$TIME[i] - last_dose[[id]]
    }
  }
  list(time = value_range(rows$TIME[observed]), timeAfterDose = value_range(after[observed]))
}

value_range <- function(x) {
  x <- x[!is.na(x)]
  if (length(x) == 0L) return(list(min = NA_real_, max = NA_real_))
  list(min = min(x), max = max(x))
}

# Draw on an SVG device and return the SVG as text.
draw_svg <- function(draw, width = 10, height = 4.5) {
  if (!isTRUE(capabilities("cairo"))) {
    stop("This R cannot draw the Profile's plots: it was built without cairo support for SVG.")
  }
  file <- tempfile(fileext = ".svg")
  on.exit(unlink(file), add = TRUE)
  grDevices::svg(file, width = width, height = height)
  device <- grDevices::dev.cur()
  tryCatch(draw(), finally = grDevices::dev.off(device))
  paste(readLines(file, warn = FALSE), collapse = "\n")
}

axis_labels <- function(units) {
  list(
    x = sprintf("Time (%s)", units$time),
    y = sprintf("Concentration (%s)", units$concentration)
  )
}

# Two panels side by side, linear then logarithmic concentrations, with a note
# under both.
two_panels <- function(note, draw_panel) {
  old <- graphics::par(mfrow = c(1L, 2L), oma = c(1.5, 0, 0, 0))
  on.exit(graphics::par(old), add = TRUE)
  draw_panel(log_scale = FALSE)
  draw_panel(log_scale = TRUE)
  graphics::mtext(note, side = 1L, outer = TRUE, cex = 0.8, col = "grey30")
}

empty_panel <- function(title, labels) {
  graphics::plot.new()
  graphics::title(main = title, xlab = labels$x, ylab = labels$y)
  graphics::text(0.5, 0.5, "No concentrations to show", col = "grey40")
}

plot_mean <- function(observations, units) {
  labels <- axis_labels(units)
  by_time <- if (nrow(observations) == 0L) {
    data.frame(TIME = numeric(0), mean = numeric(0), sd = numeric(0))
  } else {
    groups <- split(observations$DV, observations$TIME)
    data.frame(
      TIME = as.numeric(names(groups)),
      mean = vapply(groups, mean, numeric(1)),
      sd = vapply(groups, function(x) if (length(x) >= 2L) stats::sd(x) else NA_real_, numeric(1))
    )
  }
  two_panels(
    "Arithmetic mean of the quantified concentrations at each sampling time, with bars of one SD; BLQ records left out.",
    function(log_scale) {
      title <- if (log_scale) "Mean concentration (log scale)" else "Mean concentration"
      shown <- if (log_scale) by_time[by_time$mean > 0, ] else by_time
      if (nrow(shown) == 0L) return(empty_panel(title, labels))
      upper <- shown$mean + ifelse(is.na(shown$sd), 0, shown$sd)
      lower <- shown$mean - ifelse(is.na(shown$sd), 0, shown$sd)
      if (log_scale) lower <- pmax(lower, min(shown$mean) / 2)
      graphics::plot(
        shown$TIME, shown$mean,
        type = "b", pch = 19, col = "#1f4e79",
        ylim = c(if (log_scale) min(lower) else min(0, lower), max(upper)),
        log = if (log_scale) "y" else "",
        main = title, xlab = labels$x, ylab = labels$y
      )
      bars <- !is.na(shown$sd) & shown$sd > 0
      if (any(bars)) {
        graphics::arrows(
          shown$TIME[bars], lower[bars], shown$TIME[bars], upper[bars],
          angle = 90, code = 3, length = 0.03, col = "#1f4e79"
        )
      }
    }
  )
}

plot_individuals <- function(observations, units) {
  labels <- axis_labels(units)
  ids <- unique(observations$ID)
  colours <- if (length(ids) > 0L) grDevices::hcl.colors(length(ids), "Dark 3") else character(0)
  two_panels(
    sprintf("Each line is one subject (%d subjects); BLQ records left out.", length(ids)),
    function(log_scale) {
      title <- if (log_scale) "Individual concentrations (log scale)" else "Individual concentrations"
      shown <- if (log_scale) observations[observations$DV > 0, ] else observations
      if (nrow(shown) == 0L) return(empty_panel(title, labels))
      graphics::plot(
        range(shown$TIME), range(if (log_scale) shown$DV else c(0, shown$DV)),
        type = "n", log = if (log_scale) "y" else "",
        main = title, xlab = labels$x, ylab = labels$y
      )
      for (k in seq_along(ids)) {
        subject <- shown[shown$ID == ids[k], ]
        if (nrow(subject) > 0L) {
          graphics::lines(subject$TIME, subject$DV, type = "b", pch = 19, cex = 0.6, col = colours[k])
        }
      }
    }
  )
}
