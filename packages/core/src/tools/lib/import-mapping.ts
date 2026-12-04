/**
 * The import mapping: everything about how a file's table becomes the
 * Dataset, apart from the file itself and its Origin. import-dataset takes
 * these settings as input and saves the ones it used in the Project, in the
 * same format a user writes a mapping file in, so an import can be scripted
 * and repeated exactly (D35).
 */
import { z } from "zod";
import {
  BLQ_MARKERS,
  DATE_ORDERS,
  DOSE_ROUTES,
  IDENTIFIER_DECISIONS,
  STANDARD_COLUMNS,
} from "../../dataset/index.ts";
import { ToolInputError } from "../../tool/index.ts";

/** The import settings, as import-dataset's input fields. */
export const importSettings = {
  mapping: z
    .partialRecord(z.enum(STANDARD_COLUMNS), z.string().min(1))
    .optional()
    .describe(
      "Standard column → column of the file. Standard columns not listed are taken from a file column of the same name.",
    ),
  units: z
    .record(z.string(), z.string())
    .describe(
      "Unit of every value column, by Dataset column name: TIME, DV, AMT and each covariate. LLOQ takes DV's unit.",
    ),
  identifiers: z
    .record(z.string(), z.enum(IDENTIFIER_DECISIONS))
    .optional()
    .describe(
      "The user's decision on each column flagged as a suspected Identifier, by file column: drop or keep. Drop also removes any other column.",
    ),
  dateOrder: z
    .enum(DATE_ORDERS)
    .optional()
    .describe(
      "Whether dates such as 02/03/2024 are day first (dmy) or month first (mdy), when the data cannot tell.",
    ),
  route: z
    .enum(DOSE_ROUTES)
    .optional()
    .describe("How the doses were given. Recorded with the Dataset; NCA uses it as its route."),
  dose: z
    .object({
      amount: z.number().positive().describe("The dose, in AMT's unit."),
      time: z.number().default(0).describe("When it was given, in TIME's unit. Default 0."),
    })
    .strict()
    .optional()
    .describe(
      "For a time–concentration table without dose records: one dose per subject, added at import. Without an ID column, the table is one subject.",
    ),
  blq: z
    .object({
      markers: z
        .array(z.string().trim().min(1))
        .optional()
        .describe(
          `Markers meaning below the limit of quantification in the concentration column, beyond the ones recognised by default (${BLQ_MARKERS.join(", ")}, and "<" with the limit, such as <0.5).`,
        ),
      lloq: z
        .number()
        .positive()
        .optional()
        .describe(
          "The lower limit of quantification, in DV's unit, for BLQ records that do not state it.",
        ),
    })
    .strict()
    .optional()
    .describe(
      "How values below the limit of quantification are written. A BLQ flag column is mapped like any standard column, with BLQ=<column>.",
    ),
};

/** The import settings, as import-dataset receives them. */
export type ImportSettings = z.output<ReturnType<typeof z.object<typeof importSettings>>>;

const SETTING_NAMES = Object.keys(importSettings) as (keyof ImportSettings)[];

/** The import settings in an input that also holds other fields, such as the file and Origin. */
export function settingsOf(input: ImportSettings): ImportSettings {
  return Object.fromEntries(SETTING_NAMES.map((name) => [name, input[name]])) as ImportSettings;
}

/** A mapping file may leave the units to the command line. */
const mappingFile = z
  .object({
    format: z.literal(1).default(1),
    ...importSettings,
    units: importSettings.units.optional(),
  })
  .strict();

/** A mapping file, or the mapping saved with a Project's Dataset. */
export type ImportMapping = z.output<typeof mappingFile>;

/** Read a mapping file. Throws ToolInputError saying what is wrong with it. */
export function parseImportMapping(text: string): ImportMapping {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ToolInputError("The mapping file is not valid JSON.");
  }
  const parsed = mappingFile.safeParse(json);
  if (!parsed.success) {
    throw new ToolInputError(`Invalid mapping file:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

/** Write the settings an import used as a mapping file. Unset settings are left out. */
export function encodeImportMapping(settings: ImportSettings): string {
  const mapping: ImportMapping = { format: 1, ...settings };
  return `${JSON.stringify(mapping, null, 2)}\n`;
}
