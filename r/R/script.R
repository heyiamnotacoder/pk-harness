# Standalone R scripts that reproduce a Run without pk-harness (issue #10, D25).
#
# A script holds three things:
#   - the engine's own code, copied from this package's namespace as it is
#     loaded, so it is exactly the code that ran;
#   - each R call the Tool made: its method and its params as the very JSON
#     text Node sent, parsed the way serve() parses requests;
#   - code that writes the calls' results as JSON, the way serve() sends them.
# It needs R and the packages the engine imports (PKNCA, jsonlite), and
# nlmixr2est and rxode2 when it fits a Model; not pkharness and not pk-harness.

# The protocol, not a calculation: left out of scripts.
protocol_objects <- c("serve", "handle_request", "send", "protocol_objects", "standalone_script", "r_string")

#' The standalone script for a Run's R calls.
#'
#' @param params list(calls = list of list(method, params), header): `params`
#'   is each call's JSON text; `header` holds comment lines about the Run.
#' @noRd
standalone_script <- function(params) {
  calls <- params$calls
  if (length(calls) == 0L) stop("A standalone script needs at least one R call.")
  for (call in calls) {
    if (is.null(engine_methods[[call$method %||% ""]]) || call$method %in% c("versions", "script")) {
      stop(sprintf("Method '%s' cannot be reproduced in a standalone script.", call$method %||% ""))
    }
  }
  versions <- engine_versions()
  # Model fitting's packages are needed only by a script that fits.
  fits <- any(vapply(calls, function(call) isTRUE(call$method %in% c("fit_model", "fit_models")), TRUE))
  unused <- c("pkharness", if (!fits) fitting_packages)
  packages <- versions$packages[!(names(versions$packages) %in% unused)]
  expected <- paste(sprintf("%s = \"%s\"", names(packages), unlist(packages)), collapse = ", ")
  code <- utils::capture.output(
    dump(setdiff(ls(asNamespace("pkharness")), protocol_objects), file = stdout(), envir = asNamespace("pkharness"))
  )
  run_calls <- unlist(lapply(seq_along(calls), function(i) {
    c(
      sprintf("params_%d <- parse_json(%s) %%||%% list()", i, r_string(calls[[i]]$params)),
      sprintf("result_%d <- engine_methods[[\"%s\"]](params_%d)", i, calls[[i]]$method, i)
    )
  }))
  lines <- c(
    paste("#", params$header),
    "#",
    "# This script reproduces the Run's results without pk-harness. It needs R and",
    "# the R packages below; run it from any folder with",
    "#",
    "#   Rscript reproduce.R [results.json]",
    "#",
    "# It writes the results of the Run's R calls, in order, as a JSON array to",
    "# results.json (default: reproduced.json).",
    "#",
    sprintf("# Recorded with R %s, %s.", versions$r,
            paste(sprintf("%s %s", names(packages), unlist(packages)), collapse = ", ")),
    "",
    "local({",
    sprintf("  expected <- c(%s)", expected),
    "  for (package in names(expected)) {",
    "    if (!requireNamespace(package, quietly = TRUE)) stop(\"Install the R package \", package, \" first.\")",
    "    found <- as.character(utils::packageVersion(package))",
    "    if (found != expected[[package]]) {",
    "      warning(package, \" \", found, \" is installed; the Run used \", expected[[package]], \". Results may differ.\")",
    "    }",
    "  }",
    "})",
    "",
    sprintf("# ---- The pkharness R engine %s, as it ran ----", versions$packages$pkharness),
    "#",
    "# The code below is copied from the pkharness R package. Copyright (C)",
    "# pk-harness contributors. It is free software: you can redistribute it",
    "# and/or modify it under the terms of the GNU General Public License,",
    "# version 3, as published by the Free Software Foundation. It is",
    "# distributed WITHOUT ANY WARRANTY. See <https://www.gnu.org/licenses/gpl-3.0>.",
    "",
    code,
    "",
    "# ---- The Run's R calls ----",
    "",
    run_calls,
    "",
    sprintf("results <- list(%s)", paste(sprintf("result_%d", seq_along(calls)), collapse = ", ")),
    "output <- commandArgs(trailingOnly = TRUE)[1]",
    "if (is.na(output)) output <- \"reproduced.json\"",
    "writeLines(json_text(results), output)",
    "message(\"Wrote \", output)"
  )
  paste0(paste(lines, collapse = "\n"), "\n")
}

# An R raw string literal holding `text` unchanged, whatever it contains.
r_string <- function(text) {
  dashes <- ""
  while (grepl(paste0(")", dashes, "\""), text, fixed = TRUE)) dashes <- paste0(dashes, "-")
  paste0("r\"", dashes, "(", text, ")", dashes, "\"")
}
