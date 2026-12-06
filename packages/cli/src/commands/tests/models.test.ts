// `pkh models`, `pkh select` and `pkh compare` in process: the Model History
// as the user reads it, and choosing a Model only after confirming.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject, type Project } from "@pkh/core";
import { beforeEach, expect, inject, test } from "vitest";
import { runCli, type CliIo } from "../index.ts";

let project: Project;

beforeEach(async () => {
  project = await initProject(await mkdtemp(join(tmpdir(), "pkh-cli-models-")));
});

function terminal(answer?: boolean) {
  let out = "";
  let err = "";
  const asked: string[] = [];
  const io: CliIo = {
    cwd: project.root,
    stdout: (text) => (out += text),
    stderr: (text) => (err += text),
    ...(answer === undefined
      ? {}
      : {
          confirm: (question: string) => {
            asked.push(question);
            return Promise.resolve(answer);
          },
        }),
  };
  return { io, out: () => out, err: () => err, asked };
}

const SPEC = {
  format: 1,
  structure: { compartments: 1, absorption: "first-order", elimination: "linear" },
  parameters: { CL: { variability: {} }, VC: {}, KA: {} },
  residualError: { type: "proportional" },
};

async function recordFit(
  label: string,
  basedOn: string | null,
  objectiveFunction: number,
  covariates: object[] = [],
): Promise<string> {
  const record = await project.recordRun(
    {
      tool: { name: "fit-model", version: "0.1.0" },
      status: "succeeded",
      summary: "FOCEi fit",
      startedAt: "2026-12-06T00:00:00Z",
      finishedAt: "2026-12-06T00:00:01Z",
      input: {},
      output: {
        specification: { ...SPEC, covariates },
        fittedModel: {
          label,
          description: "One-compartment Model.",
          custom: false,
          basedOn,
          datasetFingerprint: "sha256:data",
          estimation: { method: "focei", seed: null },
          blq: null,
          objectiveFunction,
          aic: objectiveFunction + 10,
          bic: objectiveFunction + 20,
          estimatedParameters: 5 + covariates.length,
          subjects: 10,
          observations: 100,
        },
      },
      versions: { pkh: "0.0.0-test", r: null },
      datasetFingerprint: "sha256:data",
    },
    [],
  );
  return record.id;
}

test("pkh models shows the tree, and pkh select chooses a Model only once confirmed", async () => {
  const empty = terminal();
  expect(await runCli(["models"], empty.io)).toBe(0);
  expect(empty.out()).toBe("This Project has no fitted Models yet.\n");

  await recordFit("base", null, 120.5);
  await recordFit("WT on CL", "0001", 110.25);

  const declined = terminal(false);
  expect(await runCli(["select", "0002", "--reason", "Lower OFV."], declined.io)).toBe(1);
  expect(declined.asked).toEqual(["Make Model 0002 the Current Model? [y/N] "]);
  expect(declined.out()).toBe("Nothing changed.\n");

  const unattended = terminal();
  expect(await runCli(["select", "0002", "--reason", "Lower OFV."], unattended.io)).toBe(1);
  expect(unattended.err()).toMatch(/give --yes/);

  const confirmed = terminal(true);
  expect(await runCli(["select", "0002", "--reason", "Lower OFV."], confirmed.io)).toBe(0);
  expect(confirmed.out()).toContain("Run 0003 select-model: Model 0002 is the Current Model");

  const listed = terminal();
  expect(await runCli(["models"], listed.io)).toBe(0);
  expect(listed.out()).toBe(
    [
      "Model     Label     OFV     AIC     BIC     Estimated",
      "  0001    base      120.5   130.5   140.5   5",
      "*   0002  WT on CL  110.25  120.25  130.25  5",
      "",
      "* Current Model 0002, chosen in Run 0003: Lower OFV.",
      "",
    ].join("\n"),
  );
});

test.runIf(inject("rAvailable"))(
  "pkh compare shows both Models, the changes and the likelihood-ratio test",
  async () => {
    await recordFit("base", null, 120.5);
    await recordFit("WT on CL", "0001", 110.5, [
      { parameter: "CL", column: "WT", form: "power", reference: 70 },
    ]);

    const t = terminal();
    expect(await runCli(["compare", "0001", "0002"], t.io)).toBe(0);
    expect(t.err()).toBe("");
    expect(t.out()).toContain(
      "Run 0003 compare-models: Model 0002 against 0001: OFV change -10.00 (1 df, p = 0.0016)",
    );
    expect(t.out()).toContain("OFV                   120.5  110.5  -10");
    expect(t.out()).toContain("0002 is 0001 plus WT on CL (power): 1 degrees of freedom.");
    expect(t.out()).toContain("Likelihood-ratio test: statistic 10, p = 0.0015654.");
  },
);
