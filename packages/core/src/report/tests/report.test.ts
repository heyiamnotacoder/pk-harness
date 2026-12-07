import { describe, expect, test } from "vitest";
import type { RunRecord } from "../../project/index.ts";
import {
  fillReport,
  narrative,
  line,
  ref,
  refKey,
  renderHtml,
  renderMarkdown,
  ReportError,
  type ReportTemplate,
} from "../index.ts";

/** A succeeded Run record holding `output`. */
function runWith(id: string, output: unknown): RunRecord {
  return {
    id,
    tool: { name: "nca", version: "0.5.0" },
    status: "succeeded",
    summary: "NCA",
    startedAt: "2026-12-05T01:00:00.000Z",
    finishedAt: "2026-12-05T01:00:02.000Z",
    input: {},
    output,
    versions: {
      pkh: "0.0.0",
      r: { version: "4.4.1", packages: { PKNCA: "0.12.1", nlmixr2: "3.0.0" } },
    },
    datasetFingerprint: "sha256:ab12",
    files: [],
    script: null,
    runFiles: [],
  };
}

const run = runWith("0003", {
  units: { cmax: "mg/L" },
  subjects: [
    { id: 1, cmax: 12.34567, tmax: 1 },
    { id: 12, cmax: 0.000123456, tmax: null },
  ],
  label: "CL/F | *bold*",
  flagged: [true, false],
});

const template: ReportTemplate = {
  title: line`NCA report of Run ${ref("0003", "id")}`,
  blocks: [
    { kind: "heading", content: ["Results"] },
    {
      kind: "paragraph",
      content: line`Made with PKNCA ${ref("0003", "versions", "r", "packages", "PKNCA")}.`,
    },
    {
      kind: "list",
      items: [
        line`${refKey("0003", "versions", "r", "packages", "nlmixr2")} ${ref("0003", "versions", "r", "packages", "nlmixr2")}`,
      ],
    },
    {
      kind: "table",
      header: [["ID"], line`Cmax (${ref("0003", "output", "units", "cmax")})`, ["Tmax"]],
      rows: [0, 1].map((i) => [
        [ref("0003", "output", "subjects", i, "id")],
        [ref("0003", "output", "subjects", i, "cmax")],
        [ref("0003", "output", "subjects", i, "tmax")],
      ]),
    },
    { kind: "paragraph", content: [ref("0003", "output", "label")] },
    { kind: "figure", file: "reports/nca-0003/individual.svg", caption: ["Every subject"] },
  ],
};

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>12</text></svg>`;

describe("a report filled from Run records", () => {
  const filled = fillReport(template, [run]);

  test("shows each referenced value: integers whole, others to 4 significant digits, missing as NC", () => {
    const markdown = renderMarkdown(filled, { path: "reports/nca-0003.md" });

    expect(markdown).toContain("# NCA report of Run 0003\n");
    expect(markdown).toContain("Made with PKNCA 0.12.1.");
    expect(markdown).toContain("- nlmixr2 3.0.0");
    expect(markdown).toContain(
      "| ID | Cmax (mg/L) | Tmax |\n| --- | --- | --- |\n| 1 | 12.35 | 1 |\n| 12 | 0.0001235 | NC |",
    );
  });

  test("every digit in the Markdown comes from a reference, apart from figure links", () => {
    const markdown = renderMarkdown(filled, { path: "reports/nca-0003.md" });
    const values = filled.values.map((value) => value.text).sort((a, b) => b.length - a.length);
    let rest = markdown.replace(/\]\([^)]*\)/g, "]()");
    for (const text of values) rest = rest.replace(text, "");

    expect(rest).not.toMatch(/[0-9]/);
    expect(filled.values).toContainEqual({
      kind: "value",
      show: "value",
      run: "0003",
      path: ["output", "subjects", 1, "cmax"],
      value: 0.000123456,
      text: "0.0001235",
    });
  });

  test("shows true and false as yes and no, traced like any value", () => {
    const yesNo = fillReport(
      {
        title: ["Report"],
        blocks: [
          {
            kind: "paragraph",
            content: line`${ref("0003", "output", "flagged", 0)}, ${ref("0003", "output", "flagged", 1)}`,
          },
        ],
      },
      [run],
    );
    expect(renderMarkdown(yesNo, { path: "reports/x.md" })).toContain("yes, no");
    expect(yesNo.values.map((value) => value.value)).toEqual([true, false]);
  });

  test("escapes Markdown in values and links figures relative to the report", () => {
    const markdown = renderMarkdown(filled, { path: "reports/nca-0003.md" });

    expect(markdown).toContain("CL/F \\| \\*bold\\*");
    expect(markdown).toContain("![Every subject](nca-0003/individual.svg)\n\n*Every subject*");
  });

  test("HTML is self-contained, escaped, and marks each value with the Run output it comes from", () => {
    const html = renderHtml(filled, {
      figures: new Map([["reports/nca-0003/individual.svg", svg]]),
    });

    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain("<title>NCA report of Run 0003</title>");
    expect(html).not.toMatch(/(src|href)="(https?:)?\/\//);
    expect(html).toContain(
      `src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}"`,
    );
    expect(html).toContain(">CL/F | *bold*</span>");
    expect(html).toContain(
      '<span class="ref" data-run="0003" data-path="/output/subjects/1/cmax" title="Run 0003: output.subjects.1.cmax">0.0001235</span>',
    );
    expect(html).toContain(
      '<span class="ref" data-run="0003" data-path="/versions/r/packages/nlmixr2" data-show="key" title="Run 0003: versions.r.packages.nlmixr2 (name)">nlmixr2</span>',
    );
  });

  test("HTML escapes text", () => {
    const filledLt = fillReport(
      { title: ["A <b> & c"], blocks: [{ kind: "paragraph", content: ["x < y"] }] },
      [],
    );
    const html = renderHtml(filledLt, { figures: new Map() });

    expect(html).toContain("<title>A &lt;b&gt; &amp; c</title>");
    expect(html).toContain("<p>x &lt; y</p>");
  });
});

describe("a report template", () => {
  test("may not type a number: literal text with a digit is refused", () => {
    const typed: ReportTemplate = {
      title: ["Report"],
      blocks: [{ kind: "paragraph", content: ["Cmax was 12 mg/L"] }],
    };

    expect(() => fillReport(typed, [run])).toThrow(ReportError);
    expect(() => fillReport(typed, [run])).toThrow(
      /"Cmax was 12 mg\/L".*reference to a Run output/,
    );
  });

  test("refuses digits of any script, but not labels such as R² and t½", () => {
    const arabic: ReportTemplate = {
      title: ["Report"],
      blocks: [{ kind: "paragraph", content: ["Cmax ١٢"] }],
    };
    const labels: ReportTemplate = {
      title: ["Report"],
      blocks: [{ kind: "paragraph", content: ["Adjusted R², t½"] }],
    };

    expect(() => fillReport(arabic, [run])).toThrow(ReportError);
    expect(() => fillReport(labels, [run])).not.toThrow();
  });

  test.each([
    [ref("0009", "id"), /no Run 0009/],
    [ref("0003", "output", "subjects", 5, "cmax"), /Run 0003 has no output\.subjects\.5\.cmax/],
    [ref("0003", "output", "units"), /output\.units is not a number, text or true\/false/],
    [refKey("0003", "output", "missing"), /Run 0003 has no output\.missing/],
  ])("refuses a reference that does not resolve to a value (%#)", (reference, message) => {
    const broken: ReportTemplate = {
      title: ["Report"],
      blocks: [{ kind: "paragraph", content: [reference] }],
    };

    expect(() => fillReport(broken, [run])).toThrow(message);
  });

  test("HTML refuses a figure it was not given", () => {
    const filled = fillReport(
      { title: ["Report"], blocks: [{ kind: "figure", file: "reports/x.svg", caption: ["X"] }] },
      [],
    );

    expect(() => renderHtml(filled, { figures: new Map() })).toThrow(/reports\/x\.svg/);
  });
});

describe("Agent narrative in a report (D21)", () => {
  const withSlots: ReportTemplate = {
    title: ["Report"],
    blocks: [
      narrative("summary", ["Summary"]),
      { kind: "paragraph", content: line`Run ${ref("0003", "id")}.` },
      narrative("discussion", ["Discussion"]),
    ],
  };

  test("fills the template's named sections with the Agent's text, marked as written by the Agent", () => {
    const filled = fillReport(withSlots, [run], {
      summary: "The Model describes the data well.\n\nIts residuals show no trend.",
    });
    const markdown = renderMarkdown(filled, { path: "reports/x.md" });
    const html = renderHtml(filled, { figures: new Map() });

    expect(markdown).toContain(
      "## Summary\n\n*Written by the Agent.*\n\nThe Model describes the data well.\n\nIts residuals show no trend.\n\nRun 0003.",
    );
    expect(html).toContain(
      '<section class="narrative" data-section="summary">\n<h2>Summary</h2>\n<p class="by">Written by the Agent.</p>\n<p>The Model describes the data well.</p>\n<p>Its residuals show no trend.</p>\n</section>',
    );
    // A section the Agent did not write is left out, heading and all.
    expect(markdown).not.toContain("Discussion");
    expect(filled.values).toHaveLength(1);
  });

  test("refuses narrative holding a digit, so numbers still come only from Runs", () => {
    expect(() => fillReport(withSlots, [run], { discussion: "Clearance was 2.5 L/h." })).toThrow(
      ReportError,
    );
    expect(() => fillReport(withSlots, [run], { discussion: "Clearance was 2.5 L/h." })).toThrow(
      /narrative section discussion holds a digit/i,
    );
    expect(() => fillReport(withSlots, [run], { summary: "Subject ٣ was flagged." })).toThrow(
      /digit/,
    );
  });

  test("refuses a section the template has no place for, naming the ones it has", () => {
    expect(() => fillReport(withSlots, [run], { methods: "Words." })).toThrow(
      /no narrative section methods: its sections are summary and discussion/,
    );
  });

  test("escapes Markdown and HTML in narrative", () => {
    const filled = fillReport(withSlots, [run], { summary: "CL <b> & *V*" });

    expect(renderMarkdown(filled, { path: "reports/x.md" })).toContain("CL \\<b\\> & \\*V\\*");
    expect(renderHtml(filled, { figures: new Map() })).toContain("<p>CL &lt;b&gt; &amp; *V*</p>");
  });
});

describe("a code block", () => {
  const code = runWith("0004", { code: "function() {\n  ini({ tcl <- log(2) })\n}" });
  const filled = fillReport(
    { title: ["Report"], blocks: [{ kind: "code", content: [ref("0004", "output", "code")] }] },
    [code],
  );

  test("shows the text as it is in Markdown, fenced", () => {
    expect(renderMarkdown(filled, { path: "reports/x.md" })).toContain(
      "```\nfunction() {\n  ini({ tcl <- log(2) })\n}\n```",
    );
  });

  test("shows it preformatted in HTML, traced to its Run", () => {
    expect(renderHtml(filled, { figures: new Map() })).toContain(
      '<pre><code><span class="ref" data-run="0004" data-path="/output/code" title="Run 0004: output.code">function() {\n  ini({ tcl &lt;- log(2) })\n}</span></code></pre>',
    );
  });
});
