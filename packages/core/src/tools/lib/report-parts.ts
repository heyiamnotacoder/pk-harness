/**
 * What every report the report Tool builds shares: what a report is built
 * from (its template, the Runs that fill it and its figures), and the blocks
 * and phrases more than one template uses.
 */
import type { ProjectFile, RunRecord } from "../../project/index.ts";
import {
  line,
  narrative,
  ref,
  refKey,
  type Inline,
  type NarrativeSlot,
  type ReportTemplate,
} from "../../report/index.ts";

/** A report's figures: the SVG of each, by the Project-relative path its template names. */
export interface ReportFigures {
  readonly svg: ReadonlyMap<string, string>;
  /** Files to write for them; none when the figures are already a Run's own files. */
  readonly files: readonly ProjectFile[];
}

/** What one report is built from, before it is filled in and rendered. */
export interface ReportBuild {
  /** The Run the report reports (for a Model, the Run that fitted it). */
  readonly source: RunRecord;
  readonly template: ReportTemplate;
  /** Every Run the template refers to. */
  readonly runs: readonly RunRecord[];
  /** The Project-relative path of its files, without extension, such as reports/nca-0003. */
  readonly base: string;
  /** What the report is, for the Run's summary: "NCA report of Run 0003". */
  readonly name: string;
  /** Draws or reads the figures; called only once the template has been filled in. */
  readonly figures: () => Promise<ReportFigures>;
  readonly datasetFingerprint: string;
}

/**
 * The narrative sections the report Tool takes, with the heading each is
 * shown under. Each template places the ones it has.
 */
export const NARRATIVE_SECTIONS = {
  summary: "Summary",
  diagnostics: "Reading the diagnostics",
  modelBuilding: "How the Model was built",
  discussion: "Discussion",
} as const;

export type NarrativeSection = keyof typeof NARRATIVE_SECTIONS;

/** A template's place for the narrative section `section`, under its heading. */
export const narrativeSlot = (section: NarrativeSection): NarrativeSlot =>
  narrative(section, [NARRATIVE_SECTIONS[section]]);

/** Inline content joined with a separator. */
export function joined(parts: readonly (readonly Inline[])[], separator: string): Inline[] {
  return parts.flatMap((part, index) => (index === 0 ? [...part] : [separator, ...part]));
}

/** The refusal of a Run whose record this version cannot read: do `again` ("run NCA again") and report the new Run. */
export const unreadableRun = (run: RunRecord, again: string) =>
  new Error(
    `Run ${run.id} was made by ${run.tool.name} ${run.tool.version}, whose results this version of pk-harness cannot read; ${again} and report the new Run.`,
  );

/** "a" or "an", for a Tool's name: "an nca Run", "a fit-model Run". */
export const article = (name: string) => (/^[aeiou]/i.test(name) ? "an" : "a");

/** The software a Run recorded: pk-harness, R and each R package with its version. */
export function software(run: RunRecord): Inline[][] {
  const fromRun = (...path: (string | number)[]) => ref(run.id, ...path);
  const versions = run.versions.r;
  return [
    line`pk-harness ${fromRun("versions", "pkh")}`,
    ...(versions === null
      ? [["R: not used"]]
      : [
          line`R ${fromRun("versions", "r", "version")}`,
          ...Object.keys(versions.packages).map(
            (name) =>
              line`${refKey(run.id, "versions", "r", "packages", name)} ${fromRun("versions", "r", "packages", name)}`,
          ),
        ]),
  ];
}
