// The report Tool (D21, D38): an NCA Run's report in Markdown and
// self-contained HTML, through the Tool runner with real R, where every
// number traces to a Run output.
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createRunner, type Project, type RunRecord, type ToolRunner } from "@pkh/core";
import { projectWith, writeDataset, type Subject } from "./nca-fixtures.ts";

let runner: ToolRunner;
beforeAll(() => {
  runner = createRunner();
});
afterAll(async () => {
  await runner.close();
});

/**
 * Subject 1 has a BLQ sample before Cmax and one trailing; subject 2 has only
 * two samples after Cmax, so its λz is not estimated and it is flagged.
 */
const subjects: readonly Subject[] = [
  {
    id: 1,
    dose: 100,
    samples: [
      [0.5, "<0.5"],
      [1, 4],
      [2, 8],
      [4, 4],
      [6, 2],
      [8, 1],
      [12, "<0.5"],
    ],
  },
  {
    id: 2,
    dose: 100,
    samples: [
      [1, 3],
      [2, 9.5],
      [4, 5.1],
      [8, 1.7],
    ],
  },
  {
    id: 3,
    dose: 100,
    samples: [
      [1, 5],
      [2, 7],
      [4, 3.4],
      [6, 1.8],
      [8, 0.8],
      [12, 0.21],
    ],
  },
];

async function succeeded(run: Promise<RunRecord>): Promise<RunRecord> {
  const record = await run;
  expect(record.status, record.error?.message).toBe("succeeded");
  return record;
}

const read = (project: Project, path: string) => readFile(join(project.root, path), "utf8");

/** The value a JSON pointer names in a Run record. */
function at(record: unknown, pointer: string): unknown {
  return pointer
    .split("/")
    .slice(1)
    .map((step) => step.replace(/~1/g, "/").replace(/~0/g, "~"))
    .reduce<unknown>((value, step) => (value as Record<string, unknown>)[step], record);
}

describe.runIf(inject("rAvailable"))("the NCA report", () => {
  let project: Project;
  let nca: RunRecord;
  let report: RunRecord;
  let markdown: string;
  let html: string;

  beforeAll(async () => {
    project = await projectWith(runner, await writeDataset(subjects));
    nca = await succeeded(
      runner.run(project, "nca", {
        blqRule: "zero-then-missing",
        lambdaZPoints: [{ id: 3, times: [6, 8, 12] }],
      }),
    );
    report = await succeeded(runner.run(project, "report", { run: nca.id }));
    markdown = await read(project, `reports/nca-${nca.id}.md`);
    html = await read(project, `reports/nca-${nca.id}.html`);
  });

  test("is built as a Run that names the nca Run, writing Markdown, HTML and plots", () => {
    expect(report.tool.name).toBe("report");
    expect(report.input).toEqual({ run: nca.id });
    expect(report.output).toMatchObject({
      source: { run: nca.id, tool: "nca", toolVersion: nca.tool.version },
      files: {
        markdown: `reports/nca-${nca.id}.md`,
        html: `reports/nca-${nca.id}.html`,
        figures: [`reports/nca-${nca.id}/individual.svg`, `reports/nca-${nca.id}/mean.svg`],
      },
    });
    expect(report.files).toEqual(
      expect.arrayContaining([`reports/nca-${nca.id}.md`, `reports/nca-${nca.id}/mean.svg`]),
    );
    expect(report.datasetFingerprint).toBe(nca.datasetFingerprint);
    expect(report.versions.r).not.toBeNull();
  });

  test("every number in the HTML traces to a Run output", async () => {
    const spans = [
      ...html.matchAll(
        /<span class="ref" data-run="(\d+)" data-path="([^"]*)"( data-show="key")? title="[^"]*">([^<]*)<\/span>/g,
      ),
    ];
    expect(spans.length).toBeGreaterThan(100);
    const records = new Map<string, unknown>();
    for (const [, run = "", pointer = "", key, text = ""] of spans) {
      if (!records.has(run)) {
        records.set(run, JSON.parse(await read(project, `runs/${run}/run.json`)) as unknown);
      }
      const record = records.get(run);
      const value = at(record, pointer);
      const where = `Run ${run} ${pointer}`;
      if (key !== undefined) {
        expect(value, where).not.toBeUndefined();
        expect(pointer.split("/").at(-1), where).toBe(text);
      } else if (value === null) {
        expect(text, where).toBe("NC");
      } else if (typeof value === "number") {
        expect(Math.abs(Number(text) - value), where).toBeLessThanOrEqual(5e-4 * Math.abs(value));
      } else {
        expect(text, where).toBe(value);
      }
    }
    const rest = html
      .replace(/<style>[\s\S]*?<\/style>/, "")
      .replace(/<span class="ref"[^>]*>[^<]*<\/span>/g, "")
      .replace(/<[^>]*>/g, "");
    expect(rest).not.toMatch(/[0-9]/);
  });

  test("every number in the Markdown is one the HTML traces", () => {
    const traced = [...html.matchAll(/<span class="ref"[^>]*>([^<]*)<\/span>/g)]
      .map(([, text = ""]) => text)
      .sort((a, b) => b.length - a.length);
    let rest = markdown.replace(/\]\([^)]*\)/g, "]()");
    for (const text of traced) rest = rest.replace(text.replace(/[\\`*_[\]<>|#]/g, "\\$&"), "");
    expect(rest).not.toMatch(/[0-9]/);
  });

  test("states the options, flags, software versions and Dataset fingerprint", () => {
    const output = nca.output as { blqRule: { description: string } };
    expect(markdown).toContain("Route: extravascular");
    expect(markdown).toContain("AUC method: linear-up-log-down");
    expect(markdown).toContain(`BLQ rule: zero-then-missing: ${output.blqRule.description}`);
    expect(markdown).toContain(`Dataset fingerprint: ${String(nca.datasetFingerprint)}`);
    expect(markdown).toContain(`Subject 2: lambda-z-not-estimated`);
    expect(markdown).toContain(
      "except on the points the user chose (times after the dose): subject 3 at 6, 8, 12 h",
    );
    expect(markdown).toContain(`- PKNCA ${String(nca.versions.r?.packages.PKNCA)}`);
    expect(markdown).toContain(`- pk-harness ${nca.versions.pkh}`);
    expect(markdown).toMatch(/\| CL\/F \(L\/h\) \| 2 \|/);
  });

  test("embeds its plots, so the HTML is one self-contained file", async () => {
    const svg = await read(project, `reports/nca-${nca.id}/individual.svg`);
    expect(svg).toMatch(/<svg/);
    expect(html).toContain(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`);
    expect(html).not.toMatch(/(src|href)="(https?:)?\/\//);
    expect(markdown).toContain(`](nca-${nca.id}/individual.svg)`);
  });

  test("refuses a Run that is not an NCA, and an NCA of a Dataset since replaced", async () => {
    const notNca = await runner.run(project, "report", { run: "1" });
    expect(notNca.status).toBe("failed");
    expect(notNca.summary).toMatch(/Run 0001 is an import-dataset Run/);

    const replaced = await projectWith(runner, await writeDataset(subjects.slice(2)));
    const old = await succeeded(runner.run(replaced, "nca", {}));
    await succeeded(
      runner.run(replaced, "import-dataset", {
        file: await writeDataset(subjects.slice(1)),
        origin: "simulated",
        units: { TIME: "h", DV: "mg/L", AMT: "mg" },
      }),
    );
    const stale = await runner.run(replaced, "report", { run: old.id });
    expect(stale.status).toBe("failed");
    expect(stale.summary).toMatch(/The Dataset changed after Run 0002/);
  });
});

describe.runIf(inject("rAvailable"))("the steady-state NCA report", () => {
  test("reports the dosing interval, the infusion and the steady-state parameters", async () => {
    const project = await projectWith(
      runner,
      await writeDataset([
        {
          id: 1,
          dose: 100,
          doseTimes: [0, 12],
          samples: [
            [12, 2],
            [13, 8],
            [14, 7],
            [16, 5],
            [20, 3],
            [24, 2.1],
          ],
        },
      ]),
    );
    const nca = await succeeded(
      runner.run(project, "nca", { tau: 12, route: "iv-infusion", infusionDuration: 0.5 }),
    );
    await succeeded(runner.run(project, "report", { run: nca.id }));
    const markdown = await read(project, `reports/nca-${nca.id}.md`);

    expect(markdown).toContain("dosing interval τ 12 h");
    expect(markdown).toContain("Route: iv-infusion, each infusion over 0.5 h");
    expect(markdown).toMatch(/\| CLss \(L\/h\) \|/);
    expect(markdown).toMatch(/\| AUCτ \(/);
    expect(markdown).toContain("Accumulation index");
  });

  test("names each subject's infusion duration when the Dataset's DUR column gives different ones", async () => {
    const subject = (id: number, duration: number) => ({
      id,
      dose: 100,
      doseTimes: [0, 12],
      duration,
      samples: [
        [12, 2],
        [13, 8],
        [16, 5],
        [24, 2.1],
      ] as const,
    });
    const project = await projectWith(
      runner,
      await writeDataset([subject(1, 0.5), subject(2, 1)]),
      {
        route: "iv-infusion",
      },
    );
    const nca = await succeeded(runner.run(project, "nca", { tau: 12 }));
    await succeeded(runner.run(project, "report", { run: nca.id }));
    const markdown = await read(project, `reports/nca-${nca.id}.md`);

    expect(markdown).toContain(
      "Route: iv-infusion, each subject's infusion over its own duration: subject 1 0.5 h; subject 2 1 h",
    );
  });
});
