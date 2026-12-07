# A small SVG plot writer for pk-harness's own plots.
#
# R's svg() device needs cairo, which R for macOS loads from XQuartz, so it
# fails on a Mac without XQuartz. Writing the SVG elements directly needs no
# graphics device and no extra package, works the same on every platform, and
# gives the same text for the same data, so a repeated Run changes no plot.
#
# A plot is a grid of panels (one row unless `columns` says otherwise) with a
# note underneath, and optionally a legend between them: list(labels,
# colours), one swatch per label. Each panel is a list of:
#   title, xlab, ylab  text
#   log                TRUE for a logarithmic y axis (values must be above 0)
#   xlog               TRUE for a logarithmic x axis (values must be above 0)
#   series             a list of list(x, y, colour): points joined by lines;
#                      optional points = FALSE or line = FALSE leaves either
#                      out, and dashed = TRUE dashes the line
#   bars               optional list(x, lower, upper, colour): vertical bars
#                      with caps, such as ±1 SD
#   bands              optional list of list(x, lower, upper, colour): shaded
#                      areas between two lines, such as a prediction interval
#   rects              optional list(left, right, top, colour): rectangles
#                      standing on y = 0, such as a histogram's
#   hlines             optional list of list(y, dashed): horizontal reference lines
#   identity           optional TRUE: the line y = x, over the axes' common range
#   empty              text shown instead when there is nothing to draw

# `height` is one row's, note included: a grid of several rows, or a legend, is taller.
svg_plot <- function(panels, note, panel_width = 480, height = 400, columns = length(panels), legend = NULL) {
  rows <- ceiling(length(panels) / columns)
  width <- panel_width * columns
  panel_height <- height - 30
  legend_rows <- svg_legend_rows(legend, width)
  legend_height <- 22 * length(legend_rows)
  total_height <- panel_height * rows + legend_height + 30
  body <- unlist(lapply(seq_along(panels), function(k) {
    column <- (k - 1) %% columns
    row <- (k - 1) %/% columns
    svg_panel(
      panels[[k]],
      left = column * panel_width, width = panel_width,
      height = panel_height, top = row * panel_height
    )
  }))
  paste(
    c(
      sprintf(
        '<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d" font-family="Helvetica, Arial, sans-serif">',
        width, total_height, width, total_height
      ),
      sprintf('<rect width="%d" height="%d" fill="white"/>', width, total_height),
      body,
      svg_legend(legend, legend_rows, top = panel_height * rows),
      svg_text(width / 2, total_height - 12, note, size = 12, colour = "#4d4d4d"),
      "</svg>"
    ),
    collapse = "\n"
  )
}

svg_panel <- function(panel, left, width, height, top = 0) {
  area <- list(left = left + 70, right = left + width - 20, top = top + 40, bottom = top + height - 50)
  frame <- c(
    svg_text(left + width / 2, top + 24, panel$title, size = 15, bold = TRUE),
    svg_text((area$left + area$right) / 2, top + height - 12, panel$xlab, size = 13),
    svg_text(left + 18, (area$top + area$bottom) / 2, panel$ylab, size = 13, rotate = TRUE),
    sprintf(
      '<rect x="%s" y="%s" width="%s" height="%s" fill="none" stroke="black"/>',
      num(area$left), num(area$top), num(area$right - area$left), num(area$bottom - area$top)
    )
  )
  xs <- c(
    unlist(lapply(panel$series, `[[`, "x")), unlist(lapply(panel$bands, `[[`, "x")),
    panel$rects$left, panel$rects$right
  )
  ys <- c(
    unlist(lapply(panel$series, `[[`, "y")), panel$bars$lower, panel$bars$upper,
    unlist(lapply(panel$bands, `[[`, "lower")), unlist(lapply(panel$bands, `[[`, "upper")),
    panel$rects$top, unlist(lapply(panel$hlines, `[[`, "y"))
  )
  if (length(xs) == 0L) {
    return(c(frame, svg_text((area$left + area$right) / 2, (area$top + area$bottom) / 2, panel$empty, size = 13, colour = "#666666")))
  }
  log <- isTRUE(panel$log)
  if (isTRUE(panel$identity)) {
    # Both axes over one range from 0, so that y = x is the diagonal.
    xs <- range(c(0, xs, ys))
    ys <- xs
  }
  x_scale <- svg_scale(range(xs), c(area$left, area$right), log = isTRUE(panel$xlog))
  y_scale <- svg_scale(range(if (log) ys else c(0, ys)), c(area$bottom, area$top), log = log)
  c(
    frame,
    svg_axis(x_scale, area, side = "bottom"),
    svg_axis(y_scale, area, side = "left"),
    unlist(lapply(panel$bands, svg_band, x_scale = x_scale, y_scale = y_scale)),
    if (!is.null(panel$rects)) svg_rects(panel$rects, x_scale, y_scale),
    unlist(lapply(panel$hlines, svg_hline, x_scale = x_scale, y_scale = y_scale, area = area)),
    if (isTRUE(panel$identity)) svg_identity(x_scale, y_scale, area),
    if (!is.null(panel$bars)) svg_bars(panel$bars, x_scale, y_scale),
    unlist(lapply(panel$series, svg_series, x_scale = x_scale, y_scale = y_scale))
  )
}

# Map data to pixels over a range widened by 4% on each side (in log10 units
# for a log axis), with tick values at round numbers.
svg_scale <- function(limits, pixels, log) {
  to <- if (log) log10 else identity
  ends <- to(limits)
  pad <- if (diff(ends) > 0) diff(ends) * 0.04 else max(abs(ends[1]) * 0.1, 0.5)
  domain <- c(ends[1] - pad, ends[2] + pad)
  map <- function(v) pixels[1] + (to(v) - domain[1]) / diff(domain) * diff(pixels)
  ticks <- if (log) log_ticks(10^domain) else pretty(domain)
  ticks <- ticks[to(ticks) >= domain[1] & to(ticks) <= domain[2]]
  list(map = map, ticks = ticks)
}

# 1, 2 and 5 times each power of ten; just the powers of ten over a wide range.
log_ticks <- function(limits) {
  powers <- 10^(floor(log10(limits[1])):ceiling(log10(limits[2])))
  ticks <- if (length(powers) > 5L) powers else sort(c(powers, 2 * powers, 5 * powers))
  inside <- ticks[ticks >= limits[1] & ticks <= limits[2]]
  if (length(inside) >= 2L) inside else signif(10^pretty(log10(limits)), 2)
}

svg_axis <- function(scale, area, side) {
  unlist(lapply(scale$ticks, function(tick) {
    p <- scale$map(tick)
    label <- format(tick, digits = 6, trim = TRUE)
    if (side == "bottom") {
      c(
        sprintf('<line x1="%s" y1="%s" x2="%s" y2="%s" stroke="black"/>', num(p), num(area$bottom), num(p), num(area$bottom + 5)),
        svg_text(p, area$bottom + 20, label, size = 12)
      )
    } else {
      c(
        sprintf('<line x1="%s" y1="%s" x2="%s" y2="%s" stroke="black"/>', num(area$left - 5), num(p), num(area$left), num(p)),
        svg_text(area$left - 8, p + 4, label, size = 12, anchor = "end")
      )
    }
  }))
}

svg_series <- function(series, x_scale, y_scale) {
  x <- x_scale$map(series$x)
  y <- y_scale$map(series$y)
  c(
    if (length(x) > 1L && !isFALSE(series$line)) {
      sprintf(
        '<polyline points="%s" fill="none" stroke="%s" stroke-width="1.5"%s/>',
        paste(num(x), num(y), sep = ",", collapse = " "), series$colour,
        if (isTRUE(series$dashed)) ' stroke-dasharray="5,3"' else ""
      )
    },
    if (!isFALSE(series$points)) {
      sprintf('<circle cx="%s" cy="%s" r="3" fill="%s"/>', num(x), num(y), series$colour)
    }
  )
}

svg_band <- function(band, x_scale, y_scale) {
  x <- x_scale$map(band$x)
  points <- c(
    paste(num(x), num(y_scale$map(band$upper)), sep = ","),
    rev(paste(num(x), num(y_scale$map(band$lower)), sep = ","))
  )
  sprintf(
    '<polygon points="%s" fill="%s" fill-opacity="0.3" stroke="none"/>',
    paste(points, collapse = " "), band$colour
  )
}

svg_rects <- function(rects, x_scale, y_scale) {
  left <- x_scale$map(rects$left)
  right <- x_scale$map(rects$right)
  top <- y_scale$map(rects$top)
  bottom <- y_scale$map(0)
  sprintf(
    '<rect x="%s" y="%s" width="%s" height="%s" fill="%s" stroke="white"/>',
    num(left), num(top), num(right - left), num(bottom - top), rects$colour
  )
}

svg_hline <- function(line, x_scale, y_scale, area, colour = "#808080") {
  y <- y_scale$map(line$y)
  sprintf(
    '<line x1="%s" y1="%s" x2="%s" y2="%s" stroke="%s"%s/>',
    num(area$left), num(y), num(area$right), num(y), colour,
    if (isTRUE(line$dashed)) ' stroke-dasharray="5,3"' else ""
  )
}

# The line y = x across the plotting area (an identity panel's two scales share one range).
svg_identity <- function(x_scale, y_scale, area) {
  ends <- c(area$left, area$right)
  values <- (ends - x_scale$map(0)) / (x_scale$map(1) - x_scale$map(0))
  sprintf(
    '<line x1="%s" y1="%s" x2="%s" y2="%s" stroke="#808080"/>',
    num(ends[1]), num(y_scale$map(values[1])), num(ends[2]), num(y_scale$map(values[2]))
  )
}

svg_bars <- function(bars, x_scale, y_scale) {
  x <- x_scale$map(bars$x)
  lower <- y_scale$map(bars$lower)
  upper <- y_scale$map(bars$upper)
  unlist(lapply(seq_along(x), function(i) {
    sprintf(
      '<path d="M%s %sV%sM%s %sH%sM%s %sH%s" stroke="%s" fill="none"/>',
      num(x[i]), num(lower[i]), num(upper[i]),
      num(x[i] - 4), num(lower[i]), num(x[i] + 4),
      num(x[i] - 4), num(upper[i]), num(x[i] + 4),
      bars$colour
    )
  }))
}

# A legend's entries split into rows that fit the plot's width, by an
# estimated width of each entry: its swatch and about seven pixels a character.
svg_legend_rows <- function(legend, width) {
  if (is.null(legend)) return(list())
  widths <- svg_legend_widths(legend$labels)
  rows <- list()
  current <- integer(0)
  for (k in seq_along(widths)) {
    if (length(current) > 0L && sum(widths[c(current, k)]) > width - 40) {
      rows[[length(rows) + 1L]] <- current
      current <- integer(0)
    }
    current <- c(current, k)
  }
  c(rows, list(current))
}

svg_legend_widths <- function(labels) 30 + 7 * nchar(labels)

svg_legend <- function(legend, rows, top) {
  if (is.null(legend)) return(NULL)
  unlist(lapply(seq_along(rows), function(r) {
    entries <- rows[[r]]
    y <- top + 22 * (r - 1) + 14
    x <- 20 + cumsum(c(0, head(svg_legend_widths(legend$labels[entries]), -1)))
    c(
      sprintf(
        '<line x1="%s" y1="%s" x2="%s" y2="%s" stroke="%s" stroke-width="3"/>',
        num(x), num(y - 4), num(x + 20), num(y - 4), legend$colours[entries]
      ),
      svg_text(x + 25, y, legend$labels[entries], size = 12, anchor = "start")
    )
  }))
}

svg_text <- function(x, y, text, size, anchor = "middle", bold = FALSE, colour = "black", rotate = FALSE) {
  sprintf(
    '<text x="%s" y="%s" font-size="%d" text-anchor="%s" fill="%s"%s%s>%s</text>',
    num(x), num(y), size, anchor, colour,
    if (bold) ' font-weight="bold"' else "",
    if (rotate) sprintf(' transform="rotate(-90 %s %s)"', num(x), num(y)) else "",
    svg_escape(text)
  )
}

# Text as SVG character data: markup characters escaped, and every character
# outside ASCII written as a character reference, so that the SVG is the same
# bytes whatever the R session's locale (in a C locale, R would otherwise
# write such characters as "<U+00B1>", which is not XML).
svg_escape <- function(text) {
  text <- gsub("&", "&amp;", text, fixed = TRUE)
  text <- gsub("<", "&lt;", text, fixed = TRUE)
  text <- gsub(">", "&gt;", text, fixed = TRUE)
  vapply(text, function(t) {
    codes <- utf8ToInt(enc2utf8(t))
    if (all(codes < 128L)) return(t)
    paste(ifelse(codes < 128L, intToUtf8(codes, multiple = TRUE), sprintf("&#%d;", codes)), collapse = "")
  }, "", USE.NAMES = FALSE)
}

# Pixel coordinates with two decimals, the same text on every platform.
num <- function(v) sprintf("%.2f", v)
