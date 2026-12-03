/**
 * How a connection's vendor kit reaches the network. Tests replace `fetch`
 * with one that replays recorded HTTP exchanges.
 */
export interface Transport {
  readonly fetch?: typeof globalThis.fetch;
  /** Retries the kit makes itself on rate limits, overload and dropped connections. */
  readonly maxRetries?: number;
}
