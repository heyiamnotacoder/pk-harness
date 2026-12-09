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

# Size of each canonical time, volume, length and area unit, in hours, litres,
# metres and square metres.
unit_sizes <- list(
  time = c(s = 1 / 3600, min = 1 / 60, h = 1, d = 24, wk = 168, y = 8766),
  volume = c(uL = 1e-6, mL = 1e-3, dL = 0.1, L = 1),
  length = c(mm = 1e-3, cm = 1e-2, m = 1),
  area = c(m2 = 1),
  mass = unit_scales$mass,
  amount = unit_scales$amount
)

# A canonical unit symbol's size and dimension: "L/h" is volume/time, "1/h"
# is 1/time and "mg/L" is mass/volume. Node sends only symbols it has parsed.
unit_size <- function(symbol) {
  base <- function(part) {
    if (part == "1") return(list(size = 1, dimension = "1"))
    for (dimension in names(unit_sizes)) {
      sizes <- unit_sizes[[dimension]]
      if (part %in% names(sizes)) return(list(size = sizes[[part]], dimension = dimension))
    }
    stop(sprintf("Unknown unit '%s'.", part))
  }
  parts <- strsplit(symbol, "/", fixed = TRUE)[[1]]
  if (length(parts) == 1L) return(base(parts[[1]]))
  if (length(parts) != 2L) stop(sprintf("Unknown unit '%s'.", symbol))
  top <- base(parts[[1]])
  bottom <- base(parts[[2]])
  list(size = top$size / bottom$size, dimension = paste0(top$dimension, "/", bottom$dimension))
}

# Convert values between two units of the same dimension, such as L/h to mL/min.
convert_unit <- function(values, from, to) {
  if (identical(from, to)) return(values)
  a <- unit_size(from)
  b <- unit_size(to)
  if (a$dimension != b$dimension) stop(sprintf("Cannot convert %s to %s.", from, to))
  values * (a$size / b$size)
}
