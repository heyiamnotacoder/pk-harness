# The JSON protocol between pk-harness (Node) and this package.
#
# Node starts `Rscript -e "pkharness::serve()"` and talks to it over stdin and
# stdout, one JSON object per line:
#
#   R -> Node, once at start:  {"ready": {"r": "4.4.1", "packages": {...}}}
#   Node -> R, per request:    {"id": 1, "method": "nca", "params": {...}}
#   R -> Node, per request:    {"id": 1, "result": ...}
#                          or  {"id": 1, "error": {"message": "..."}}
#
# Anything a method or a package prints is diverted to stderr, so stdout carries
# protocol lines only. The loop ends when stdin closes.

#' Serve pk-harness requests on stdin and stdout until stdin closes.
#'
#' @param input,output Connections to read requests from and write responses to.
#' @param warm Load the packages the methods use before answering "ready", so
#'   that the first request does not wait for them. pk-harness asks for this
#'   when it starts R in the background for a chat (D25).
#' @export
serve <- function(input = file("stdin"), output = stdout(), warm = FALSE) {
  if (!isOpen(input)) open(input, "r")
  if (isTRUE(warm)) for (package in engine_packages) loadNamespace(package)
  send(output, list(ready = engine_versions()))
  repeat {
    line <- readLines(input, n = 1L, warn = FALSE)
    if (length(line) == 0L) break
    if (!nzchar(trimws(line))) next
    send(output, handle_request(line))
  }
  invisible(NULL)
}

handle_request <- function(line) {
  request <- tryCatch(
    parse_json(line),
    error = function(e) NULL
  )
  if (!is.list(request) || is.null(request$id)) {
    return(list(id = NULL, error = list(message = "Malformed request: expected a JSON object with an id.")))
  }
  method <- engine_methods[[as.character(request$method %||% "")]]
  if (is.null(method)) {
    return(list(id = request$id, error = list(message = sprintf("Unknown method '%s'.", request$method %||% ""))))
  }
  outcome <- NULL
  printed <- utils::capture.output(
    outcome <- tryCatch(
      list(result = method(request$params %||% list())),
      error = function(e) list(error = list(message = conditionMessage(e)))
    )
  )
  if (length(printed) > 0L) writeLines(printed, con = stderr())
  c(list(id = request$id), outcome)
}

send <- function(output, message) {
  writeLines(json_text(message), con = output)
  flush(output)
}

# How JSON is read and written, here and in standalone scripts (script.R), so
# that a script parses a call's params and writes its result exactly as serve()
# did.
parse_json <- function(text) {
  jsonlite::fromJSON(text, simplifyVector = TRUE, simplifyDataFrame = FALSE, simplifyMatrix = FALSE)
}

json_text <- function(value) {
  jsonlite::toJSON(value, auto_unbox = TRUE, null = "null", na = "null", digits = NA)
}

`%||%` <- function(x, y) if (is.null(x)) y else x
