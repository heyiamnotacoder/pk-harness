# Every method Node can call, by name. Each takes the request's params (parsed
# JSON) and returns a value that serialises to the method's result.
engine_methods <- list(
  versions = function(params) engine_versions(),
  nca = function(params) nca(params),
  profile = function(params) profile(params),
  column_statistics = function(params) column_statistics(params),
  concentration_plots = function(params) concentration_plots(params),
  # The standalone R script that reproduces earlier calls (script.R).
  script = function(params) standalone_script(params)
)

engine_versions <- function() {
  packages <- c("pkharness", "PKNCA", "jsonlite")
  list(
    r = as.character(getRversion()),
    packages = stats::setNames(
      lapply(packages, function(p) as.character(utils::packageVersion(p))),
      packages
    )
  )
}
