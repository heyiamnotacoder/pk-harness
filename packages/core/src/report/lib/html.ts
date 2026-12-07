import {
  BY_AGENT,
  describePath,
  plainText,
  ReportError,
  type FilledBlock,
  type FilledReport,
  type Piece,
} from "./fill.ts";

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};
const escape = (text: string) =>
  text.replace(/[&<>"]/g, (character) => ENTITIES[character] ?? character);

/** A JSON pointer (RFC 6901) to a value in a Run record. */
const pointer = (path: readonly (string | number)[]) =>
  path.map((step) => `/${String(step).replace(/~/g, "~0").replace(/\//g, "~1")}`).join("");

/** Each value is marked with the Run output it was filled from, so a reader can trace it. */
function inline(pieces: readonly Piece[]): string {
  return pieces
    .map((piece) => {
      if (piece.kind === "text") return escape(piece.text);
      const where = `Run ${piece.run}: ${describePath(piece.path)}`;
      const key = piece.show === "key";
      return `<span class="ref" data-run="${escape(piece.run)}" data-path="${escape(pointer(piece.path))}"${key ? ' data-show="key"' : ""} title="${escape(key ? `${where} (name)` : where)}">${escape(piece.text)}</span>`;
    })
    .join("");
}

const STYLE = `body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.5;color:#1a1a1a;margin:2rem auto;max-width:72rem;padding:0 1rem}
h1,h2,h3{line-height:1.25}
table{border-collapse:collapse;margin:1rem 0;font-variant-numeric:tabular-nums}
th,td{border:1px solid #c8c8c8;padding:.25rem .5rem;text-align:right}
th:first-child,td:first-child{text-align:left}
th{background:#f2f2f2}
figure{margin:1.5rem 0}
figure img{max-width:100%;height:auto}
figcaption{color:#444;font-size:.9rem}
pre{background:#f6f6f6;border:1px solid #e0e0e0;padding:.75rem;overflow-x:auto;line-height:1.35}
.narrative{border-left:3px solid #8aa4c8;padding-left:1rem}
.narrative .by{color:#555;font-size:.85rem;font-style:italic;margin-top:-.5rem}
.ref:hover{background:#fff3c4}`;

export interface HtmlOptions {
  /** Each figure's SVG text, by the Project-relative path its block names. */
  readonly figures: ReadonlyMap<string, string>;
}

/** Render a filled report as one self-contained HTML file, with its figures embedded. */
export function renderHtml(report: FilledReport, options: HtmlOptions): string {
  const block = (b: FilledBlock): string => {
    switch (b.kind) {
      case "heading": {
        const level = String(b.level ?? 2);
        return `<h${level}>${inline(b.content)}</h${level}>`;
      }
      case "paragraph":
        return `<p>${inline(b.content)}</p>`;
      case "list":
        return `<ul>\n${b.items.map((item) => `<li>${inline(item)}</li>`).join("\n")}\n</ul>`;
      case "table": {
        const row = (cells: readonly (readonly Piece[])[], tag: "th" | "td") =>
          `<tr>${cells.map((cell) => `<${tag}>${inline(cell)}</${tag}>`).join("")}</tr>`;
        return `<table>\n<thead>${row(b.header, "th")}</thead>\n<tbody>\n${b.rows.map((r) => row(r, "td")).join("\n")}\n</tbody>\n</table>`;
      }
      case "code":
        return `<pre><code>${inline(b.content)}</code></pre>`;
      case "narrative": {
        const paragraphs = b.paragraphs.map((text) => `<p>${escape(text)}</p>`);
        // Marked as the Agent's words, apart from what the Runs fill in.
        return [
          `<section class="narrative" data-section="${escape(b.section)}">`,
          `<h2>${inline(b.heading)}</h2>`,
          `<p class="by">${BY_AGENT}</p>`,
          ...paragraphs,
          "</section>",
        ].join("\n");
      }
      case "figure": {
        const svg = options.figures.get(b.file);
        if (svg === undefined) {
          throw new ReportError(`The report shows the figure ${b.file}, but it was not given.`);
        }
        // An <img> with a data URI keeps the report one file, and keeps each
        // SVG's ids and styles apart from the page and from each other.
        const source = `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
        return `<figure>\n<img src="${source}" alt="${escape(plainText(b.caption))}">\n<figcaption>${inline(b.caption)}</figcaption>\n</figure>`;
      }
    }
  };
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(plainText(report.title))}</title>
<style>
${STYLE}
</style>
</head>
<body>
<main>
<h1>${inline(report.title)}</h1>
${report.blocks.map(block).join("\n")}
</main>
</body>
</html>
`;
}
