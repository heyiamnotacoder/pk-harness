# The numbers behind cases.json's explained differences: the transcribed
# Models' concentrations for the regimens the papers' figures show, which
# individualize-dose does not give (it judges doses at steady state, infused
# as the library's drug files say). Base R only; two-compartment infusions by
# the matrix exponential, from no drug.
#
#   Rscript benchmarks/dosing/figures.R
#
# Parameters are those of library/vancomycin/purwonugroho-2012.json and
# library/gentamicin/rosario-1998.json for the cases' patients.

expm <- function(a, t) {
  e <- eigen(a)
  Re(e$vectors %*% diag(exp(e$values * t)) %*% solve(e$vectors))
}

# Peak (end of infusion) and trough (end of interval) of the nth dose.
two_compartment <- function(cl, v1, q, v2, dose, infusion, interval, doses) {
  a <- matrix(c(-(cl + q) / v1, q / v1, q / v2, -q / v2), 2)
  amounts <- c(0, 0)
  for (k in seq_len(doses)) {
    rate <- c(dose / infusion, 0)
    e <- expm(a, infusion)
    amounts <- e %*% amounts + (e - diag(2)) %*% solve(a) %*% rate
    peak <- amounts[1] / v1
    amounts <- expm(a, interval - infusion) %*% amounts
  }
  c(peak = peak, trough = amounts[1] / v1)
}

show <- function(label, x) cat(sprintf("%-55s peak %5.1f  trough %5.2f mg/L\n", label, x[["peak"]], x[["trough"]]))

cat("Purwonugroho et al. 2012, Figure 6: 1 g every 12 h, 50 years old\n")
for (crcl in c(60, 80, 100)) {
  # CL = 0.044 x CRCL, V1 = 0.542 x AGE, Q = 6.95, V2 = 44.2.
  p <- list(cl = 0.044 * crcl, v1 = 0.542 * 50, q = 6.95, v2 = 44.2, dose = 1000, interval = 12)
  show(sprintf("%d mL/min, fifth dose over 1 h", crcl), do.call(two_compartment, c(p, infusion = 1, doses = 5)))
  show(sprintf("%d mL/min, steady state over 1 h", crcl), do.call(two_compartment, c(p, infusion = 1, doses = 200)))
  show(sprintf("%d mL/min, steady state over 1.67 h (library rule)", crcl), do.call(two_compartment, c(p, infusion = 1000 / 600, doses = 200)))
}

cat("\nRosario et al. 1998, Figure 2a and 2b: 480 mg (7 mg/kg is 490 mg), 50 years, 70 kg, 1.70 m, albumin 40 g/L\n")
bsa <- 0.007184 * 70^0.425 * 170^0.725 # Du Bois and Du Bois
v1 <- 8.59 * bsa * (40 / 34)^-0.39
for (case in list(c(crcl = 105, interval = 24), c(crcl = 25, interval = 48))) {
  # CL = 0.88 x (1 + 0.043 x CLCR), V1 = 8.59 x BSA x (ALB / 34)^-0.39, Q = 1.3, V2 = 9.79.
  p <- list(cl = 0.88 * (1 + 0.043 * case[["crcl"]]), v1 = v1, q = 1.3, v2 = 9.79, dose = 480, interval = case[["interval"]])
  for (infusion in c(1 / 6, 0.5, 1)) {
    show(
      sprintf("%d mL/min every %d h, steady state over %.2f h", case[["crcl"]], case[["interval"]], infusion),
      do.call(two_compartment, c(p, infusion = infusion, doses = 100))
    )
  }
}
