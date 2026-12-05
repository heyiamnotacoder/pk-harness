# Concentration–time plots for a report.
#
# params:
#   records  the Dataset's ID, TIME, DV, EVID, MDV and (when it has one) BLQ
#            columns, one JSON array per column, in record order. Observations
#            are the rows with EVID 0 and MDV 0.
#   units    {time, concentration}: unit symbols for the axes.
#
# Returns two SVG plots as text, each with a linear and a logarithmic panel:
# `individual`, every subject's concentrations joined by lines, and `mean`, the
# arithmetic mean concentration at each sampling time with bars of one SD.
# BLQ records are left out, and zeros are left out of the logarithmic panels.
concentration_plots <- function(params) {
  observations <- report_observations(params$records)
  labels <- list(
    x = sprintf("Time (%s)", params$units$time),
    y = sprintf("Concentration (%s)", params$units$concentration)
  )
  list(
    individual = report_svg(function() report_individuals(observations, labels)),
    mean = report_svg(function() report_mean(observations, labels))
  )
}

report_numbers <- function(values) {
  as.numeric(vapply(values, function(v) if (is.null(v)) NA_real_ else as.numeric(v), numeric(1)))
}

# Observations with a measured concentration, not BLQ.
report_observations <- function(records) {
  columns <- c("ID", "TIME", "DV", "EVID", "MDV")
  missing <- setdiff(columns, names(records))
  if (length(missing) > 0L) {
    stop(sprintf("concentration_plots: the Dataset lacks column(s) %s.", paste(missing, collapse = ", ")))
  }
  rows <- as.data.frame(lapply(stats::setNames(columns, columns), function(c) report_numbers(records[[c]])))
  blq <- report_numbers(records$BLQ)
  rows$BLQ <- if (length(blq) == nrow(rows)) blq else rep(0, nrow(rows))
  keep <- rows$EVID == 0 & rows$MDV == 0 & !is.na(rows$DV) & (is.na(rows$BLQ) | rows$BLQ != 1)
  rows[keep, c("ID", "TIME", "DV")]
}

# Draw on an SVG device and return the SVG as text.
report_svg <- function(draw, width = 10, height = 4.5) {
  if (!isTRUE(capabilities("cairo"))) {
    stop("This R cannot draw the report's plots: it was built without cairo support for SVG.")
  }
  file <- tempfile(fileext = ".svg")
  on.exit(unlink(file), add = TRUE)
  grDevices::svg(file, width = width, height = height)
  device <- grDevices::dev.cur()
  tryCatch(
    {
      old <- graphics::par(mfrow = c(1L, 2L))
      draw()
      graphics::par(old)
    },
    finally = grDevices::dev.off(device)
  )
  paste(readLines(file, warn = FALSE), collapse = "\n")
}

report_empty_panel <- function(title, labels) {
  graphics::plot.new()
  graphics::title(main = title, xlab = labels$x, ylab = labels$y)
  graphics::text(0.5, 0.5, "No concentrations to show", col = "grey40")
}

report_individuals <- function(observations, labels) {
  ids <- unique(observations$ID)
  colours <- if (length(ids) > 0L) grDevices::hcl.colors(length(ids), "Dark 3") else character(0)
  for (log_scale in c(FALSE, TRUE)) {
    title <- if (log_scale) "Individual concentrations (log scale)" else "Individual concentrations"
    shown <- if (log_scale) observations[observations$DV > 0, ] else observations
    if (nrow(shown) == 0L) {
      report_empty_panel(title, labels)
      next
    }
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
}

report_mean <- function(observations, labels) {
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
  for (log_scale in c(FALSE, TRUE)) {
    title <- if (log_scale) "Mean concentration (log scale)" else "Mean concentration"
    shown <- if (log_scale) by_time[by_time$mean > 0, ] else by_time
    if (nrow(shown) == 0L) {
      report_empty_panel(title, labels)
      next
    }
    spread <- ifelse(is.na(shown$sd), 0, shown$sd)
    upper <- shown$mean + spread
    lower <- shown$mean - spread
    if (log_scale) lower <- pmax(lower, min(shown$mean) / 2)
    graphics::plot(
      shown$TIME, shown$mean,
      type = "b", pch = 19, col = "#1f4e79",
      ylim = c(if (log_scale) min(lower) else min(0, lower), max(upper)),
      log = if (log_scale) "y" else "",
      main = title, xlab = labels$x, ylab = labels$y
    )
    bars <- spread > 0
    if (any(bars)) {
      graphics::arrows(
        shown$TIME[bars], lower[bars], shown$TIME[bars], upper[bars],
        angle = 90, code = 3, length = 0.03, col = "#1f4e79"
      )
    }
  }
}
