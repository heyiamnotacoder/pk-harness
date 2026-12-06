import { parseArgs } from "node:util";
import { defined, number, UsageError } from "./usage.ts";

const EFFECT = /^([A-Za-z0-9]+)~([^:]+):([a-z]+)(?:@(.+))?$/;

const EXAMPLE = "--effect CL~WT:power or --effect VC~SEX:categorical@0";

/** "CL~WT:power", "VC~AGE:linear@40" or "CL~SEX:categorical@0" as a covariate effect. */
function parseEffect(text: string) {
  const match = EFFECT.exec(text.trim());
  const [, parameter, column, form, reference] = match ?? [];
  if (parameter === undefined || column === undefined || form === undefined) {
    throw new UsageError(
      `--effect takes PARAMETER~COLUMN:FORM[@REFERENCE], such as ${EXAMPLE}; got "${text}".`,
    );
  }
  return {
    parameter,
    column,
    form,
    ...(reference === undefined
      ? {}
      : {
          reference:
            reference === "median"
              ? reference
              : number(reference, "effect", "a reference value or median after @"),
        }),
  };
}

/**
 * Turn `pkh covariates MODEL --effect ... [options]` into the
 * covariate-search Tool's input. The Tool validates it.
 */
export function parseCovariateOptions(args: readonly string[]): unknown {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      effect: { type: "string", multiple: true },
      forward: { type: "string" },
      backward: { type: "string" },
      "infusion-duration": { type: "string" },
      "time-limit": { type: "string" },
    },
  });
  const [base, ...extra] = positionals;
  if (base === undefined || extra.length > 0 || values.effect === undefined) {
    throw new UsageError(
      `pkh covariates takes the base Model and the effects to test, such as \`pkh covariates 0007 ${EXAMPLE}\`.`,
    );
  }
  return defined({
    basedOn: base,
    effects: values.effect.map(parseEffect),
    forward: number(values.forward, "forward", "a p-value"),
    backward: number(values.backward, "backward", "a p-value"),
    infusionDuration: number(
      values["infusion-duration"],
      "infusion-duration",
      "a time in the Dataset's TIME unit",
    ),
    timeLimitMinutes: number(values["time-limit"], "time-limit", "a number of minutes"),
  });
}
