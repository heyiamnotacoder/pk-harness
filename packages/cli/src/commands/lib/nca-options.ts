import { parseArgs } from "node:util";
import { UsageError } from "./usage.ts";

const LAMBDA_Z_EXAMPLE = "--lambda-z 3=8,12,24";

/** Read one `--lambda-z ID=t1,t2,t3` value: a subject ID and times after its dose. */
function lambdaZPoint(value: string): { id: number; times: number[] } {
  const [id, times, ...rest] = value.split("=").map((part) => part.trim());
  const numbers = (text: string) =>
    text.split(",").map((item) => (item.trim() === "" ? Number.NaN : Number(item)));
  const parsed = { id: Number(id), times: numbers(times ?? "") };
  if (
    id === "" ||
    rest.length > 0 ||
    !Number.isFinite(parsed.id) ||
    !parsed.times.every(Number.isFinite)
  ) {
    throw new UsageError(
      `--lambda-z takes a subject ID and times after its dose, such as ${LAMBDA_Z_EXAMPLE}; got "${value}".`,
    );
  }
  return parsed;
}

function lambdaZPoints(values: readonly string[]): { id: number; times: number[] }[] {
  const points = values.map(lambdaZPoint);
  const ids = points.map((point) => point.id);
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  if (repeated !== undefined) {
    throw new UsageError(
      `--lambda-z is given twice for subject ${String(repeated)}; give it once.`,
    );
  }
  return points;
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
