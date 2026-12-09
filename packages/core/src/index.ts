import packageJson from "../package.json" with { type: "json" };
import { createRSession, type RSessionOptions } from "./rbridge/index.ts";
import {
  createToolRegistry,
  createToolRunner,
  type ToolRegistry,
  type ToolRunner,
} from "./tool/index.ts";
import { builtinTools } from "./tools/index.ts";

/**
 * The pk-harness version recorded in every Run. All workspace packages are
 * released together at one version; @pkh/core's is the source of truth.
 */
export const pkhVersion: string = packageJson.version;

/** Every Tool pk-harness ships, with its JSON Schemas and agentView. */
export const tools: ToolRegistry = createToolRegistry(builtinTools);

export interface CreateRunnerOptions {
  /**
   * How to start R. Default: `Rscript -e "pkharness::serve()"` with the
   * current environment. With `warm`, as for a chat, R starts now, in the
   * background, rather than on first use (D25).
   */
  readonly r?: RSessionOptions;
  /** The Published Model library folder. Default: the one shipped with pk-harness. */
  readonly library?: string;
}

/** A Tool runner over the built-in Tools, starting R on first use or, when warm, now. Close it when done. */
export function createRunner(options: CreateRunnerOptions = {}): ToolRunner {
  return createToolRunner({
    tools,
    pkhVersion,
    rSession: () => createRSession(options.r),
    // A warm session starts R as it is created, so it is created with the runner.
    startR: options.r?.warm === true ? "now" : "on-first-use",
    ...(options.library === undefined ? {} : { library: options.library }),
  });
}

export {
  initProject,
  openProject,
  PROJECT_LAYOUT,
  ProjectError,
  ProjectNotFoundError,
} from "./project/index.ts";
export type { AroundRun, Project, ProjectReader, RunRecord, RunVersions } from "./project/index.ts";
/** The Project's Dataset Origin (D30), without its rows: what the harness locks Strict mode on. */
export { readDatasetOrigin } from "./tools/index.ts";
/** Where the Project's Dataset files are, relative to its folder: what the harness flags shell reads of (D20). */
export { DATASET_FILES } from "./tools/index.ts";
export {
  RBridgeError,
  RCancelledError,
  REngineError,
  RMethodError,
  RNotFoundError,
  RTimeoutError,
} from "./rbridge/index.ts";
export type { REngineVersions, RSessionOptions } from "./rbridge/index.ts";
export {
  createToolRegistry,
  createToolRunner,
  defineTool,
  RerunError,
  ToolInputError,
  ToolOutputError,
  ToolPreviewError,
  UnknownToolError,
} from "./tool/index.ts";
export type {
  Confirmation,
  PreviewContext,
  RerunReport,
  RunDifference,
  RunOptions,
  RunToolOptions,
  Tool,
  ToolContext,
  ToolDefinition,
  ToolRegistry,
  ToolResult,
  ToolRunner,
  ToolRunnerOptions,
  VersionChange,
} from "./tool/index.ts";
export { applyFix, checkSetup, engineManifest, RequirementsError } from "./doctor/index.ts";
export { installation } from "./installation/index.ts";
export type { Installation } from "./installation/index.ts";
export type {
  CheckStatus,
  DoctorOptions,
  OperatingSystem,
  SetupAdvice,
  SetupCheck,
  SetupFix,
  SetupReport,
} from "./doctor/index.ts";
export { BLQ_MARKERS, DATASET_ORIGINS, DOSE_ROUTES, STANDARD_COLUMNS } from "./dataset/index.ts";
export type { DatasetOrigin, DoseRoute, StandardColumn } from "./dataset/index.ts";
/** The fitted Models a Run holds, found by Model reference ("0007", "0012/two-cmt"). */
export {
  failedCandidatesIn,
  findFittedModel,
  fittedModelsIn,
  formatModelReference,
  parseModelReference,
  resolveInRun,
} from "./model/index.ts";
export type { FailedCandidate, ModelInRun, ModelReference } from "./model/index.ts";
/** The Published Model library (D43): each drug's targets and practical Regimens, and its Models. */
export { loadLibrary } from "./published/index.ts";
export type { Library, LibraryDrug } from "./published/index.ts";
export { parseImportMapping } from "./tools/index.ts";
/** The Project's Model History and Current Model, from its Run records (D14). */
export { readModelHistory } from "./tools/index.ts";
export type {
  FittedModel,
  ModelHistory,
  ModelHistoryLine,
  ModelHistoryNode,
  ModelSelection,
} from "./model/index.ts";
export type {
  CompareModelsOutput,
  CovariateSearchOutput,
  CovariateSearchPreview,
  DatasetProfile,
  FileProfile,
  DiagnoseModelOutput,
  DiagnosticSummary,
  FitCustomModelOutput,
  FitModelOutput,
  FitModelsOutput,
  ImportDatasetOutput,
  ImportDatasetPreview,
  ImportMapping,
  IndividualizeDoseOutput,
  NcaOutput,
  ReportOutput,
  SelectModelOutput,
  PublishedModelsOutput,
  SimulateRegimenOutput,
} from "./tools/index.ts";
