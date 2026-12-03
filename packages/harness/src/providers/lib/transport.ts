/**
 * How a connection's vendor kit reaches the network. Tests replace `fetch`
 * with one that replays recorded HTTP exchanges.
 */
export interface Transport {
  readonly fetch?: typeof globalThis.fetch;
  /** Retries the kit makes itself on rate limits, overload and dropped connections. */
  readonly maxRetries?: number;
}

/** The transport as options for either vendor kit's client. */
export function kitOptions(transport: Transport): {
  fetch?: typeof globalThis.fetch;
  maxRetries?: number;
} {
  return {
    ...(transport.fetch === undefined ? {} : { fetch: transport.fetch }),
    ...(transport.maxRetries === undefined ? {} : { maxRetries: transport.maxRetries }),
  };
}
