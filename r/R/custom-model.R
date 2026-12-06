# Custom Models (D16, ADR-0007): the text of an nlmixr2 model function, parsed
# and checked, never run as R code.
#
# The text is parsed with parse(), which builds a syntax tree and runs
# nothing. Every node of the tree is checked against the allow-list below:
# the function() wrapper with one ini() and one model() block, assignments,
# arithmetic, comparison, if/else, the mathematical functions listed, d/dt(),
# initial conditions and compartment properties, ~ for random effects and
# residual error, c() for bounds and variance blocks, fix(), a string only as
# the argument of label(), the residual-error functions, numbers, and names of
# parameters, random effects, states, the model's own variables and Dataset
# columns. Anything else is refused with its line and the reason. Only a tree
# that passed is made into a function, from the tree itself, for nlmixr2.
#
# The allow-list must never let the text call R beyond the model language:
# nlmixr2 evaluates ini() values in R, so they are numbers and arithmetic
# only, and rxode2 would call an unknown function in model() as an R
# function, so model() calls only the functions listed. Each addition is a
# reviewed change with a test (ADR-0007).

custom_language <- list(
  # Mathematical functions rxode2 compiles to C.
  math = c(
    "exp", "log", "log10", "log2", "log1p", "expm1", "sqrt", "abs",
    "sin", "cos", "tan", "asin", "acos", "atan", "atan2", "sinh", "cosh", "tanh",
    "gamma", "lgamma", "beta", "lbeta", "factorial", "lfactorial",
    "floor", "ceiling", "round", "max", "min", "expit", "logit", "probit", "probitInv"
  ),
  # Operators: arithmetic, comparison, logic and parentheses.
  operators = c("+", "-", "*", "/", "^", "==", "!=", "<", ">", "<=", ">=", "&", "&&", "|", "||", "!", "("),
  # Model solutions rxode2 provides: linCmt() for linear compartment models,
  # transit(n, mtt[, bio]) for a chain of transit compartments.
  solutions = c("linCmt", "transit"),
  # Properties of a compartment, assigned as property(state) <- value.
  properties = c("alag", "lag", "f", "F", "rate", "dur"),
  # nlmixr2's residual-error functions, used on the right of ~ in model().
  residual = c("add", "prop", "propT", "pow", "powT", "lnorm", "logitNorm", "probitNorm", "boxCox", "yeoJohnson", "combined1", "combined2"),
  # Fixing an initial value, in ini().
  fix = c("fix", "fixed", "FIX", "FIXED"),
  # Names rxode2 defines in every model: time, time after dose and so on.
  builtins = c("t", "time", "tad", "tafd", "podo", "tlast", "dosenum", "pi")
)

# Operators reached into R objects or packages: refused from the source tokens,
# where their line is exact, and skipped in the tree.
custom_token_refusals <- list(
  NS_GET = "`::` reaches into an R package; a Custom Model may only use nlmixr2's model language.",
  NS_GET_INT = "`:::` reaches into an R package; a Custom Model may only use nlmixr2's model language.",
  "'$'" = "`$` takes a part of an R object, which nlmixr2's model language does not need.",
  "'@'" = "`@` takes a slot of an R object, which nlmixr2's model language does not need."
)

# A syntax error from parse(), as a refusal with its line.
syntax_refusal <- function(error) {
  message <- conditionMessage(error)
  found <- regmatches(message, regexec("^<text>:([0-9]+):[0-9]+: ([^\n]*)", message))[[1]]
  if (length(found) == 3L) {
    return(list(line = as.integer(found[[2]]), reason = sprintf("This is not valid R syntax: %s.", found[[3]])))
  }
  list(line = 1L, reason = "This is not valid R syntax.")
}

#' Check a Custom Model's text against the allow-list, without running it.
#'
#' @param code The text of an nlmixr2 model function.
#' @param columns The Dataset's covariate columns, which the model may name.
#' @return list(refusals = list of list(line, reason), sorted by line; and when
#'   there are none: body, the function body as a checked tree without source
#'   references; columns, the Dataset columns it names; individual, the model
#'   variables computed from a random effect; properties, the compartment
#'   properties it assigns).
#' @noRd
inspect_custom_model <- function(code, columns) {
  exprs <- tryCatch(parse(text = code, keep.source = TRUE), error = function(e) e)
  if (inherits(exprs, "error")) return(list(refusals = list(syntax_refusal(exprs))))
  tokens <- utils::getParseData(exprs, includeText = TRUE)
  refusals <- list()
  refuse <- function(line, reason) refusals[[length(refusals) + 1L]] <<- list(line = as.integer(line), reason = reason)

  for (type in names(custom_token_refusals)) {
    for (line in tokens$line1[tokens$token == type]) refuse(line, custom_token_refusals[[type]])
  }
  quoted <- tokens$token %in% c("SYMBOL", "SYMBOL_FUNCTION_CALL", "SYMBOL_SUB", "SYMBOL_FORMALS", "SYMBOL_PACKAGE", "SLOT") &
    startsWith(tokens$text, "`")
  for (line in tokens$line1[quoted]) refuse(line, "Backticks (`) are not allowed: write names without them.")

  # The exact line of a token within a statement that spans lines.
  locate <- function(span, token, text) {
    rows <- tokens$token %in% token & tokens$line1 >= span[[1]] & tokens$line1 <= span[[2]]
    if (!is.null(text)) rows <- rows & tokens$text == text
    if (any(rows)) tokens$line1[rows][[1]] else span[[1]]
  }
  # The span (first and last line) of each statement of a { block.
  spans <- function(block) {
    lapply(attr(block, "srcref")[-1L], function(ref) c(ref[[1]], ref[[3]]))
  }

  wrapper <- "A Custom Model is one function: function() { ini({ ... }); model({ ... }) }."
  if (length(exprs) != 1L) {
    refuse(if (length(exprs) == 0L) 1L else attr(exprs, "srcref")[[min(2L, length(exprs))]][[1]], wrapper)
    return(list(refusals = sort_refusals(refusals)))
  }
  fn <- exprs[[1]]
  first <- attr(exprs, "srcref")[[1]][[1]]
  body <- if (is.call(fn) && identical(fn[[1]], as.name("function"))) fn[[3]] else NULL
  if (is.null(body) || length(fn[[2]]) > 0L || !is.call(body) || !identical(body[[1]], as.name("{"))) {
    refuse(first, wrapper)
    return(list(refusals = sort_refusals(refusals)))
  }

  # The blocks: ini() then model(), each once, each with one { } argument.
  before <- length(refusals)
  blocks <- list()
  body_spans <- spans(body)
  for (i in seq_along(body)[-1L]) {
    statement <- body[[i]]
    span <- body_spans[[i - 1L]]
    name <- if (is.call(statement) && is.name(statement[[1]])) as.character(statement[[1]]) else ""
    if (!(name %in% c("ini", "model")) || length(statement) != 2L || !is.null(names(statement)) ||
          !is.call(statement[[2]]) || !identical(statement[[2]][[1]], as.name("{"))) {
      refuse(span[[1]], "The function holds only an ini({ ... }) block and a model({ ... }) block.")
    } else if (!is.null(blocks[[name]])) {
      refuse(span[[1]], sprintf("The function has a second %s() block.", name))
    } else if (name == "ini" && !is.null(blocks$model)) {
      refuse(span[[1]], "ini() comes before model().")
    } else {
      blocks[[name]] <- statement[[2]]
    }
  }
  for (name in c("ini", "model")) {
    if (is.null(blocks[[name]])) refuse(first, sprintf("The function has no %s() block.", name))
  }
  if (length(refusals) > before) return(list(refusals = sort_refusals(refusals)))

  # Names the model block may use, gathered before checking it: parameters
  # and random effects from ini(), and the model's states and variables.
  thetas <- character(0)
  etas <- character(0)
  for (statement in as.list(blocks$ini)[-1L]) {
    if (is_call_to(statement, c("<-", "=")) && is.name(statement[[2]])) thetas <- c(thetas, as.character(statement[[2]]))
    if (is_call_to(statement, "~")) etas <- c(etas, summed_names(statement[[2]]))
  }
  states <- character(0)
  variables <- character(0)
  gather <- function(statement) {
    if (is_call_to(statement, "if")) {
      for (branch in as.list(statement)[-(1:2)]) {
        if (is_call_to(branch, "{")) for (s in as.list(branch)[-1L]) gather(s) else gather(branch)
      }
    } else if (is_call_to(statement, c("<-", "="))) {
      target <- statement[[2]]
      if (is.name(target)) variables <<- c(variables, as.character(target))
      if (is_derivative(target)) states <<- c(states, as.character(target[[3]][[2]]))
    }
  }
  for (statement in as.list(blocks$model)[-1L]) gather(statement)
  known <- unique(c(thetas, etas, states, variables, columns, custom_language$builtins))
  used_columns <- character(0)
  individual <- character(0)
  properties <- character(0)

  string_refusal <- "A string is allowed only as the text of label() in ini()."
  # A call to a function or operator outside the allow-list.
  refuse_call <- function(e, span) {
    name <- as.character(e[[1]])
    if (make.names(name) == name) {
      refuse(locate(span, "SYMBOL_FUNCTION_CALL", name), sprintf("%s() is not a function a Custom Model may call.", name))
    } else {
      refuse(span[[1]], sprintf("`%s` is not part of the model language a Custom Model may use.", name))
    }
  }

  # A number: a numeric constant, Inf or pi, with arithmetic and the
  # mathematical functions (what nlmixr2 evaluates in R for ini()).
  numeric_expression <- function(e, span) {
    if (is.numeric(e) && length(e) == 1L) return(TRUE)
    if (is.name(e) && as.character(e) %in% c("Inf", "pi")) return(TRUE)
    if (is.call(e) && is.name(e[[1]]) && is.null(names(e))) {
      name <- as.character(e[[1]])
      if (name %in% c("+", "-", "*", "/", "^", "(", custom_language$math)) {
        return(all(vapply(as.list(e)[-1L], numeric_expression, TRUE, span = span)))
      }
    }
    if (is.character(e)) {
      refuse(locate(span, "STR_CONST", NULL), string_refusal)
    } else if (is.call(e) && is.name(e[[1]]) && !skipped(e)) {
      refuse_call(e, span)
    } else if (!skipped(e)) {
      refuse(span[[1]], "An initial value is a number, or arithmetic on numbers.")
    }
    FALSE
  }
  # An initial value: a number, c(lower, value[, upper]) or a variance block,
  # either inside fix().
  initial_value <- function(e, span) {
    if (is_call_to(e, custom_language$fix) && length(e) == 2L && is.null(names(e))) e <- e[[2]]
    if (is_call_to(e, "c") && is.null(names(e)) && length(e) >= 2L) {
      for (value in as.list(e)[-1L]) numeric_expression(value, span)
    } else {
      numeric_expression(e, span)
    }
  }

  ini_statement <- function(s, span) {
    if (is_call_to(s, "label")) {
      if (length(s) != 2L || !is.character(s[[2]]) || length(s[[2]]) != 1L || !is.null(names(s))) {
        refuse(span[[1]], "label() takes one string, the label of the parameter before it.")
      }
    } else if (is_call_to(s, c("<-", "="))) {
      if (!is.name(s[[2]])) {
        refuse(span[[1]], "An ini() assignment gives one parameter its initial value: name <- value.")
      } else {
        initial_value(s[[3]], span)
      }
    } else if (is_call_to(s, "~") && length(s) == 3L) {
      if (length(summed_names(s[[2]])) == 0L) {
        refuse(span[[1]], "On the left of ~ in ini() are random effects: eta.cl ~ 0.1, or eta.cl + eta.v ~ c(...).")
      } else {
        initial_value(s[[3]], span)
      }
    } else {
      refuse(span[[1]], "An ini() line gives an initial value (name <- value), a variance (eta ~ value) or a label(\"...\").")
    }
  }

  # A value in model(): numbers, names the model knows, the operators, and
  # the functions of the allow-list.
  model_expression <- function(e, span) {
    if (is.numeric(e) && length(e) == 1L) return(invisible())
    if (is.character(e)) {
      refuse(locate(span, "STR_CONST", NULL), string_refusal)
      return(invisible())
    }
    if (is.name(e)) {
      name <- as.character(e)
      if (name %in% columns && !(name %in% c(thetas, etas, states, variables))) used_columns <<- c(used_columns, name)
      if (!(name %in% known)) {
        refuse(locate(span, "SYMBOL", name), sprintf(
          "%s is not a parameter, random effect, state or variable of the model, or a covariate column of the Dataset.",
          name
        ))
      }
      return(invisible())
    }
    if (!is.call(e)) {
      refuse(span[[1]], "Only numbers, names and calls are allowed in model().")
      return(invisible())
    }
    if (skipped(e)) return(invisible())
    if (!is.name(e[[1]])) {
      refuse(span[[1]], "Only a function named directly may be called.")
      return(invisible())
    }
    name <- as.character(e[[1]])
    allowed <- name %in% c(custom_language$operators, custom_language$math, custom_language$solutions)
    if (!allowed) {
      refuse_call(e, span)
      return(invisible())
    }
    if (!is.null(names(e))) {
      refuse(span[[1]], sprintf("Arguments of %s are given by position, not by name.", name))
      return(invisible())
    }
    for (argument in as.list(e)[-1L]) model_expression(argument, span)
  }

  # The left side of an assignment in model(): a variable, d/dt(state),
  # state(0) or property(state).
  model_target <- function(target, span) {
    if (is.name(target)) return(TRUE)
    if (is_derivative(target)) return(TRUE)
    if (is.call(target) && is.name(target[[1]]) && length(target) == 2L && is.null(names(target))) {
      head <- as.character(target[[1]])
      argument <- target[[2]]
      if (head %in% custom_language$properties && is.name(argument) && as.character(argument) %in% states) {
        properties <<- c(properties, head)
        return(TRUE)
      }
      if (head %in% states && is.numeric(argument) && identical(as.numeric(argument), 0)) return(TRUE)
    }
    if (!skipped(target)) {
      refuse(span[[1]], "On the left of <- in model() is a variable, d/dt(state), state(0) or a property such as alag(state).")
    }
    FALSE
  }

  residual_terms <- function(e, span) {
    if (is_call_to(e, "+") && length(e) == 3L) {
      residual_terms(e[[2]], span)
      residual_terms(e[[3]], span)
    } else if (is_call_to(e, custom_language$residual) && is.null(names(e))) {
      for (argument in as.list(e)[-1L]) {
        if (!(is.name(argument) || (is.numeric(argument) && length(argument) == 1L))) {
          refuse(span[[1]], "A residual-error function takes parameters or numbers.")
        } else {
          model_expression(argument, span)
        }
      }
    } else if (!skipped(e)) {
      refuse(span[[1]], sprintf(
        "On the right of ~ in model() are residual-error functions such as add(add.sd) + prop(prop.sd): %s.",
        paste(custom_language$residual, collapse = ", ")
      ))
    }
  }

  model_statement <- function(s, span) {
    if (is_call_to(s, c("<-", "=")) && length(s) == 3L) {
      if (model_target(s[[2]], span)) {
        model_expression(s[[3]], span)
        if (is.name(s[[2]]) && any(all.names(s[[3]]) %in% etas)) individual <<- c(individual, as.character(s[[2]]))
      }
    } else if (is_call_to(s, "~") && length(s) == 3L) {
      if (!is.name(s[[2]])) {
        refuse(span[[1]], "On the left of ~ in model() is the variable the observations are of, such as cp.")
      } else {
        model_expression(s[[2]], span)
        residual_terms(s[[3]], span)
      }
    } else if (is_call_to(s, "if")) {
      model_expression(s[[2]], span)
      for (branch in as.list(s)[-(1:2)]) {
        if (is_call_to(branch, "{")) {
          branch_spans <- spans(branch)
          for (i in seq_along(branch)[-1L]) {
            model_statement(branch[[i]], branch_spans[[i - 1L]] %||% span)
          }
        } else {
          model_statement(branch, span)
        }
      }
    } else if (!skipped(s)) {
      refuse(span[[1]], "A model() line assigns a value (name <- ..., d/dt(state) <- ..., state(0) <- ...), states the residual error with ~, or is an if/else.")
    }
  }

  ini_spans <- spans(blocks$ini)
  for (i in seq_along(blocks$ini)[-1L]) ini_statement(blocks$ini[[i]], ini_spans[[i - 1L]])
  model_spans <- spans(blocks$model)
  for (i in seq_along(blocks$model)[-1L]) model_statement(blocks$model[[i]], model_spans[[i - 1L]])

  if (length(refusals) > 0L) return(list(refusals = sort_refusals(refusals)))
  list(
    refusals = list(),
    body = without_source(body),
    columns = unique(used_columns),
    individual = unique(individual),
    properties = unique(properties)
  )
}

is_call_to <- function(e, names) is.call(e) && is.name(e[[1]]) && as.character(e[[1]]) %in% names

# d/dt(state)
is_derivative <- function(e) {
  is_call_to(e, "/") && length(e) == 3L && identical(e[[2]], as.name("d")) &&
    is_call_to(e[[3]], "dt") && length(e[[3]]) == 2L && is.name(e[[3]][[2]])
}

# The names of eta.a + eta.b + ...; empty if the expression is anything else.
summed_names <- function(e) {
  if (is.name(e)) return(as.character(e))
  if (is_call_to(e, "+") && length(e) == 3L) {
    left <- summed_names(e[[2]])
    right <- summed_names(e[[3]])
    if (length(left) > 0L && length(right) > 0L) return(c(left, right))
  }
  character(0)
}

# A node that the source tokens have already refused: ::, :::, $ and @.
skipped <- function(e) {
  operators <- c("::", ":::", "$", "@")
  is_call_to(e, operators) || (is.call(e) && is_call_to(e[[1]], operators))
}

sort_refusals <- function(refusals) {
  lines <- vapply(refusals, function(r) r$line, 0L)
  unique(refusals[order(lines)])
}

# A tree without its source references, rebuilt node by node.
without_source <- function(e) {
  if (!is.call(e)) return(e)
  as.call(lapply(as.list(e), without_source))
}

#' Check a Custom Model, for Node to refuse it before anything is fitted.
#'
#' @param params list(code, columns).
#' @noRd
check_custom_model <- function(params) {
  inspected <- inspect_custom_model(params$code, unlist(params$columns) %||% character(0))
  list(refusals = inspected$refusals, columns = as.list(inspected$columns %||% character(0)))
}

# The checked tree as a function for nlmixr2: made from the tree, never by
# evaluating the text.
custom_model_function <- function(body) {
  model <- function() NULL
  body(model) <- body
  environment(model) <- baseenv()
  model
}
