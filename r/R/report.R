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
