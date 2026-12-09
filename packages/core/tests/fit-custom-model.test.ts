// The fit-custom-model Tool with real R (ADR-0007): a Custom Model's text is
// parsed and checked against the allow-list, never run as R code; refused
// text names its line and the reason before nlmixr2 sees it, and a checked
// transit-compartment Model fits a simulated Dataset.
import { execFile } from "node:child_process";
import { access, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import {
  createRunner,
  initProject,
  readModelHistory,
  tools,
  type FitCustomModelOutput,
  type Project,
  type ToolRunner,
} from "@pkh/core";
import { relative } from "./nca-fixtures.ts";
import { FIT_TIMEOUT_MS, ORAL, simulate, TRANSIT, type Population } from "./fit-model-fixtures.ts";

const cache = await mkdtemp(join(tmpdir(), "pkh-model-cache-"));
let runner: ToolRunner;
beforeAll(() => {
  runner = createRunner({ r: { env: { ...process.env, PKH_MODEL_CACHE: cache } } });
});
afterAll(async () => {
  await runner.close();
});

async function oralProject(population: Population): Promise<Project> {
  const project = await initProject(await mkdtemp(join(tmpdir(), "pkh-custom-")));
  const run = await runner.run(project, "import-dataset", {
    file: await simulate(population),
    origin: "simulated",
    units: { TIME: "h", DV: "mg/L", AMT: "mg", WT: "kg" },
    route: "extravascular",
  });
  expect(run.status, run.error?.message).toBe("succeeded");
  return project;
}

/** A Custom Model with three transit compartments, weight on CL, as the Agent would write it. */
const TRANSIT_MODEL = `function() {
  ini({
    tktr <- log(2); label("Transit rate constant (1/h)")
    tcl <- log(4)
    tv <- log(40)
    eta.cl ~ 0.1
    eta.v ~ 0.1
    prop.sd <- c(0, 0.2)
  })
  model({
    ktr <- exp(tktr)
    cl <- exp(tcl + eta.cl) * (WT / 70)^0.75
    v <- exp(tv + eta.v)
    d/dt(depot) <- -ktr * depot
    d/dt(transit1) <- ktr * depot - ktr * transit1
    d/dt(transit2) <- ktr * transit1 - ktr * transit2
    d/dt(transit3) <- ktr * transit2 - ktr * transit3
    d/dt(central) <- ktr * transit3 - cl / v * central
    cp <- central / v
    cp ~ prop(prop.sd)
  })
}`;

/** A one-line model() whose cp line is replaced, to try one construct. */
const withLine = (line: string, ini = "a <- 1") =>
  `function() {\n  ini({ ${ini} })\n  model({\n    cp <- a\n    ${line}\n    cp ~ add(a)\n  })\n}`;

describe.runIf(inject("rAvailable"))("refusing a Custom Model before nlmixr2 sees it", () => {
  let project: Project;
  beforeAll(async () => {
    project = await oralProject(ORAL);
  });

  test.each([
    [
      "system()",
      withLine('x <- system("ls")'),
      5,
      "system() is not a function a Custom Model may call.",
    ],
    ["reading a file", withLine('x <- readLines("data.csv")'), 5, "readLines() is not a function"],
    ["file() in ini()", withLine("x <- a", 'a <- file("data.csv")'), 2, "file() is not a function"],
    ["::", withLine("x <- base::exp(a)"), 5, "`::` reaches into an R package"],
    ["$", withLine("x <- a$b"), 5, "`$` takes a part of an R object"],
    ["@", withLine("x <- a@b"), 5, "`@` takes a slot of an R object"],
    ["backticks", withLine("x <- `exp`(a)"), 5, "Backticks (`) are not allowed"],
    // A string in a call's place is parsed as a name: refused from the tree all the same.
    [
      '"::" by name',
      withLine('x <- "::"(base, system)("ls")'),
      5,
      "`::` reaches into an R package",
    ],
    ['"$" by name', withLine('x <- "$"(a, b)'), 5, "`$` takes a part of an R object"],
    [
      "a string as a function name",
      withLine('x <- "exp"(a)'),
      5,
      "A string is allowed only as the text of label()",
    ],
    [
      "a string outside label()",
      withLine('x <- "text"'),
      5,
      "A string is allowed only as the text of label()",
    ],
    [
      "an unknown function",
      withLine("x <- foo(a)"),
      5,
      "foo() is not a function a Custom Model may call.",
    ],
    [
      "an unknown name",
      withLine("x <- a * HT"),
      5,
      "HT is not a parameter, random effect, state or variable",
    ],
    ["indexing", withLine("x <- a[1]"), 5, "`[` is not part of the model language"],
    [
      "a function",
      withLine("x <- function() 1"),
      5,
      "`function` is not part of the model language",
    ],
    [
      "code outside the blocks",
      `function() {\n  ini({ a <- 1 })\n  model({ cp <- a; cp ~ add(a) })\n  system("ls")\n}`,
      4,
      "The function holds only an ini({ ... }) block and a model({ ... }) block.",
    ],
    [
      "code outside the function",
      `x <- 1\n${withLine("x <- a")}`,
      2,
      "A Custom Model is one function",
    ],
    ["invalid syntax", "function() {\n  ini({ a <- })\n}", 2, "This is not valid R syntax"],
  ])("that calls %s", async (_, code, line, reason) => {
    const run = await runner.run(project, "fit-custom-model", { model: code });
    expect(run.status).toBe("failed");
    expect(run.error?.message).toContain("This Custom Model cannot be fitted:");
    expect(run.error?.message).toContain(`- line ${String(line)}: ${reason}`);
  });

  test("every refusal, each on its own line", async () => {
    const code = [
      "function() {",
      "  ini({ a <- 1 })",
      "  model({",
      "    x <- base::exp(a)",
      '    y <- system("ls")',
      "    cp <- a",
      "    cp ~ add(a)",
      "  })",
      "}",
    ].join("\n");
    const run = await runner.run(project, "fit-custom-model", { model: code });
    expect(run.error?.message).toBe(
      [
        "This Custom Model cannot be fitted:",
        "- line 4: `::` reaches into an R package; a Custom Model may only use nlmixr2's model language.",
        "- line 5: A string is allowed only as the text of label() in ini().",
        "- line 5: system() is not a function a Custom Model may call.",
      ].join("\n"),
    );
  });

  test("nothing in a refused model runs, in the Tool or in R's own fitting method", async () => {
    const marker = join(await mkdtemp(join(tmpdir(), "pkh-custom-marker-")), "ran");
    const code = withLine(`x <- system("touch ${marker}")`, `a <- file.create("${marker}")`);
    const run = await runner.run(project, "fit-custom-model", { model: code });
    expect(run.status).toBe("failed");
    // R's fitting method checks the text again, whatever Node checked.
    const fitted = promisify(execFile)("Rscript", [
      "--no-echo",
      "-e",
      `pkharness:::fit_custom_model(list(code = ${JSON.stringify(code)}, columns = list()))`,
    ]);
    await expect(fitted).rejects.toThrow(/This Custom Model cannot be fitted:/);
    await expect(access(marker)).rejects.toThrow();
  });

  test("a model that passes the check names the Dataset columns it uses", async () => {
    expect(await checkInR(TRANSIT_MODEL, ["WT", "HT"])).toEqual({
      refused: null,
      columns: ["WT"],
    });
  });

  describe("properties of the compartments linCmt() solves", () => {
    // fit-model writes alag(<dose compartment>) <- tlag beside cp <- linCmt()
    // for an absorption lag, and diagnose-model rebuilds that model.R through
    // this check.
    const linCmtModel = (absorbed: boolean, lag: string) =>
      [
        "function() {",
        `  ini({ ${absorbed ? "tka <- 0.4; " : ""}tcl <- 1; tv <- 3.4; ttlag <- -1.6; eta.cl ~ 0.1; add.sd <- 0.5 })`,
        "  model({",
        ...(absorbed ? ["    ka <- exp(tka)"] : []),
        "    cl <- exp(tcl + eta.cl)",
        "    v <- exp(tv)",
        "    tlag <- exp(ttlag)",
        `    ${lag} <- tlag`,
        "    cp <- linCmt()",
        "    cp ~ add(add.sd)",
        "  })",
        "}",
      ].join("\n");

    test.each([
      ["depot, with first-order absorption", linCmtModel(true, "alag(depot)")],
      ["central, without absorption", linCmtModel(false, "alag(central)")],
    ])(
      "allows a lag on %s, and doses still enter rxode2's default compartment",
      async (_, code) => {
        expect(await checkInR(code, [])).toEqual({ refused: null, columns: [] });
        const inspected = await rJson(
          `list(dose = pkharness:::inspect_custom_model(${JSON.stringify(code)}, character(0))$doseCompartment)`,
        );
        expect(inspected).toEqual({ dose: null });
      },
    );

    test("refuses depot when linCmt() has none, and a bare compartment name", async () => {
      expect((await checkInR(linCmtModel(false, "alag(depot)"), [])).refused).toContain(
        "- line 7: On the left of <- in model() is a variable, d/dt(state), state(0) or a property such as alag(state).",
      );
      expect((await checkInR(linCmtModel(true, "depot(0)"), [])).refused).toContain(
        "- line 8: On the left of <- in model() is a variable",
      );
    });
  });
});

/** The result of the Custom Model check in R, as JSON. */
async function checkInR(
  code: string,
  columns: readonly string[],
): Promise<Record<string, unknown>> {
  const list = `list(${columns.map((c) => JSON.stringify(c)).join(", ")})`;
  return rJson(
    `pkharness:::check_custom_model(list(code = ${JSON.stringify(code)}, columns = ${list}))`,
  );
}

async function rJson(expression: string): Promise<Record<string, unknown>> {
  const { stdout } = await promisify(execFile)("Rscript", [
    "--no-echo",
    "-e",
    `cat(jsonlite::toJSON(${expression}, auto_unbox = TRUE, null = "null"))`,
  ]);
  return JSON.parse(stdout) as Record<string, unknown>;
}

describe.runIf(inject("fitAvailable"))(
  "fitting a Custom Model",
  { timeout: FIT_TIMEOUT_MS },
  () => {
    test("recovers a transit-compartment Model and marks it custom", async () => {
      const project = await oralProject(TRANSIT);
      const run = await runner.run(project, "fit-custom-model", {
        model: TRANSIT_MODEL,
        label: "transit-3",
        basedOn: "0002",
      });
      expect(run.status, run.error?.message).toBe("succeeded");
      const output = run.output as FitCustomModelOutput;
      const back = (name: string) =>
        output.parameters.find((p) => p.name === name)?.backTransformed;
      // 24 subjects with 30% and 20% variability: typical values within 15%.
      expect(relative(back("tktr") ?? 0, 3)).toBeLessThan(0.15);
      expect(relative(back("tcl") ?? 0, 5)).toBeLessThan(0.15);
      expect(relative(back("tv") ?? 0, 50)).toBeLessThan(0.15);
      expect(relative(back("prop.sd") ?? 0, 0.1)).toBeLessThan(0.25);
      expect(output.parameters[0]).toMatchObject({
        name: "tktr",
        label: "Transit rate constant (1/h)",
        fixed: false,
      });
      expect(output.randomEffects.map((e) => e.name)).toEqual(["eta.cl", "eta.v"]);
      expect(output.fittedModel).toMatchObject({
        label: "transit-3",
        description: "Custom Model transit-3",
        custom: true,
        code: TRANSIT_MODEL,
        basedOn: "0002",
        estimation: { method: "focei", seed: null },
        subjects: 24,
        observations: 264,
      });
      // The Model History lists it as a Custom Model, with no Specification.
      const node = (await readModelHistory(project)).models.find((m) => m.run === run.id);
      expect(node?.fittedModel?.custom).toBe(true);
      expect(node?.specification).toBeNull();
      expect(output.units).toEqual({ time: "h", concentration: "mg/L", amount: "mg" });
      // cl is computed from WT, so its per-subject values would carry the
      // Dataset's weights: only v, from θ and η alone, is given (ADR-0002).
      expect(Object.keys(output.individualParameters[0]?.values ?? {})).toEqual(["v"]);
      expect(Object.keys(output.individualParameters[0]?.randomEffects ?? {})).toEqual([
        "eta.cl",
        "eta.v",
      ]);
      expect(output.doseCompartment).toBe("depot");
      // Between-subject variability, simulated with SDs 0.3 and 0.2 (CV 30.7%
      // and 20.2%), is less certain with 24 subjects: within 30%.
      const cv = (name: string) =>
        output.parameters.find((p) => p.name === name)?.variability?.cv ?? 0;
      expect(relative(cv("tcl"), 100 * Math.sqrt(Math.exp(0.3 ** 2) - 1))).toBeLessThan(0.3);
      expect(relative(cv("tv"), 100 * Math.sqrt(Math.exp(0.2 ** 2) - 1))).toBeLessThan(0.3);
      expect(run.summary).toMatch(/^FOCEi fit of a Custom Model to 24 subjects: OFV /);
      expect(run.runFiles).toContain(`runs/${run.id}/model.R`);
      expect(await project.readText(`runs/${run.id}/model.R`)).toMatch(/A Custom Model/);

      // The Agent sees aggregates, the text and per-subject values, never a record's value.
      const view = JSON.stringify(tools.get("fit-custom-model")?.agentView(output));
      const predictions = (await project.readText(`runs/${run.id}/predictions.csv`)).split("\n");
      for (const row of predictions.slice(1, 40)) {
        for (const value of row.split(",").slice(2)) {
          if (value !== "" && Number(value) !== 0) expect(view).not.toContain(value);
        }
      }
    });
  },
);
