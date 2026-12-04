# Numeric unit conversion. Node validates and names units (the TypeScript
# `units` module) and sends canonical symbols; every conversion of a value
# happens here, in R.

# Size of each canonical mass unit in grams and amount unit in moles.
unit_scales <- list(
  mass = c(pg = 1e-12, ng = 1e-9, ug = 1e-6, mg = 1e-3, g = 1, kg = 1e3),
  amount = c(pmol = 1e-12, nmol = 1e-9, umol = 1e-6, mmol = 1e-3, mol = 1)
)

# Convert values from one mass unit to another, or one amount unit to another.
convert_quantity <- function(values, from, to) {
  for (scale in unit_scales) {
    if (from %in% names(scale) && to %in% names(scale)) {
      return(values * (scale[[from]] / scale[[to]]))
    }
  }
  stop(sprintf("Cannot convert %s to %s.", from, to))
}
