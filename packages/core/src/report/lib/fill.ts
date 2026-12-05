import type { RunRecord } from "../../project/index.ts";
import type { Block, Inline, PathStep, Reference, ReportTemplate } from "./template.ts";

/** A report could not be built from its template; the message says why. */
export class ReportError extends Error {
  override readonly name = "ReportError";
}

/** A reference, filled in: the value it names and the text the report shows. */
export interface FilledValue {
  readonly kind: "value";
  readonly run: string;
  readonly path: readonly PathStep[];
  readonly show: "value" | "key";
  /** The value in the Run record (for a key reference, the property's name). */
  readonly value: number | string | null;
  /** How the report shows it. */
  readonly text: string;
}

/** Inline content of a filled report: literal text or a filled-in value. */
export type Piece = { readonly kind: "text"; readonly text: string } | FilledValue;

/** A report with every reference filled in, ready to render. */
export interface FilledReport {
  readonly title: readonly Piece[];
  readonly blocks: readonly Block<Piece>[];
  /** Every value the report shows, in reading order (title first). */
  readonly values: readonly FilledValue[];
}

/** Numbers are shown to 4 significant digits, whole numbers in full. Runs keep full precision. */
const significant = new Intl.NumberFormat("en", {
  maximumSignificantDigits: 4,
  useGrouping: false,
});

/** How the report shows a value: a missing one as NC (not calculated). */
function show(value: number | string | null): string {
  if (value === null) return "NC";
  if (typeof value === "string") return value;
  return Number.isSafeInteger(value) ? String(value) : significant.format(value);
}

/** A path as people read it, such as `output.summary.cmax.mean`. */
export const describePath = (path: readonly PathStep[]) => path.map(String).join(".");

function resolve(reference: Reference, runs: ReadonlyMap<string, RunRecord>): FilledValue {
  const record = runs.get(reference.run);
  if (record === undefined) {
    throw new ReportError(
      `The report refers to Run ${reference.run}, but there is no Run ${reference.run} to fill it from.`,
    );
  }
  let value: unknown = record;
  for (const step of reference.path) {
    const holder = value;
    const has =
      typeof holder === "object" &&
      holder !== null &&
      Object.prototype.hasOwnProperty.call(holder, step);
    if (!has) {
      throw new ReportError(`Run ${reference.run} has no ${describePath(reference.path)}.`);
    }
    value = (holder as Record<PathStep, unknown>)[step];
  }
  const where = `Run ${reference.run}'s ${describePath(reference.path)}`;
  if (reference.show === "key") {
    const key = reference.path.at(-1);
    if (key === undefined)
      throw new ReportError(`A key reference into Run ${reference.run} needs a path.`);
    const name = String(key);
    return {
      kind: "value",
      run: reference.run,
      path: reference.path,
      show: "key",
      value: name,
      text: name,
    };
  }
  if (
    value !== null &&
    typeof value !== "string" &&
    !(typeof value === "number" && Number.isFinite(value))
  ) {
    throw new ReportError(`${where} is not a number or text, so a report cannot show it.`);
  }
  return {
    kind: "value",
    run: reference.run,
    path: reference.path,
    show: "value",
    value,
    text: show(value),
  };
}

/**
 * Fill a template's references from Run records. Refuses literal text with a
 * digit, so a number can reach a report only as a reference to a Run output,
 * never typed or copied by hand (D21).
 */
export function fillReport(template: ReportTemplate, runs: readonly RunRecord[]): FilledReport {
  const byId = new Map(runs.map((run) => [run.id, run]));
  const values: FilledValue[] = [];
  const fill = (content: readonly Inline[]): Piece[] =>
    content.map((inline) => {
      if (typeof inline === "string") {
        if (/\p{Nd}/u.test(inline)) {
          throw new ReportError(
            `The report template's text "${inline}" holds a digit. Every number in a report must be a reference to a Run output.`,
          );
        }
        return { kind: "text", text: inline };
      }
      const value = resolve(inline, byId);
      values.push(value);
      return value;
    });
  const fillBlock = (block: Block<Inline>): Block<Piece> => {
    switch (block.kind) {
      case "heading":
        return { ...block, content: fill(block.content) };
      case "paragraph":
        return { kind: "paragraph", content: fill(block.content) };
      case "list":
        return { kind: "list", items: block.items.map(fill) };
      case "table":
        return {
          kind: "table",
          header: block.header.map(fill),
          rows: block.rows.map((row) => row.map(fill)),
        };
      case "figure":
        return { kind: "figure", file: block.file, caption: fill(block.caption) };
    }
  };
  const title = fill(template.title);
  const blocks = template.blocks.map(fillBlock);
  return { title, blocks, values };
}

/** The plain text of inline content. */
export function plainText(pieces: readonly Piece[]): string {
  return pieces.map((piece) => piece.text).join("");
}
