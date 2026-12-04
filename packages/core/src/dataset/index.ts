export { DatasetError } from "./lib/errors.ts";
export {
  buildDataset,
  DATASET_ORIGINS,
  STANDARD_COLUMNS,
  summarizeDataset,
} from "./lib/dataset.ts";
export type {
  BuildDatasetOptions,
  Dataset,
  DatasetColumn,
  DatasetOrigin,
  DatasetSummary,
  StandardColumn,
} from "./lib/dataset.ts";
export {
  decodeDataset,
  decodeDatasetOrigin,
  encodeDataset,
  fingerprintDataset,
} from "./lib/storage.ts";
export type { EncodedDataset } from "./lib/storage.ts";
export { fingerprintFile, readTable } from "./lib/table.ts";
export type { Table } from "./lib/table.ts";
export { DATE_ORDERS, deidentify } from "./lib/deidentify.ts";
export type { Deidentification, DeidentifyOptions } from "./lib/deidentify.ts";
export { COLUMN_ACTIONS, IDENTIFIER_DECISIONS } from "./lib/plan.ts";
export type {
  ColumnAction,
  ColumnChange,
  IdentifierDecision,
  SuspectedIdentifier,
} from "./lib/plan.ts";
export type { DateOrder } from "./lib/calendar.ts";
