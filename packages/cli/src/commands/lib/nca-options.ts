import { parseArgs } from "node:util";
import { pairs, UsageError } from "./usage.ts";

/** Read `--lambda-z ID=t1,t2,t3` values into the nca Tool's lambdaZPoints. */
function lambdaZPoints(values: readonly string[]): { id: number; times: number[] }[] {
  return Object.entries(pairs(values, "lambda-z", "3=8,12,24")).map(([id, times]) => {
    const parsed = { id: Number(id), times: times.split(",").map((t) => Number(t.trim())) };
    if (!Number.isFinite(parsed.id) || parsed.times.some((t) => !Number.isFinite(t))) {
      throw new UsageError(
        `--lambda-z takes a subject ID and its observation times, such as --lambda-z 3=8,12,24; got "${id}=${times}".`,
      );
    }
    return parsed;
  });
}

/** Turn `pkh nca` arguments into the nca Tool's input. The Tool validates it. */
export function parseNcaOptions(args: readonly string[]): unknown {
  const { values } = parseArgs({
    args: [...args],
    options: {
      route: { type: "string" },
      "auc-method": { type: "string" },
      "lambda-z": { type: "string", multiple: true, default: [] },
    },
  });
  const points = lambdaZPoints(values["lambda-z"]);
  return {
    ...(values.route === undefined ? {} : { route: values.route }),
    ...(values["auc-method"] === undefined ? {} : { aucMethod: values["auc-method"] }),
    ...(points.length > 0 ? { lambdaZPoints: points } : {}),
  };
}
