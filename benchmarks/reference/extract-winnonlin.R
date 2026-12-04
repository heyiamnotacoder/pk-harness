# Writes winnonlin-*.csv: a column subset of the Phoenix WinNonlin 6.4 NCA
# results bundled with the NonCompart R package (Kim, Han, Cho, Yoon and Bae,
# Transl Clin Pharmacol 26(1):10-15, 2018; CRAN, version 0.8.5,
# inst/OQ/Final_Parameters_Pivoted_*.csv). Values are copied unchanged; only
# the columns pk-harness compares are kept. See README.md.
#
# Run from this folder with the unpacked NonCompart source:
# Rscript extract-winnonlin.R /path/to/NonCompart
args <- commandArgs(trailingOnly = TRUE)
oq <- file.path(args[1], "inst", "OQ")
common <- c(
  "Subject", "Cmax", "Tmax", "No_points_lambda_z", "Lambda_z_lower", "Lambda_z_upper",
  "Rsq_adjusted", "Lambda_z", "HL_Lambda_z", "AUClast", "AUCINF_obs", "AUC_%Extrap_obs"
)
cases <- list(
  list(from = "Theoph_Linear", to = "theophylline-linear", extra = c("Cl_F_obs", "Vz_F_obs")),
  list(from = "Theoph_Log", to = "theophylline-log", extra = c("Cl_F_obs", "Vz_F_obs")),
  list(from = "Indometh_Linear", to = "indomethacin-linear", extra = c("C0", "Cl_obs", "Vz_obs")),
  list(from = "Indometh_Log", to = "indomethacin-log", extra = c("C0", "Cl_obs", "Vz_obs")),
  list(from = "Indometh_Linear_Infusion", to = "indomethacin-infusion-linear", extra = c("Cl_obs", "Vz_obs")),
  list(from = "Indometh_Log_Infusion", to = "indomethacin-infusion-log", extra = c("Cl_obs", "Vz_obs"))
)
for (case in cases) {
  table <- utils::read.csv(
    file.path(oq, sprintf("Final_Parameters_Pivoted_%s.csv", case$from)),
    check.names = FALSE, colClasses = "character"
  )
  utils::write.csv(
    table[, c(common, case$extra)], sprintf("winnonlin-%s.csv", case$to),
    row.names = FALSE, quote = FALSE
  )
}
