import { z } from "zod";

/** A number the R engine could not compute is null. */
export const value = z.number().nullable();

/**
 * Summary statistics as the R engine computes them (`summarise_values` in
 * r/R/nca.R), for NCA parameters across subjects and for Profile columns.
 */
export const statistics = z.object({
  n: z.number().int(),
  mean: value,
  sd: value,
  geometricMean: value,
  /** Arithmetic CV%: 100 · SD / mean. */
  cv: value,
  /** Geometric CV%: 100 · √(e^(SD of ln values)² − 1). */
  geometricCv: value,
  median: value,
  min: value,
  max: value,
});
