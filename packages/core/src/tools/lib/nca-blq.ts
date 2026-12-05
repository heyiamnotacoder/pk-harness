import { z } from "zod";
import { summarizeDataset, type Dataset } from "../../dataset/index.ts";

/**
 * Named rules for records below the limit of quantification (BLQ) in NCA.
 *
 * Import stores a BLQ record as DV 0 with BLQ 1 and, where stated, its limit
 * in LLOQ (D35). NCA handles each BLQ record by its position in the subject's
 * profile (after the last dose, at steady state) relative to the measurable
 * concentrations, those above zero and not BLQ: before the first one
 * (leading), between two (embedded) or after the last one (trailing). A rule
 * says what each position becomes; R applies it (r/R/nca-blq.R).
 */

/** What a BLQ record becomes: a concentration of 0, a missing one (left out), or half its LLOQ. */
const BLQ_HANDLINGS = ["zero", "missing", "lloq-half"] as const;
type BlqHandling = (typeof BLQ_HANDLINGS)[number];

interface BlqRuleDefinition {
  readonly leading: BlqHandling;
  readonly embedded: BlqHandling;
  readonly trailing: BlqHandling;
  /** What the rule does, in words, for the user and the Agent. */
  readonly description: string;
}

const BLQ_RULE_NAMES = [
  "zero-then-missing",
  "zero-then-lloq-half",
  "all-zero",
  "all-missing",
] as const;
type BlqRuleName = (typeof BLQ_RULE_NAMES)[number];

const BLQ_RULES: Record<BlqRuleName, BlqRuleDefinition> = {
  "zero-then-missing": {
    leading: "zero",
    embedded: "missing",
    trailing: "missing",
    description: "BLQ before the first measurable concentration as 0, later ones as missing",
  },
  "zero-then-lloq-half": {
    leading: "zero",
    embedded: "lloq-half",
    trailing: "lloq-half",
    description:
      "BLQ before the first measurable concentration as 0, later ones as LLOQ/2 (needs each record's LLOQ; a trailing one becomes Clast)",
  },
  "all-zero": {
    leading: "zero",
    embedded: "zero",
    trailing: "zero",
    description: "every BLQ as 0",
  },
  "all-missing": {
    leading: "missing",
    embedded: "missing",
    trailing: "missing",
    description: "every BLQ as missing",
  },
};

/** The rules and what each does, as the input's description and errors list them. */
const RULE_LIST = BLQ_RULE_NAMES.map((name) => `${name} (${BLQ_RULES[name].description})`).join(
  "; ",
);

export const blqRuleInput = z
  .enum(BLQ_RULE_NAMES)
  .optional()
  .describe(
    `How concentrations below the limit of quantification (BLQ), as marked at import, are handled: ${RULE_LIST}. Measurable concentrations are those above zero and not BLQ; the terminal phase (λz) is fitted on measurable concentrations only. Required when the Dataset has BLQ records.`,
  );

const handling = z.enum(BLQ_HANDLINGS);

/** The rule a Run used, with what it does in each position; null when the Dataset has no BLQ records and none was given. */
export const recordedBlqRule = z
  .object({
    name: z.enum(BLQ_RULE_NAMES),
    /** BLQ records before the subject's first measurable concentration. */
    leading: handling,
    /** BLQ records between two measurable concentrations. */
    embedded: handling,
    /** BLQ records after the subject's last measurable concentration. */
    trailing: handling,
    description: z.string(),
  })
  .nullable();
type RecordedBlqRule = z.output<typeof recordedBlqRule>;

/** What the rule does in each position, as R applies it (r/R/nca-blq.R). */
export function blqHandling({ leading, embedded, trailing }: NonNullable<RecordedBlqRule>) {
  return { leading, embedded, trailing };
}

/**
 * The rule to analyse with. A Dataset with BLQ records needs one the user
 * chose: NCA never applies a rule nobody chose.
 */
export function blqRuleFor(asked: BlqRuleName | undefined, dataset: Dataset): RecordedBlqRule {
  if (asked === undefined) {
    const { blq } = summarizeDataset(dataset);
    if (blq > 0) {
      throw new Error(
        `The Dataset has ${String(blq)} ${blq === 1 ? "record" : "records"} below the limit of quantification. Choose how NCA handles them with blqRule: ${RULE_LIST}.`,
      );
    }
    return null;
  }
  return { name: asked, ...BLQ_RULES[asked] };
}
