// Token and cost counting for one session.
import { costOf, type Price, type Usage } from "../../providers/index.ts";
import type { SessionUsage } from "../events.ts";

const NO_TOKENS: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

export class UsageCounter {
  readonly #price: Price | null;
  #tokens: Usage = NO_TOKENS;
  #cost = 0;
  #lastRequestCost = 0;

  constructor(price: Price | null) {
    this.#price = price;
  }

  /** Whether costs are known; without a price only tokens are counted. */
  get priced(): boolean {
    return this.#price !== null;
  }

  get total(): SessionUsage {
    return { tokens: this.#tokens, cost: this.#price === null ? null : this.#cost };
  }

  /** The cost of the last request, as an estimate of the next one's: the conversation only grows. */
  get lastRequestCost(): number {
    return this.#lastRequestCost;
  }

  add(usage: Usage): void {
    this.#tokens = {
      inputTokens: this.#tokens.inputTokens + usage.inputTokens,
      outputTokens: this.#tokens.outputTokens + usage.outputTokens,
      cacheReadTokens: this.#tokens.cacheReadTokens + usage.cacheReadTokens,
      cacheWriteTokens: this.#tokens.cacheWriteTokens + usage.cacheWriteTokens,
    };
    if (this.#price !== null) {
      this.#lastRequestCost = costOf(usage, this.#price);
      this.#cost += this.#lastRequestCost;
    }
  }
}
