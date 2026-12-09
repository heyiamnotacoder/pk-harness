# Every method Node can call, by name. Each takes the request's params (parsed
# JSON) and returns a value that serialises to the method's result.
engine_methods <- list(
  versions = function(params) engine_versions(),
  nca = function(params) nca(params),
  profile = function(params) profile(params),
  column_statistics = function(params) column_statistics(params),
  concentration_plots = function(params) concentration_plots(params),
  fit_model = function(params) fit_model(params),
  fit_models = function(params) fit_models(params),
  check_custom_model = function(params) check_custom_model(params),
  fit_custom_model = function(params) fit_custom_model(params),
  diagnose_model = function(params) diagnose_model(params),
  compare_models = function(params) compare_models(params),
  likelihood_ratio_tests = function(params) likelihood_ratio_tests(params),
  simulate_regimen = function(params) simulate_regimen(params),
  simulation_plots = function(params) simulation_plots(params),
  reproduce_published_model = function(params) reproduce_published_model(params),
  individualize_dose = function(params) individualize_dose(params),
  patient_extrapolation = function(params) patient_extrapolation(params),
  # The standalone R script that reproduces earlier calls (script.R).
  script = function(params) standalone_script(params)
)

# The packages the engine's methods use, reported with their versions and
# loaded ahead of the first request by a warm engine (serve.R).
engine_packages <- c("pkharness", "PKNCA", "jsonlite")

# The packages are reported with Model fitting's (fit.R) where they are
# installed, so that a fit's Run names them; fitting loads them on first use.
engine_versions <- function() {
  installed <- fitting_packages[nzchar(vapply(fitting_packages, function(p) system.file(package = p), ""))]
  packages <- c(engine_packages, installed)
  list(
    r = as.character(getRversion()),
    packages = stats::setNames(
      lapply(packages, function(p) as.character(utils::packageVersion(p))),
      packages
    )
  )
}
