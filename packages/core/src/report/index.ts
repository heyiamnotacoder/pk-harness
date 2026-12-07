export { fillReport, ReportError } from "./lib/fill.ts";
export type { FilledReport, FilledValue, Narrative, Piece } from "./lib/fill.ts";
export { renderHtml } from "./lib/html.ts";
export type { HtmlOptions } from "./lib/html.ts";
export { renderMarkdown } from "./lib/markdown.ts";
export type { MarkdownOptions } from "./lib/markdown.ts";
export { line, narrative, narrativeSections, ref, refKey } from "./lib/template.ts";
export type {
  Block,
  Inline,
  NarrativeSlot,
  PathStep,
  Reference,
  ReportTemplate,
  TemplateBlock,
} from "./lib/template.ts";
