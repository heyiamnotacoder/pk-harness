// The policy module: the data boundary (ADR-0002) and what the Agent may do (D15, D32).
export { runForAgent, type RunForAgent } from "./lib/data-boundary.ts";
export {
  decide,
  type Decision,
  type PermissionMode,
  type RequestedAction,
} from "./lib/decide.ts";
