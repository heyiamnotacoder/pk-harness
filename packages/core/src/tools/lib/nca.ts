import { z } from "zod";
import { multiplyUnits } from "../../units/index.ts";
import { defineTool } from "../../tool/index.ts";
import { readProjectDataset } from "./project-dataset.ts";

/** The Dataset columns NCA sends to R. */
const NCA_COLUMNS = ["ID", "TIME", "DV", "AMT", "EVID", "MDV"] as const;

const parameter = z.number().nullable();

/** What the pkharness R engine's `nca` method returns. */
const engineResult = z.object({
  subjects: z.array(
    z.object({ id: z.number(), cmax: parameter, tmax: parameter, auclast: parameter }),
  ),
});

const output = z.object({
  units: z.object({ cmax: z.string(), tmax: z.string(), auclast: z.string() }),
  subjects: engineResult.shape.subjects,
});

/** The output of the nca Tool. */
export type NcaOutput = z.output<typeof output>;

export const nca = defineTool({
  name: "nca",
  description:
    "Non-compartmental analysis of the Project's Dataset with PKNCA: Cmax, Tmax and AUClast (linear trapezoidal rule) for each subject, with units.",
  version: "0.1.0",
  input: z.object({}).strict(),
  output,
  async execute(_input, { project, r, signal }) {
    const { dataset, fingerprint } = await readProjectDataset(project);
    const unitOf = (name: string) => {
      const unit = dataset.columns.find((column) => column.name === name)?.unit;
      if (unit === undefined || unit === null)
        throw new Error(`The Dataset's ${name} column has no unit.`);
      return unit;
    };
    const time = unitOf("TIME");
    const concentration = unitOf("DV");
    const data = Object.fromEntries(NCA_COLUMNS.map((name) => [name, dataset.values[name] ?? []]));
    const result = engineResult.parse(
      await r.call("nca", { data }, signal === undefined ? {} : { signal }),
    );
    return {
      output: {
        units: {
          cmax: concentration.symbol,
          tmax: time.symbol,
          auclast: multiplyUnits(time, concentration).symbol,
        },
        subjects: result.subjects,
      },
      summary: `Cmax, Tmax and AUClast for ${String(result.subjects.length)} subjects`,
      datasetFingerprint: fingerprint,
    };
  },
  // Per-subject results under the Dataset's pseudonymous IDs (ADR-0002).
  agentView: (result) => result,
});
