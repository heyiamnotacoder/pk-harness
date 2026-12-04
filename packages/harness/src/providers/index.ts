// The providers module: one interface to every language-model provider (ADR-0005).
export * from "./contract.ts";
export { connect, type ConnectionConfig, type ConnectOptions } from "./lib/connect.ts";
export { COMPATIBLE_SERVICES, type CompatibleServiceId } from "./lib/services.ts";
export type { Transport } from "./lib/transport.ts";
export { BUILT_IN_PRICES, costOf, type PriceTable } from "./lib/prices.ts";
