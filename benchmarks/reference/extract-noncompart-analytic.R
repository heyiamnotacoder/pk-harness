# Writes noncompart-blq-extravascular-linear.csv: a column subset of the
# analytic (Tier A, closed-form) reference for NonCompart's BLQ fixture, bundled
# with the NonCompart R package (CRAN, version 0.8.5,
# inst/OQ/Reference_Analytic_BLQ_Extravascular_Linear.csv; the fixture is
# .oqFixtureBLQ in R/OQNCA.R). Values are copied unchanged; only the columns
# pk-harness compares are kept. See README.md.
#
# Run from this folder with the unpacked NonCompart source:
# Rscript extract-noncompart-analytic.R /path/to/NonCompart
args <- commandArgs(trailingOnly = TRUE)
table <- utils::read.csv(
  file.path(args[1], "inst", "OQ", "Reference_Analytic_BLQ_Extravascular_Linear.csv"),
  check.names = FALSE, colClasses = "character"
)
columns <- c(
  "Subject", "Cmax", "Tmax", "No_points_lambda_z", "Lambda_z_lower", "Lambda_z_upper",
  "Rsq_adjusted", "Lambda_z", "HL_Lambda_z", "Clast", "Tlast", "AUClast", "AUCINF_obs",
  "AUC_.Extrap_obs", "Cl_F_obs", "Vz_F_obs"
)
utils::write.csv(
  table[, columns], "noncompart-blq-extravascular-linear.csv",
  row.names = FALSE, quote = FALSE
)
