# Non-compartmental analysis with PKNCA.
#
# params$data holds the Dataset's columns in the standard NONMEM-style layout
# (ID, TIME, DV, AMT, EVID, MDV), one JSON array per column. Observations are
# the rows with EVID 0 and MDV 0; doses are the rows with EVID 1.
#
# Returns one entry per subject with Cmax, Tmax and AUClast (linear trapezoidal
# rule over the interval from the first dose to the last measurable
# concentration). Values PKNCA cannot compute are null.
nca <- function(params) {
  data <- params$data
  required <- c("ID", "TIME", "DV", "AMT", "EVID", "MDV")
  missing <- setdiff(required, names(data))
  if (length(missing) > 0L) {
    stop(sprintf("nca: the Dataset lacks column(s) %s.", paste(missing, collapse = ", ")))
  }
  rows <- data.frame(
    ID = as.numeric(data$ID),
    TIME = as.numeric(data$TIME),
    DV = as.numeric(data$DV),
    AMT = as.numeric(data$AMT),
    EVID = as.numeric(data$EVID),
    MDV = as.numeric(data$MDV)
  )
  observations <- rows[rows$EVID == 0 & rows$MDV == 0, c("ID", "TIME", "DV")]
  doses <- rows[rows$EVID == 1, c("ID", "TIME", "AMT")]

  conc <- PKNCA::PKNCAconc(observations, DV ~ TIME | ID)
  dose <- PKNCA::PKNCAdose(doses, AMT ~ TIME | ID)
  intervals <- data.frame(start = 0, end = Inf, cmax = TRUE, tmax = TRUE, auclast = TRUE)
  nca_data <- PKNCA::PKNCAdata(conc, dose, intervals = intervals, options = list(auc.method = "linear"))
  results <- as.data.frame(PKNCA::pk.nca(nca_data))

  ids <- sort(unique(observations$ID))
  value_of <- function(id, parameter) {
    value <- results$PPORRES[results$ID == id & results$PPTESTCD == parameter]
    if (length(value) == 0L || is.na(value[1L])) NA_real_ else value[1L]
  }
  list(subjects = lapply(ids, function(id) {
    list(
      id = id,
      cmax = value_of(id, "cmax"),
      tmax = value_of(id, "tmax"),
      auclast = value_of(id, "auclast")
    )
  }))
}
