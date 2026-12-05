// The policy module: the data boundary (ADR-0002) and Permission Modes (D15, D30, D32).
export { runForAgent, type RunForAgent } from "./lib/data-boundary.ts";
export { decide, type Decision, type PolicyContext, type RequestedAction } from "./lib/decide.ts";
export {
  PERMISSION_MODES,
  permittedMode,
  type PermissionMode,
  type PermittedMode,
} from "./lib/modes.ts";
