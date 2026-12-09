import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const drug = {
  format: 1,
  drug: "testmycin",
  name: "Testmycin",
  route: "iv-infusion",
  targets: [
    {
      target: {
        name: "auc24",
        metric: "auc",
        window: "last-24h",
        minimum: { value: 400, unit: "mg*h/L" },
        maximum: { value: 600, unit: "mg*h/L" },
      },
      source: { citation: "A guideline, 2020." },
    },
  ],
  regimens: {
    intervals: [{ value: 12, unit: "h" }],
    doseStep: { value: 250, unit: "mg" },
    minimumDose: { value: 250, unit: "mg" },
    maximumDose: { value: 3000, unit: "mg" },
    infusion: {
      minimumDuration: { value: 1, unit: "h" },
      maximumRate: { value: 1000, unit: "mg/h" },
    },
    source: { citation: "pk-harness default." },
  },
};

export const model = {
  format: 1,
  id: "smith-2001",
  drug: "testmycin",
  title: "Testmycin in adults",
  source: { citation: "Smith A. Testmycin. J Test 2001;1:1–10.", locations: { model: "Table 2" } },
  population: {
    description: "Adults on a general ward.",
    excluded: ["children"],
    ranges: [
      {
        of: "age",
        minimum: 18,
        maximum: 90,
        unit: "y",
        basis: "range",
        reported: "18–90 years",
        location: "Table 1",
      },
    ],
  },
  covariates: {
    CLCR: { derived: { formula: "cockcroft-gault", weight: "total" }, unit: "L/h" },
    WT: { input: "weight", unit: "kg" },
  },
  defaults: {},
  units: { time: "h", concentration: "mg/L", amount: "mg" },
  parameters: { cl: { unit: "L/h", description: "clearance" } },
  model: [
    "function() {",
    "  ini({",
    "    tcl <- fix(1)",
    "    tv <- fix(1)",
    "    eta.cl ~ fix(0.1)",
    "    add.sd <- fix(1)",
    "  })",
    "  model({",
    "    cl <- tcl * CLCR * exp(eta.cl)",
    "    v <- tv * WT",
    "    cp <- linCmt()",
    "    cp ~ add(add.sd)",
    "  })",
    "}",
  ],
  reproduces: [
    {
      kind: "parameter",
      name: "cl",
      at: { covariates: { CLCR: 6, WT: 70 } },
      value: 6,
      unit: "L/h",
      tolerance: 0.01,
      location: "p. 3",
    },
  ],
};

/** A library folder holding the given drug and Model files, by file name. */
export async function libraryWith(files: Record<string, unknown>): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "pkh-library-"));
  for (const [path, content] of Object.entries(files)) {
    const dir = join(folder, path.split("/")[0] ?? "");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(folder, path),
      typeof content === "string" ? content : JSON.stringify(content, null, 2),
    );
  }
  return folder;
}
