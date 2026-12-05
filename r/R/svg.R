# A small SVG plot writer for pk-harness's own plots.
#
# R's svg() device needs cairo, which R for macOS loads from XQuartz, so it
# fails on a Mac without XQuartz. Writing the SVG elements directly needs no
# graphics device and no extra package, works the same on every platform, and
# gives the same text for the same data, so a repeated Run changes no plot.
#
# A plot is a row of panels with a note underneath. Each panel is a list of:
#   title, xlab, ylab  text
#   log                TRUE for a logarithmic y axis (values must be above 0)
#   series             a list of list(x, y, colour): points joined by lines
#   bars               optional list(x, lower, upper, colour): vertical bars
#                      with caps, such as ±1 SD
#   empty              text shown instead when there is nothing to draw

svg_plot <- function(panels, note, panel_width = 480, height = 400) {
  width <- panel_width * length(panels)
  body <- unlist(lapply(seq_along(panels), function(k) {
    svg_panel(panels[[k]], left = (k - 1) * panel_width, width = panel_width, height = height - 30)
  }))
  paste(
    c(
      sprintf(
        '<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d" font-family="Helvetica, Arial, sans-serif">',
        width, height, width, height
      ),
      sprintf('<rect width="%d" height="%d" fill="white"/>', width, height),
      body,
      svg_text(width / 2, height - 12, note, size = 12, colour = "#4d4d4d"),
      "</svg>"
    ),
    collapse = "\n"
  )
}

svg_panel <- function(panel, left, width, height) {
  area <- list(left = left + 70, right = left + width - 20, top = 40, bottom = height - 50)
  frame <- c(
    svg_text(left + width / 2, 24, panel$title, size = 15, bold = TRUE),
    svg_text((area$left + area$right) / 2, height - 12, panel$xlab, size = 13),
    svg_text(left + 18, (area$top + area$bottom) / 2, panel$ylab, size = 13, rotate = TRUE),
    sprintf(
      '<rect x="%s" y="%s" width="%s" height="%s" fill="none" stroke="black"/>',
      num(area$left), num(area$top), num(area$right - area$left), num(area$bottom - area$top)
    )
  )
  xs <- unlist(lapply(panel$series, `[[`, "x"))
  ys <- c(unlist(lapply(panel$series, `[[`, "y")), panel$bars$lower, panel$bars$upper)
  if (length(xs) == 0L) {
    return(c(frame, svg_text((area$left + area$right) / 2, (area$top + area$bottom) / 2, panel$empty, size = 13, colour = "#666666")))
  }
  x_scale <- svg_scale(range(xs), c(area$left, area$right), log = FALSE)
  y_scale <- svg_scale(range(if (panel$log) ys else c(0, ys)), c(area$bottom, area$top), log = panel$log)
  c(
    frame,
    svg_axis(x_scale, area, side = "bottom"),
    svg_axis(y_scale, area, side = "left"),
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
    if (length(x) > 1L) {
      sprintf(
        '<polyline points="%s" fill="none" stroke="%s" stroke-width="1.5"/>',
        paste(num(x), num(y), sep = ",", collapse = " "), series$colour
      )
    },
    sprintf('<circle cx="%s" cy="%s" r="3" fill="%s"/>', num(x), num(y), series$colour)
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

svg_text <- function(x, y, text, size, anchor = "middle", bold = FALSE, colour = "black", rotate = FALSE) {
  sprintf(
    '<text x="%s" y="%s" font-size="%d" text-anchor="%s" fill="%s"%s%s>%s</text>',
    num(x), num(y), size, anchor, colour,
    if (bold) ' font-weight="bold"' else "",
    if (rotate) sprintf(' transform="rotate(-90 %s %s)"', num(x), num(y)) else "",
    svg_escape(text)
  )
}

svg_escape <- function(text) {
  text <- gsub("&", "&amp;", text, fixed = TRUE)
  text <- gsub("<", "&lt;", text, fixed = TRUE)
  gsub(">", "&gt;", text, fixed = TRUE)
}

# Pixel coordinates with two decimals, the same text on every platform.
num <- function(v) sprintf("%.2f", v)
