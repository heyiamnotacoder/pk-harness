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
  # The compartments linCmt() solves without d/dt(), whose properties (such
  # as alag(depot), which fit-model writes for an absorption lag) a model may
  # set: depot only when the model defines ka, as linCmt() has one only then.
  linCmt_compartments = c("depot", "central"),
  # nlmixr2's residual-error functions, used on the right of ~ in model().
  residual = c("add", "prop", "propT", "pow", "powT", "lnorm", "logitNorm", "probitNorm", "boxCox", "yeoJohnson", "combined1", "combined2"),
  # Fixing an initial value, in ini().
  fix = c("fix", "fixed", "FIX", "FIXED"),
  # Names rxode2 defines in every model: time, time after dose and so on.
  builtins = c("t", "time", "tad", "tafd", "podo", "tlast", "dosenum", "pi")
)

# Operators that reach into R objects or packages, with why each is refused.
custom_operator_refusals <- list(
  "::" = "`::` reaches into an R package; a Custom Model may only use nlmixr2's model language.",
  ":::" = "`:::` reaches into an R package; a Custom Model may only use nlmixr2's model language.",
  "$" = "`$` takes a part of an R object, which nlmixr2's model language does not need.",
  "@" = "`@` takes a slot of an R object, which nlmixr2's model language does not need."
)
# The parser's token for each, to find its exact line.
custom_operator_tokens <- c("::" = "NS_GET", ":::" = "NS_GET_INT", "$" = "'$'", "@" = "'@'")

custom_string_refusal <- "A string is allowed only as the text of label() in ini()."
custom_wrapper_refusal <- "A Custom Model is one function: function() { ini({ ... }); model({ ... }) }."

# A syntax error from parse(), as a refusal with its line.
syntax_refusal <- function(error) {
  message <- conditionMessage(error)
  found <- regmatches(message, regexec("^<text>:([0-9]+):[0-9]+: ([^\n]*)", message))[[1]]
  if (length(found) == 3L) {
    return(list(line = as.integer(found[[2]]), reason = sprintf("This is not valid R syntax: %s.", found[[3]])))
  }
  list(line = 1L, reason = "This is not valid R syntax.")
}

refusal <- function(line, reason) list(line = as.integer(line), reason = reason)

#' Check a Custom Model's text against the allow-list, without running it.
#'
#' The tree is checked so that every node is either one the allow-list
#' accepts or refused: nothing is skipped on the strength of another check.
#' The source tokens add what the tree cannot show: backticks, and strings
#' (the parser turns a string in a call's place, "exp"(x), into a name).
#'
#' @param code The text of an nlmixr2 model function.
#' @param columns The Dataset's covariate columns, which the model may name.
#' @return list(refusals = list of list(line, reason), sorted by line; and when
#'   there are none: body, the function body as a checked tree without source
#'   references; columns, the Dataset columns it names; individual, the model
#'   variables computed from parameters and random effects alone;
#'   properties, the compartment properties it assigns; doseCompartment, the
#'   first state it defines, which doses enter, or NULL without states).
#' @noRd
inspect_custom_model <- function(code, columns) {
  exprs <- tryCatch(parse(text = code, keep.source = TRUE), error = function(e) e)
  if (inherits(exprs, "error")) return(list(refusals = list(syntax_refusal(exprs))))
  tokens <- utils::getParseData(exprs, includeText = TRUE)
  refusals <- token_refusals(tokens)
  structure <- custom_blocks(exprs)
  if (length(structure$refusals) > 0L) return(list(refusals = sort_refusals(c(refusals, structure$refusals))))
  checked <- check_custom_blocks(structure$blocks, columns, tokens)
  refusals <- c(refusals, checked$refusals)
  if (length(refusals) > 0L) return(list(refusals = sort_refusals(refusals)))
  list(
    refusals = list(),
    body = without_source(structure$body),
    columns = checked$columns,
    individual = checked$individual,
    properties = checked$properties,
    doseCompartment = checked$doseCompartment
  )
}

# What the tree cannot show: backticks around a name, and a string anywhere
# but as the argument of label().
token_refusals <- function(tokens) {
  quoted <- tokens$token %in% c("SYMBOL", "SYMBOL_FUNCTION_CALL", "SYMBOL_SUB", "SYMBOL_FORMALS", "SYMBOL_PACKAGE", "SLOT") &
    startsWith(tokens$text, "`")
  backticks <- lapply(tokens$line1[quoted], refusal, reason = "Backticks (`) are not allowed: write names without them.")
  strings <- which(tokens$token == "STR_CONST")
  outside <- strings[!vapply(strings, in_label, TRUE, tokens = tokens)]
  c(backticks, lapply(tokens$line1[outside], refusal, reason = custom_string_refusal))
}

# Whether the string token at row `row` is the argument of a call to label():
# its expression's parent is a call whose first expression is the name label.
in_label <- function(row, tokens) {
  call <- tokens$parent[tokens$id == tokens$parent[[row]]]
  if (length(call) != 1L) return(FALSE)
  head <- tokens$id[tokens$parent == call & tokens$token == "expr"][1]
  !is.na(head) && any(tokens$parent == head & tokens$token == "SYMBOL_FUNCTION_CALL" & tokens$text == "label")
}

# The span (first and last line) of each statement of a { block.
statement_spans <- function(block) {
  lapply(attr(block, "srcref")[-1L], function(ref) c(ref[[1]], ref[[3]]))
}

# The function's ini() and model() blocks: one function(), with no
# arguments, holding ini({ ... }) then model({ ... }), each once.
custom_blocks <- function(exprs) {
  first <- if (length(exprs) == 0L) 1L else attr(exprs, "srcref")[[1]][[1]]
  if (length(exprs) != 1L) {
    line <- if (length(exprs) == 0L) 1L else attr(exprs, "srcref")[[min(2L, length(exprs))]][[1]]
    return(list(refusals = list(refusal(line, custom_wrapper_refusal))))
  }
  fn <- exprs[[1]]
  body <- if (is_call_to(fn, "function")) fn[[3]] else NULL
  if (is.null(body) || length(fn[[2]]) > 0L || !is_call_to(body, "{")) {
    return(list(refusals = list(refusal(first, custom_wrapper_refusal))))
  }
  refusals <- list()
  blocks <- list()
  spans <- statement_spans(body)
  for (i in seq_along(body)[-1L]) {
    statement <- body[[i]]
    line <- spans[[i - 1L]][[1]]
    name <- if (is_call_to(statement, c("ini", "model"))) as.character(statement[[1]]) else ""
    if (name == "" || length(statement) != 2L || !is.null(names(statement)) || !is_call_to(statement[[2]], "{")) {
      refusals <- c(refusals, list(refusal(line, "The function holds only an ini({ ... }) block and a model({ ... }) block.")))
    } else if (!is.null(blocks[[name]])) {
      refusals <- c(refusals, list(refusal(line, sprintf("The function has a second %s() block.", name))))
    } else if (name == "ini" && !is.null(blocks$model)) {
      refusals <- c(refusals, list(refusal(line, "ini() comes before model().")))
    } else {
      blocks[[name]] <- statement[[2]]
    }
  }
  for (name in c("ini", "model")) {
    if (is.null(blocks[[name]]) && length(refusals) == 0L) {
      refusals <- c(refusals, list(refusal(first, sprintf("The function has no %s() block.", name))))
    }
  }
  list(refusals = refusals, blocks = blocks, body = body)
}

# The names a model may use: parameters and random effects from ini(), the
# states (in the order they are defined) and variables of model(), and the
# compartments linCmt() solves, which only a property may name.
custom_names <- function(blocks) {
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
    } else if (is_call_to(statement, c("<-", "=")) && length(statement) == 3L) {
      target <- statement[[2]]
      if (is.name(target)) variables <<- c(variables, as.character(target))
      if (is_derivative(target)) states <<- c(states, as.character(target[[3]][[2]]))
    }
  }
  for (statement in as.list(blocks$model)[-1L]) gather(statement)
  solved <- character(0)
  if ("linCmt" %in% all.names(blocks$model)) {
    solved <- custom_language$linCmt_compartments
    if (!"ka" %in% c(thetas, variables)) solved <- setdiff(solved, "depot")
  }
  list(thetas = unique(thetas), etas = unique(etas), states = unique(states), variables = unique(variables), solved = solved)
}

# Check every statement of the ini() and model() blocks.
check_custom_blocks <- function(blocks, columns, tokens) {
  names <- custom_names(blocks)
  thetas <- names$thetas
  etas <- names$etas
  states <- names$states
  own <- c(thetas, etas, states, names$variables)
  known <- unique(c(own, columns, custom_language$builtins))
  refusals <- list()
  refuse <- function(line, reason) refusals[[length(refusals) + 1L]] <<- refusal(line, reason)
  used_columns <- character(0)
  individual <- character(0)
  properties <- character(0)

  # The exact line of a token within a statement that spans lines.
  locate <- function(span, token, text = NULL) {
    rows <- tokens$token %in% token & tokens$line1 >= span[[1]] & tokens$line1 <= span[[2]]
    if (!is.null(text)) rows <- rows & tokens$text == text
    if (any(rows)) tokens$line1[rows][[1]] else span[[1]]
  }

  # A call outside the allow-list, by what its head is.
  refuse_call <- function(e, span) {
    head <- e[[1]]
    if (is.call(head)) {
      if (is_call_to(head, names(custom_operator_refusals))) {
        refuse_call(head, span)
      } else {
        refuse(span[[1]], "Only a function named directly may be called.")
      }
      return(invisible())
    }
    name <- as.character(head)
    if (name %in% names(custom_operator_refusals)) {
      refuse(locate(span, custom_operator_tokens[[name]]), custom_operator_refusals[[name]])
    } else if (make.names(name) == name) {
      refuse(locate(span, "SYMBOL_FUNCTION_CALL", name), sprintf("%s() is not a function a Custom Model may call.", name))
    } else {
      refuse(span[[1]], sprintf("`%s` is not part of the model language a Custom Model may use.", name))
    }
  }

  # Anything that is not a call and not a number or name the caller accepts.
  refuse_other <- function(e, span, reason) {
    if (is.character(e)) {
      refuse(locate(span, "STR_CONST"), custom_string_refusal)
    } else if (is.call(e)) {
      refuse_call(e, span)
    } else {
      refuse(span[[1]], reason)
    }
  }

  # A number: a numeric constant, Inf or pi, with arithmetic and the
  # mathematical functions (what nlmixr2 evaluates in R for ini()).
  numeric_expression <- function(e, span) {
    if (is.numeric(e) && length(e) == 1L) return(invisible())
    if (is.name(e) && as.character(e) %in% c("Inf", "pi")) return(invisible())
    if (is_call_to(e, c("+", "-", "*", "/", "^", "(", custom_language$math)) && is.null(names(e))) {
      for (argument in as.list(e)[-1L]) numeric_expression(argument, span)
      return(invisible())
    }
    refuse_other(e, span, "An initial value is a number, or arithmetic on numbers.")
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
    } else if (is_call_to(s, c("<-", "=")) && length(s) == 3L && is.name(s[[2]])) {
      initial_value(s[[3]], span)
    } else if (is_call_to(s, "~") && length(s) == 3L && length(summed_names(s[[2]])) > 0L) {
      initial_value(s[[3]], span)
    } else {
      refuse(span[[1]], "An ini() line gives a parameter its initial value (name <- value), random effects their variance (eta.cl ~ 0.1, or eta.cl + eta.v ~ c(...)) or is label(\"...\").")
    }
  }

  # A value in model(): numbers, names the model knows, the operators, and
  # the functions of the allow-list.
  model_expression <- function(e, span) {
    if (is.numeric(e) && length(e) == 1L) return(invisible())
    if (is.name(e)) {
      name <- as.character(e)
      if (name %in% columns && !(name %in% own)) used_columns <<- c(used_columns, name)
      if (!(name %in% known)) {
        refuse(locate(span, "SYMBOL", name), sprintf(
          "%s is not a parameter, random effect, state or variable of the model, or a covariate column of the Dataset.",
          name
        ))
      }
      return(invisible())
    }
    allowed <- c(custom_language$operators, custom_language$math, custom_language$solutions)
    if (is_call_to(e, allowed)) {
      if (!is.null(names(e))) {
        refuse(span[[1]], sprintf("Arguments of %s are given by position, not by name.", as.character(e[[1]])))
      } else {
        for (argument in as.list(e)[-1L]) model_expression(argument, span)
      }
      return(invisible())
    }
    refuse_other(e, span, "Only numbers, names and calls are allowed in model().")
  }

  # The left side of an assignment in model(): a variable, d/dt(state),
  # state(0) or property(state).
  model_target <- function(target, span) {
    if (is.name(target) || is_derivative(target)) return(TRUE)
    if (is.call(target) && is.name(target[[1]]) && length(target) == 2L && is.null(names(target))) {
      head <- as.character(target[[1]])
      argument <- target[[2]]
      if (head %in% custom_language$properties && is.name(argument) && as.character(argument) %in% c(states, names$solved)) {
        properties <<- c(properties, head)
        return(TRUE)
      }
      if (head %in% states && is.numeric(argument) && identical(as.numeric(argument), 0)) return(TRUE)
    }
    refuse(span[[1]], "On the left of <- in model() is a variable, d/dt(state), state(0) or a property such as alag(state).")
    FALSE
  }

  residual_terms <- function(e, span) {
    if (is_call_to(e, "+") && length(e) == 3L) {
      residual_terms(e[[2]], span)
      residual_terms(e[[3]], span)
    } else if (is_call_to(e, custom_language$residual) && is.null(names(e))) {
      for (argument in as.list(e)[-1L]) {
        if (is.name(argument) || (is.numeric(argument) && length(argument) == 1L)) {
          model_expression(argument, span)
        } else {
          refuse(span[[1]], "A residual-error function takes parameters or numbers.")
        }
      }
    } else {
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
        # An individual parameter: computed from θ and η alone, so that its
        # per-subject values carry no Dataset value (ADR-0002).
        used <- all.vars(s[[3]])
        if (is.name(s[[2]]) && any(used %in% etas) && all(used %in% c(thetas, etas, "pi"))) {
          individual <<- c(individual, as.character(s[[2]]))
        }
      }
    } else if (is_call_to(s, "~") && length(s) == 3L) {
      if (is.name(s[[2]])) {
        model_expression(s[[2]], span)
        residual_terms(s[[3]], span)
      } else {
        refuse(span[[1]], "On the left of ~ in model() is the variable the observations are of, such as cp.")
      }
    } else if (is_call_to(s, "if") && length(s) %in% c(3L, 4L)) {
      model_expression(s[[2]], span)
      for (branch in as.list(s)[-(1:2)]) {
        if (is_call_to(branch, "{")) {
          branch_spans <- statement_spans(branch)
          for (i in seq_along(branch)[-1L]) model_statement(branch[[i]], branch_spans[[i - 1L]] %||% span)
        } else {
          model_statement(branch, span)
        }
      }
    } else {
      refuse(span[[1]], "A model() line assigns a value (name <- ..., d/dt(state) <- ..., state(0) <- ...), states the residual error with ~, or is an if/else.")
    }
  }

  ini_spans <- statement_spans(blocks$ini)
  for (i in seq_along(blocks$ini)[-1L]) ini_statement(blocks$ini[[i]], ini_spans[[i - 1L]])
  model_spans <- statement_spans(blocks$model)
  for (i in seq_along(blocks$model)[-1L]) model_statement(blocks$model[[i]], model_spans[[i - 1L]])
  list(
    refusals = refusals,
    columns = unique(used_columns),
    individual = unique(individual),
    properties = unique(properties),
    doseCompartment = if (length(states) > 0L) states[[1]] else NULL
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

# Refusals by line, each once.
sort_refusals <- function(refusals) {
  lines <- vapply(refusals, function(r) r$line, 0L)
  unique(refusals[order(lines)])
}

# All refusals as one message, for Node and for R's own fitting method.
custom_refusal_message <- function(refusals) {
  lines <- vapply(refusals, function(r) sprintf("- line %d: %s", r$line, r$reason), "")
  paste(c("This Custom Model cannot be fitted:", lines), collapse = "\n")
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
  list(
    refused = if (length(inspected$refusals) > 0L) custom_refusal_message(inspected$refusals) else NULL,
    columns = as.list(inspected$columns %||% character(0))
  )
}

# The checked tree as a function for nlmixr2: made from the tree, never by
# evaluating the text.
custom_model_function <- function(body) {
  model <- function() NULL
  body(model) <- body
  environment(model) <- baseenv()
  model
}
