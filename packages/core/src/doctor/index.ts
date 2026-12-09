export { applyFix, checkSetup } from "./lib/doctor.ts";
export type { DoctorOptions } from "./lib/doctor.ts";
export type { Machine, MachineState, RState } from "./lib/machine.ts";
export { engineManifest, RequirementsError } from "./lib/requirements.ts";
export type { EngineManifest } from "./lib/requirements.ts";
export type {
  CheckStatus,
  FixStep,
  OperatingSystem,
  SetupAdvice,
  SetupCheck,
  SetupFix,
  SetupReport,
} from "./lib/setup.ts";
