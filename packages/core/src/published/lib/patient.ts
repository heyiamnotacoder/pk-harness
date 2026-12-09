/**
 * One patient, as Dose Individualization takes them (D39): the inputs with
 * their units, the doses given and the measured levels. Times are a day and a
 * clock time, day 1 being the day of the first dose given here, so no
 * calendar date, name or identifier fits the schema and none can be recorded
 * (D36). R turns day and clock into hours since the first dose.
 */
import { z } from "zod";
import { amount, concentration, duration } from "../../regimen/index.ts";
import { parseUnit, UnitError } from "../../units/index.ts";
import { INPUTS, INPUT_NAMES, isInputName, type InputName } from "./inputs.ts";

/** A time of day on a day of treatment: { day: 2, clock: "08:00" }. */
export const treatmentTime = z
  .object({
    day: z
      .number()
      .int()
      .min(1)
      .max(365)
      .describe("Day of treatment; day 1 is the day of the first dose."),
    clock: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Give the clock time as HH:MM, 24-hour, such as 08:00.")
      .describe("24-hour local time, HH:MM."),
  })
  .strict();
export type TreatmentTime = z.output<typeof treatmentTime>;

/** One input's value: a quantity with its unit, a code or yes-or-no. */
export const inputValue = z.union([
  z.object({ value: z.number().nonnegative(), unit: z.string().trim().min(1) }).strict(),
  z.string(),
  z.boolean(),
]);

/** The patient's inputs, each checked against the shared vocabulary. */
export const patientInputs = z.record(z.string(), inputValue).superRefine((inputs, ctx) => {
  for (const [name, value] of Object.entries(inputs)) {
    if (!isInputName(name)) {
      ctx.addIssue({
        code: "custom",
        path: [name],
        message: `"${name}" is not a patient input; use ${INPUT_NAMES.join(", ")}.`,
      });
      continue;
    }
    const problem = inputProblem(name, value);
    if (problem !== null) ctx.addIssue({ code: "custom", path: [name], message: problem });
  }
});
export type PatientInputs = z.output<typeof patientInputs>;

function inputProblem(name: InputName, value: z.output<typeof inputValue>): string | null {
  const definition = INPUTS[name];
  switch (definition.kind) {
    case "quantity": {
      if (typeof value !== "object")
        return `Give ${name} as a value with its unit: ${definition.description}`;
      try {
        parseUnit(value.unit, { expect: definition.dimensions });
        return null;
      } catch (error) {
        if (error instanceof UnitError) return `${name}: ${error.message}`;
        throw error;
      }
    }
    case "code":
      return typeof value === "string" && (definition.values as readonly string[]).includes(value)
        ? null
        : `Give ${name} as one of ${definition.values.join(", ")}.`;
    case "boolean":
      return typeof value === "boolean" ? null : `Give ${name} as true or false.`;
  }
}

export const patient = z
  .object({
    inputs: patientInputs,
    doses: z
      .array(
        z
          .object({
            amount: amount,
            start: treatmentTime,
            infusionDuration: duration.optional(),
          })
          .strict(),
      )
      .default([]),
    levels: z
      .array(
        z
          .object({
            concentration: concentration
              .optional()
              .describe("Leave out for a level below the limit of quantification."),
            belowLimit: concentration
              .optional()
              .describe("For a level below the limit of quantification: the limit."),
            time: treatmentTime,
          })
          .strict()
          .refine(
            (level) => (level.concentration === undefined) !== (level.belowLimit === undefined),
            {
              error:
                "Give a level's concentration, or for a level below the limit of quantification its limit.",
            },
          ),
      )
      .default([]),
  })
  .strict();
export type Patient = z.output<typeof patient>;
