// The providers module: one interface to every language-model provider (ADR-0005).
export * from "./contract.ts";
export type { ConnectionConfig } from "./lib/config.ts";
export { connect, type ConnectOptions } from "./lib/connect.ts";
export { chooseConnection, PROVIDER_NAMES, type ConnectionChoice } from "./lib/choose.ts";
export { COMPATIBLE_SERVICES, type CompatibleServiceId } from "./lib/services.ts";
export type { Transport } from "./lib/transport.ts";
export { BUILT_IN_PRICES, costOf, type PriceTable } from "./lib/prices.ts";
export { BUILT_IN_CONTEXT_WINDOWS, type ContextWindowTable } from "./lib/context-windows.ts";
