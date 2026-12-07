import { posix } from "node:path";
import { BY_AGENT, plainText, type FilledBlock, type FilledReport, type Piece } from "./fill.ts";

/** Characters that Markdown could read as formatting, escaped wherever text is shown. */
const SPECIAL = /[\\`*_[\]<>|#]/g;
const escape = (text: string) => text.replace(SPECIAL, (character) => `\\${character}`);
const inline = (pieces: readonly Piece[]) => escape(plainText(pieces)).replace(/\s*\n\s*/g, " ");

export interface MarkdownOptions {
  /** The report's own Project-relative path: figures are linked relative to it. */
  readonly path: string;
}

/** Render a filled report as Markdown. Figures are linked as files next to the report. */
export function renderMarkdown(report: FilledReport, options: MarkdownOptions): string {
  const here = posix.dirname(options.path);
  const block = (b: FilledBlock): string => {
    switch (b.kind) {
      case "heading":
        return `${"#".repeat(b.level ?? 2)} ${inline(b.content)}`;
      case "paragraph":
        return inline(b.content);
      case "list":
        return b.items.map((item) => `- ${inline(item)}`).join("\n");
      case "table": {
        const row = (cells: readonly (readonly Piece[])[]) =>
          `| ${cells.map(inline).join(" | ")} |`;
        return [
          row(b.header),
          `| ${b.header.map(() => "---").join(" | ")} |`,
          ...b.rows.map(row),
        ].join("\n");
      }
      case "code": {
        const text = plainText(b.content);
        // A fence longer than any run of backticks in the text.
        const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
        const fence = "`".repeat(longest + 1);
        return `${fence}\n${text}\n${fence}`;
      }
      case "narrative":
        return [
          `## ${inline(b.heading)}`,
          `*${BY_AGENT}*`,
          ...b.paragraphs.map((text) => escape(text).replace(/\s*\n\s*/g, " ")),
        ].join("\n\n");
      case "figure": {
        const caption = inline(b.caption);
        return `![${caption}](${posix.relative(here, b.file)})\n\n*${caption}*`;
      }
    }
  };
  return `${[`# ${inline(report.title)}`, ...report.blocks.map(block)].join("\n\n")}\n`;
}
