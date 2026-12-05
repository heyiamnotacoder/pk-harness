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
      mean = plot_mean(quantified(rows), params$units),
      individual = plot_individuals(quantified(rows), params$units)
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

axis_labels <- function(units) {
  list(
    x = sprintf("Time (%s)", units$time),
    y = sprintf("Concentration (%s)", units$concentration)
  )
}

# The same panel on linear and on logarithmic concentrations, where only
# concentrations above 0 can be shown.
linear_and_log <- function(title, labels, panel) {
  lapply(c(FALSE, TRUE), function(log_scale) {
    c(
      list(
        title = if (log_scale) paste(title, "(log scale)") else title,
        xlab = labels$x, ylab = labels$y, log = log_scale,
        empty = "No concentrations to show"
      ),
      panel(log_scale)
    )
  })
}

MEAN_COLOUR <- "#1f4e79"

plot_mean <- function(observations, units) {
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
  panels <- linear_and_log("Mean concentration", axis_labels(units), function(log_scale) {
    shown <- if (log_scale) by_time[by_time$mean > 0, ] else by_time
    if (nrow(shown) == 0L) return(list(series = list()))
    with_sd <- shown[!is.na(shown$sd) & shown$sd > 0, ]
    lower <- with_sd$mean - with_sd$sd
    # On a log axis a bar cannot reach 0 or below: it stops at half the lowest mean.
    if (log_scale) lower <- pmax(lower, min(shown$mean) / 2)
    list(
      series = list(list(x = shown$TIME, y = shown$mean, colour = MEAN_COLOUR)),
      bars = if (nrow(with_sd) > 0L) {
        list(x = with_sd$TIME, lower = lower, upper = with_sd$mean + with_sd$sd, colour = MEAN_COLOUR)
      }
    )
  })
  svg_plot(
    panels,
    "Arithmetic mean of the quantified concentrations at each sampling time, with bars of one SD; BLQ records left out."
  )
}

plot_individuals <- function(observations, units) {
  ids <- unique(observations$ID)
  colours <- if (length(ids) > 0L) grDevices::hcl.colors(length(ids), "Dark 3") else character(0)
  panels <- linear_and_log("Individual concentrations", axis_labels(units), function(log_scale) {
    shown <- if (log_scale) observations[observations$DV > 0, ] else observations
    series <- lapply(seq_along(ids), function(k) {
      subject <- shown[shown$ID == ids[k], ]
      if (nrow(subject) > 0L) list(x = subject$TIME, y = subject$DV, colour = colours[k])
    })
    list(series = Filter(Negate(is.null), series))
  })
  svg_plot(
    panels,
    sprintf("Each line is one subject (%d subjects); BLQ records left out.", length(ids))
  )
}

# The pre-import Profile's statistics: summarise_values (nca.R) over each array
# of `params$columns`. pk-harness chooses the arrays: number columns of the
# original file that are not suspected to hold Identifiers, BLQ markers left out.
column_statistics <- function(params) {
  lapply(params$columns, function(values) summarise_values(as_numbers(values)))
}
