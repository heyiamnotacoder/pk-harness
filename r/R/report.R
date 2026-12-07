# Concentration–time plots for a report.
#
# params:
#   data     the Dataset's records as the `nca` method takes them (nca_rows in
#            nca.R): ID, TIME, DV, AMT, EVID and MDV, and BLQ and LLOQ when the
#            Dataset has BLQ records.
#   units    {time, concentration}: unit symbols for the axes.
#
# Returns the Dataset Profile's two plots (plot_individuals and plot_mean in
# profile.R, drawn by svg.R) as SVG text: `individual`, every subject's
# concentrations, and `mean`, the mean concentration at each sampling time with
# SD bars, each on linear and logarithmic axes. BLQ records are left out.
concentration_plots <- function(params) {
  observations <- quantified(nca_rows(params$data))
  list(
    individual = plot_individuals(observations, params$units),
    mean = plot_mean(observations, params$units)
  )
}

# A simulate-regimen Run's plots for its report.
#
# params:
#   bands     the Run's concentrations.csv as text: columns regimen, time, p5,
#             p25, p50, p75 and p95.
#   regimens  the Regimens' names, in the Run's order.
#   targets   the MIC targets: list(name, mic_unit, regimens), each Regimen's
#             list(mic, probability), MICs in the Run's order.
#   units     {time, concentration}: unit symbols for the axes.
#
# Returns `bands`, one panel per Regimen with the 5th–95th and 25th–75th
# percentile bands and the median line, and `pta`, one panel per MIC target
# with each Regimen's PTA against the MIC on a logarithmic MIC axis; `pta` is
# null when no target has MICs. Each Regimen has the same colour in both.
simulation_plots <- function(params) {
  regimens <- as.character(unlist(params$regimens))
  colours <- regimen_colours(length(regimens))
  list(
    bands = band_plot(
      utils::read.csv(text = params$bands, colClasses = c(regimen = "character")),
      regimens, colours, params$units
    ),
    pta = if (length(params$targets) > 0L) pta_plot(params$targets, regimens, colours) else NULL
  )
}

# One colour per Regimen, up to twelve: the plots' own blue and orange, then
# colours mostly from Paul Tol's bright and muted schemes, chosen to be told
# apart in print.
regimen_colours <- function(n) {
  c(
    "#1f5fa8", "#d9822b", "#228833", "#aa3377", "#66ccee", "#ccbb44",
    "#ee6677", "#4b0092", "#7f7f7f", "#117733", "#882255", "#000000"
  )[seq_len(n)]
}

band_plot <- function(bands, regimens, colours, units) {
  panels <- lapply(seq_along(regimens), function(k) {
    name <- regimens[[k]]
    colour <- colours[[k]]
    # Times where every percentile was computed (all of them, unless no subject could be solved).
    rows <- bands[bands$regimen == name & stats::complete.cases(bands), , drop = FALSE]
    rows <- rows[order(rows$time), , drop = FALSE]
    band <- function(lower, upper) list(x = rows$time, lower = lower, upper = upper, colour = colour)
    list(
      title = name,
      xlab = sprintf("Time (%s)", units$time),
      ylab = sprintf("Concentration (%s)", units$concentration),
      bands = list(band(rows$p5, rows$p95), band(rows$p25, rows$p75)),
      series = list(list(x = rows$time, y = rows$p50, colour = colour, points = FALSE)),
      empty = "No concentrations"
    )
  })
  columns <- min(length(panels), 3L)
  svg_plot(
    panels,
    note = "Median (line), 25th–75th and 5th–95th percentiles (shaded) of the simulated concentrations",
    columns = columns
  )
}

pta_plot <- function(targets, regimens, colours) {
  panels <- lapply(targets, function(target) {
    series <- lapply(seq_along(target$regimens), function(k) {
      entry <- target$regimens[[k]]
      list(
        x = as.numeric(unlist(entry$mic)), y = as.numeric(unlist(entry$probability)),
        colour = colours[[k]]
      )
    })
    list(
      title = target$name,
      xlab = sprintf("MIC (%s)", target$mic_unit),
      ylab = "Probability of target attainment",
      xlog = TRUE,
      series = series,
      # Lines at none and all of the subjects, so every panel shows the whole scale.
      hlines = list(list(y = 0, dashed = FALSE), list(y = 1, dashed = FALSE))
    )
  })
  svg_plot(
    panels,
    note = "Each Regimen's probability of target attainment at each MIC",
    columns = min(length(panels), 2L),
    legend = list(labels = regimens, colours = colours)
  )
}
