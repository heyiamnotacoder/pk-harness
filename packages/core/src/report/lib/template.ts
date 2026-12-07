/**
 * Report templates (D21): a report is a title and blocks of inline content,
 * where every number is a reference to a value in a Run record, never text
 * typed into the template. `fillReport` resolves the references; the
 * renderers turn the filled report into Markdown or self-contained HTML.
 */

/** One step of a path into a Run record: a property name or an array index. */
export type PathStep = string | number;

/** A value in a Run record, by path from the record's top (such as `output.summary.cmax.mean`). */
export interface Reference {
  readonly kind: "ref";
  /** The Run's id, such as "0003". */
  readonly run: string;
  readonly path: readonly PathStep[];
  /** "value" (default) shows the value; "key" shows the last path step, such as an R package's name. */
  readonly show: "value" | "key";
}

/**
 * Inline content of a template: literal text, which may hold no digit, or a
 * reference to a Run output.
 */
export type Inline = string | Reference;

/** A block of a report, over inline content `I`. */
export type Block<I> =
  | { readonly kind: "heading"; readonly level?: 2 | 3; readonly content: readonly I[] }
  | { readonly kind: "paragraph"; readonly content: readonly I[] }
  | { readonly kind: "list"; readonly items: readonly (readonly I[])[] }
  | {
      readonly kind: "table";
      readonly header: readonly (readonly I[])[];
      readonly rows: readonly (readonly (readonly I[])[])[];
    }
  /** Text shown as it is, preformatted, such as a model's code. */
  | { readonly kind: "code"; readonly content: readonly I[] }
  | {
      readonly kind: "figure";
      /** The figure's Project-relative path: an SVG file. */
      readonly file: string;
      readonly caption: readonly I[];
    };

/**
 * Where a template takes the Agent's narrative (D21): a named section,
 * filled with the text the report is given for it, under its heading, or
 * left out when it is given none. Its text obeys the rule literal text does:
 * no digit, so a number still reaches the report only from a Run.
 */
export interface NarrativeSlot {
  readonly kind: "narrative";
  /** The section's name, as the report's narrative input names it. */
  readonly section: string;
  readonly heading: readonly Inline[];
}

/** A block of a report template. */
export type TemplateBlock = Block<Inline> | NarrativeSlot;

/** A report template: its numbers are references, not yet filled in. */
export interface ReportTemplate {
  readonly title: readonly Inline[];
  readonly blocks: readonly TemplateBlock[];
}

/** A place in a template for the Agent's narrative section `section`, under `heading`. */
export function narrative(section: string, heading: readonly Inline[]): NarrativeSlot {
  return { kind: "narrative", section, heading };
}

/** The narrative sections a template has a place for, in order. */
export function narrativeSections(template: ReportTemplate): string[] {
  return template.blocks.flatMap((block) => (block.kind === "narrative" ? [block.section] : []));
}

/** Reference a value in a Run record, shown as the value. */
export function ref(run: string, ...path: PathStep[]): Reference {
  return { kind: "ref", run, path, show: "value" };
}

/** Reference a property of a Run record by its name, shown as the name (such as an R package). */
export function refKey(run: string, ...path: PathStep[]): Reference {
  return { kind: "ref", run, path, show: "key" };
}

/**
 * Inline content as a tagged template: literal parts stay text, and each
 * interpolated reference (or list of inline content) stays as it is.
 *
 *     line`Cmax (${ref(id, "output", "units", "cmax")})`
 */
export function line(
  strings: TemplateStringsArray,
  ...parts: readonly (Inline | readonly Inline[])[]
): Inline[] {
  const content: Inline[] = [];
  strings.forEach((text, index) => {
    if (text !== "") content.push(text);
    const part = parts[index];
    if (part === undefined) return;
    if (typeof part === "string" || !Array.isArray(part)) content.push(part as Inline);
    else content.push(...(part as readonly Inline[]));
  });
  return content;
}
